import { test, expect, afterAll } from "vitest";
import { connect, ensureLocal, migrateLocal } from "../../../packages/db/src";
import { eq } from "drizzle-orm";
import { events } from "../../../packages/db/src/schema";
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
