import { test, expect, afterAll } from "vitest";
import { connect, ensureLocal, migrateLocal } from "../../../packages/db/src";
import { eq } from "drizzle-orm";
import { events } from "../../../packages/db/src/schema";
import contract from "../../../packages/contracts/openapi.json";
import { configuration } from "./config";
import { buildApp } from "./app";
const db = connect();
const app = await buildApp(db);
afterAll(async () => {
  await app.close();
  await db.$client.end();
});
test("reject non-demo databases and production", () => {
  expect(() => ensureLocal("postgres://somewhere/other")).toThrow();
  expect(() =>
    ensureLocal("postgres://eventarc:eventarc_local@127.0.0.1:55432/eventarc_dev", "production"),
  ).toThrow();
});
test("health and readiness after repeat migration", async () => {
  await migrateLocal(db);
  await migrateLocal(db);
  for (const url of ["/health", "/ready"]) {
    const response = await app.inject({ url });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(response.headers["x-request-id"]).toBeTruthy();
  }
});
test("reject foreign origins", async () => {
  expect(
    (await app.inject({ url: "/api/v1/demo/events", headers: { origin: "https://example.org" } }))
      .statusCode,
  ).toBe(403);
});
import { digest, secret, origin } from "./auth";
test("anonymous event requests are refused", async () => {
  expect((await app.inject({ url: "/api/v1/demo/events" })).statusCode).toBe(401);
});
test("authenticated requests enforce expiry, tenant scope and draft state", async () => {
  const token = secret();
  const hash = digest(token);
  const pool = db.$client;
  const actor = "11111111-1111-4111-8111-111111111110";
  await pool.query("insert into sessions values($1,$2,now()+interval '5 minutes')", [hash, actor]);
  const headers = { cookie: `session5173=${token}`, origin, "x-organisation": "aya" };
  const url = "/api/v1/demo/events";
  const version = (
    await pool.query(
      "select id from blueprint_versions where org='aya' and status='published' limit 1",
    )
  ).rows[0].id;
  const payload = {
    version,
    name: "Test draft",
    venue: "Hall",
    cover: 0,
    day: "2030-05-24",
    organisation: "aya",
  };
  let id: string | undefined;
  const invitation = secret();
  try {
    const invalid = await app.inject({
      method: "POST",
      headers,
      url,
      payload: { ...payload, day: "2030-02-30" },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().requestId).toBe(invalid.headers["x-request-id"]);
    const created = await app.inject({ method: "POST", headers, url, payload });
    expect(created.statusCode).toBe(201);
    id = created.json().id;
    if (!id) throw Error("missing event");
    const detail = `/api/v1/events/${id}`;
    expect(
      (await app.inject({ url: detail, headers: { ...headers, "x-organisation": "lone" } }))
        .statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ url: detail, headers: { cookie: headers.cookie } })).statusCode,
    ).toBe(403);
    const result = await app.inject({ url: detail, headers });
    expect(result.statusCode).toBe(200);
    const show = result.json();
    const legacy = (await app.inject({ url, headers }))
      .json()
      .find((e: { id: string }) => e.id === id);
    expect(show).toEqual(legacy);
    const { Event, Lifecycle, WorkItem } = contract.components.schemas;
    expect(Object.keys(show)).toEqual(expect.arrayContaining(Event.required));
    expect(Object.keys(show.lifecycle)).toEqual(expect.arrayContaining(Lifecycle.required));
    for (const node of show.lifecycle.nodes) {
      expect(Object.keys(node)).toEqual(expect.arrayContaining(WorkItem.required));
      expect(node).toMatchObject({
        inMyWork: false,
        canStart: false,
        canComplete: false,
        canRelease: false,
      });
    }
    const task = (await pool.query("select id from work_items where event=$1 and position=1", [id]))
      .rows[0];
    const patch = await app.inject({
      method: "POST",
      headers,
      url: "/api/v1/workflow/complete",
      payload: { event: id, item: task.id },
    });
    expect(patch.statusCode).toBe(404);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `${url}/${id}/activate`,
          headers: { ...headers, "x-organisation": "lone" },
          payload: {},
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: "POST", url: `${detail}/publish`, headers, payload: {} }))
        .statusCode,
    ).toBe(200);
    const active = (await app.inject({ url: detail, headers })).json();
    expect(active.draft).toBe(false);
    expect(active.lifecycle.summary.required).toBeGreaterThan(0);
    await pool.query(
      "insert into invitations(org,email,hash,expires) values('aya','alex@example.test',$1,now()-interval '1 hour')",
      [digest(invitation)],
    );
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/invitations/accept",
          headers,
          payload: { token: invitation },
        })
      ).statusCode,
    ).toBe(403);
  } finally {
    if (id) await db.delete(events).where(eq(events.id, id));
    await pool.query("delete from sessions where hash=$1", [hash]);
    await pool.query("delete from invitations where hash=$1", [digest(invitation)]);
  }
});

test("hosted settings require explicit origins and separate browser sessions", () => {
  const env = {
    NODE_ENV: "production",
    WEB_ORIGIN: "https://app.example.org",
    OIDC_ISSUER: "https://id.example.org/realms/arc",
    OIDC_CLIENT_ID: "arc",
    API_HOSTNAME: "api.example.org",
  };
  const config = configuration(env);
  expect(config.secure).toBe(true);
  expect(config.hosts.has("localhost")).toBe(false);
  expect(config.hosts.has(env.API_HOSTNAME)).toBe(true);
  expect(() => configuration({ ...env, WEB_ORIGIN: "http://app.example.org" })).toThrow();
  expect(() => configuration({ ...env, OIDC_CLIENT_ID: "" })).toThrow();
  expect(() => configuration({ ...env, API_PORT: "0" })).toThrow();
});
