import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { connect } from "../../../packages/db/src";
import type { Life } from "../../../packages/workflow/src/plan";
import { buildApp } from "./app";
import { digest, origin, secret } from "./auth";
import { deliverNext, scheduleDue } from "./delivery";

test("AYA and Lone rehearsal: independent handover, reconciliation, cancellation, isolation and stream revocation", async () => {
  const db = connect(),
    pool = db.$client,
    app = await buildApp(db);
  const admin = randomUUID(),
    first = randomUUID(),
    second = randomUUID();
  const tokens = [secret(), secret(), secret()],
    orgs = [randomUUID(), randomUUID()];
  const [aya, lone] = orgs;
  const headers = (org: string, who = 0) => ({
    cookie: `session${origin.slice(-4)}=${tokens[who]}`,
    origin,
    "x-organisation": org,
  });
  const call = async (
    org: string,
    path: string,
    payload?: Record<string, unknown>,
    who = 0,
    status = 200,
  ) => {
    const reply = await app.inject({
      url: `/api/v1/${path}`,
      method: payload ? "POST" : "GET",
      headers: headers(org, who),
      payload,
    });
    expect(reply.statusCode, reply.body).toBe(status);
    return reply.json();
  };
  const read = async (org: string, who = 0): Promise<Life> =>
    (await call(org, "demo/events", undefined, who))[0].lifecycle;
  const abort = new AbortController();
  try {
    const server = await app.listen({ host: "127.0.0.1", port: 0 });
    for (const [i, user] of [admin, first, second].entries()) {
      await pool.query("insert into users values($1,$2,$3)", [
        user,
        `${user}@example.test`,
        `Crew ${i}`,
      ]);
      await pool.query("insert into sessions values($1,$2,now()+interval '2 minutes')", [
        digest(tokens[i]),
        user,
      ]);
    }
    const events: string[] = [];
    for (const org of orgs) {
      const title = org === aya ? "AYA pilot" : "Lone pilot";
      await pool.query("insert into organisations values($1,$2)", [org, title]);
      await pool.query("insert into memberships values($1,$2,'owner')", [org, admin]);
      if (org === aya)
        await pool.query("insert into memberships values($1,$2,'member'),($1,$3,'member')", [
          org,
          first,
          second,
        ]);
      await call(org, "team/roles", { id: null, parent: null, name: "Accounts" });
      const role = (await call(org, "team")).roles[0].id;
      await call(org, "team/members", { actor: admin, permission: "owner", roles: [role] });
      const version = (
        await call(org, "workflow/blueprints", {
          base: null,
          name: title,
          steps: [
            { title: "Doors ready", kind: "milestone", offset: 0, role: null },
            {
              title: "Check production",
              members: org === lone ? [admin] : [],
              kind: "task",
              parent: 0,
              offset: -1,
              role: null,
            },
            {
              title: "Reconcile invoices",
              kind: "task",
              parent: null,
              gate: "closure",
              offset: 1,
              role: null,
              mode: "approval",
              approver: role,
            },
          ],
        })
      ).id;
      await call(org, "workflow/status", { action: "publish", id: version });
      const data = {
        name: title,
        version,
        organisation: org,
        cover: 2,
        venue: "Local hall",
        day: "2032-02-15",
      };
      await call(org, "demo/events", { ...data, zone: "Bad/Zone" }, 0, 400);
      const event = (await call(org, "demo/events", data, 0, 201)).id;
      events.push(event);
      await call(org, `demo/events/${event}/activate`, {});
      const settings = { before: 24, after: 0, daily: "", zone: "" };
      const { preview } = await call(org, "workflow/automation", {
        event,
        settings,
        action: "preview",
      });
      await call(org, "workflow/automation", { event, settings, preview, action: "save" });
    }
    const [event, other] = events;
    for (const path of [
      "demo/events",
      "workflow/stream",
      "workflow/inbox",
      "workflow/changes",
      "team",
    ])
      await call(lone, path, undefined, 1, 403);
    await call(aya, `workflow/events/${other}/graph`, undefined, 0, 404);
    await call(aya, "workflow/action", { event: other, action: "cancel" }, 0, 404);
    expect(
      (await call(aya, "demo/events", undefined, 1)).map((x: { name: string }) => x.name),
    ).toEqual(["AYA pilot"]);
    const due = new Date("2032-02-13T20:00Z");
    await scheduleDue(db, due, lone);
    const reminders = async () =>
      (
        await pool.query(
          "select org,email_state from notifications where org=any($1::text[]) and kind='reminder'",
          [orgs],
        )
      ).rows;
    expect(await reminders()).toEqual([{ org: lone, email_state: "pending" }]);
    const sent: string[] = [];
    const drain = async (org: string) => {
      for (let i = 0; i < 10; i++)
        if (
          !(await deliverNext(
            db,
            async (mail) => {
              sent.push(mail.text);
            },
            due,
            origin,
            org,
          ))
        )
          return;
      throw Error("Unexpected queue size");
    };
    await drain(aya);
    expect(sent).toHaveLength(0);
    expect(
      (await call(aya, "workflow/inbox")).messages.every(
        (m: { event: string }) => m.event === event,
      ),
    ).toBe(true);
    await call(lone, "workflow/action", { event: other, action: "cancel" });
    await drain(lone);
    expect(await reminders()).toEqual([{ org: lone, email_state: "cancelled" }]);
    expect(sent).toHaveLength(0);
    expect((await read(lone)).state).toBe("cancelled");
    const [_, task, settle] = (await read(aya)).nodes;
    const act = async (action: string, who = 0, data: Record<string, unknown> = {}, status = 200) =>
      call(
        aya,
        "workflow/action",
        { event, action, revision: (await read(aya)).revision, ...data },
        who,
        status,
      );
    await act("assign", 0, { item: task.id, direct: first });
    await act("handover", 2, { item: task.id, direct: second }, 403);
    await act("handover", 1, { item: task.id, direct: first }, 400);
    await act("handover", 1, { item: task.id, direct: randomUUID() }, 400);
    const revision = (await read(aya)).revision;
    const race = await Promise.all(
      [1, 2].map(() =>
        app.inject({
          url: "/api/v1/workflow/action",
          method: "POST",
          headers: headers(aya, 1),
          payload: { action: "handover", event, item: task.id, direct: second, revision },
        }),
      ),
    );
    expect(race.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await read(aya, 2)).nodes[1].mine).toBe(true);
    await act("complete", 1, { item: task.id }, 403);
    await act("complete", 2, { item: task.id });
    await act("deliver");
    await act("assign", 0, { item: settle.id, direct: second });
    await act("complete", 2, { item: settle.id });
    await act("approve", 2, { item: settle.id }, 403);
    await act("close", 0, {}, 409);
    await act("approve", 0, { item: settle.id });
    await act("close");
    expect((await read(aya)).state).toBe("closed");
    const streams = await Promise.all(
      [1, 2].map(async (who) => {
        const res = await fetch(`${server}/api/v1/workflow/stream`, {
          headers: headers(aya, who),
          signal: abort.signal,
        });
        const reader = res.body?.pipeThrough(new TextDecoderStream()).getReader();
        expect((await reader?.read())?.value).toBe("data: refresh\n\n");
        return reader;
      }),
    );
    await call(aya, "team/members", { actor: first, permission: "remove", roles: [] });
    await pool.query("update sessions set expires=now() where hash=$1", [digest(tokens[2])]);
    for (const reader of streams) {
      let frames = "";
      for (;;) {
        const chunk = await reader?.read();
        if (!chunk || chunk.done) break;
        frames += chunk.value;
      }
      expect(frames).toMatch(/event: revoked/);
      expect(frames).not.toContain("pilot");
    }
    await call(aya, "workflow/inbox", undefined, 1, 403);
    await call(aya, "workflow/inbox", undefined, 2, 401);
  } finally {
    abort.abort();
    await app.close();
    await pool.query("delete from organisations where id=any($1::text[])", [orgs]);
    await pool.query("delete from sessions where hash=any($1::text[])", [tokens.map(digest)]);
    await pool.query("delete from users where id=any($1::text[])", [[admin, first, second]]);
    await pool.end();
  }
}, 15000);
