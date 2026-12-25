import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { connect } from "../../../packages/db/src";
import type { Life } from "../../../packages/workflow/src/plan";
import { buildApp } from "./app";
import { digest, origin, secret } from "./auth";
import { deliverNext, scheduleDue } from "./delivery";

test("communications deduplicate, survive interruption and reject obsolete deliveries", async () => {
  const db = connect(),
    pool = db.$client,
    app = await buildApp(db);
  const org = secret(),
    owner = "11111111-1111-4111-8111-111111111110",
    member = randomUUID();
  const token = secret(),
    other = secret();
  const headers = (cookie: string) => ({
    cookie: `session5173=${cookie}`,
    origin,
    "x-organisation": org,
  });
  const post = async (
    path: string,
    payload: Record<string, unknown>,
    status = 200,
    cookie = token,
  ) => {
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/${path}`,
      headers: headers(cookie),
      payload,
    });
    expect(res.statusCode, res.body).toBe(status);
    return res.json();
  };
  const read = async (cookie = token): Promise<Life> =>
    (
      await app.inject({ method: "GET", url: "/api/v1/demo/events", headers: headers(cookie) })
    ).json()[0].lifecycle;
  try {
    await pool.query("insert into users values($1,$2,'Crew member')", [
      member,
      `${member}@example.test`,
    ]);
    await pool.query(
      "insert into sessions values($1,$2,now()+interval '5 minutes'),($3,$4,now()+interval '5 minutes')",
      [digest(token), owner, digest(other), member],
    );
    await pool.query("insert into organisations values($1,'Test')", [org]);
    await pool.query("insert into memberships values($1,$2,'owner'),($1,$3,'member')", [
      org,
      owner,
      member,
    ]);
    const role = (
      await pool.query("insert into roles(org,name) values($1,'Crew') returning id", [org])
    ).rows[0].id;
    await pool.query("insert into role_memberships values($1,$2,$3)", [org, role, member]);
    const version = (
      await post("workflow/blueprints", {
        base: null,
        name: "Show",
        steps: [
          { title: "Ready", role: null, offset: 0 },
          { title: "Rig", role, offset: -1 },
        ],
        fields: [{ key: "fc", label: "Capacity", type: "number", required: true, options: [] }],
      })
    ).id;
    await post("workflow/status", { action: "publish", id: version });
    const event = (
      await post(
        "demo/events",
        {
          organisation: org,
          name: "Night",
          venue: "Hall",
          day: "2031-02-20",
          cover: 0,
          version,
          custom: { fc: 10 },
        },
        201,
      )
    ).id;
    await post(`demo/events/${event}/activate`, {});
    const item = (await read()).nodes[1].id;
    const act = async (
      action: string,
      extra: Record<string, unknown>,
      status = 200,
      cookie = token,
    ) =>
      post(
        "workflow/action",
        { event, action, revision: (await read()).revision, ...extra },
        status,
        cookie,
      );
    const inbox = async (cookie = other, status = 200) => {
      const res = await app.inject({ url: "/api/v1/workflow/inbox", headers: headers(cookie) });
      expect(res.statusCode, res.body).toBe(status);
      return res.json();
    };
    const first = await inbox();
    expect(first.unread).toBe(1);
    expect(first.messages[0]).toMatchObject({ kind: "assignment", item });
    const id = first.messages[0].id;
    await post("workflow/inbox/read", { id, seen: true }, 404);
    await post("workflow/inbox/read", { id, seen: true }, 200, other);
    expect((await inbox()).unread).toBe(0);
    await act("assign", { item, direct: member, role });
    expect((await inbox()).messages).toHaveLength(1);
    for (let i = 0; i < 5; i++) await act("ping", { item, recipient: member, note: "Check this" });
    await act("ping", { item, recipient: member }, 429);
    await post("workflow/inbox/read", { seen: true }, 200, other);
    expect((await read(other)).pings).toHaveLength(0);
    const automation = "workflow/automation";
    const settings = { before: 24, after: 2, daily: "", zone: "Europe/London" };
    const configure = async (scope: Record<string, string>, r = settings) => {
      const preview = await post(automation, { ...scope, settings: r, action: "preview" });
      await post(automation, { ...scope, settings: r, action: "save", preview: preview.preview });
      return preview.jobs;
    };
    await post(automation, { event, action: "load" }, 403, other);
    await post(automation, { event, action: "save", settings }, 409);
    await post(
      automation,
      { event, action: "preview", settings: { ...settings, zone: "Bad/Zone" } },
      400,
    );
    const blueprint = (
      await pool.query("select blueprint from blueprint_versions where org=$1", [org])
    ).rows[0].blueprint;
    expect(await configure({ blueprint })).toContainEqual(
      expect.objectContaining({
        recipient: "Crew member",
        kind: "reminder",
        at: "2031-02-18T20:00:00.000Z",
      }),
    );
    expect((await post(automation, { action: "load", event })).level).toBe("Blueprint");
    const queued = async () =>
      Number(
        (
          await pool.query("select count(*) from notifications where org=$1 and kind='reminder'", [
            org,
          ])
        ).rows[0].count,
      );
    const sent: string[] = [];
    const flush = async (now: Date) => {
      for (let i = 0; i < 30; i++) {
        if (
          !(await deliverNext(
            db,
            async (mail) => {
              sent.push(mail.text);
            },
            now,
            origin,
            org,
          ))
        )
          return;
      }
      throw Error("Queue did not drain");
    };
    const tick = async (stamp: string) => {
      const now = new Date(stamp);
      await scheduleDue(db, now, org);
      return now;
    };
    await flush(new Date("2031-02-18T19:00Z"));
    expect(sent).toHaveLength(0);
    await tick("2031-02-18T19:59Z");
    expect(await queued()).toBe(0);
    const due = await tick("2031-02-18T20:00Z");
    await scheduleDue(db, due, org);
    expect(await queued()).toBe(1);
    // Disconnect before commit. The next worker must be able to acquire this row.
    const interrupted = await pool.connect();
    await interrupted.query("begin");
    await interrupted.query("select id from notifications where org=$1 for update", [org]);
    interrupted.release(true);
    await deliverNext(
      db,
      async () => {
        throw Error("SMTP offline");
      },
      due,
      origin,
      org,
    );
    expect(
      (
        await pool.query("select attempts from notifications where org=$1 and kind='reminder'", [
          org,
        ])
      ).rows[0].attempts,
    ).toBe(1);
    await act("reschedule", { start: "2031-02-22T20:00:00Z" });
    expect((await inbox()).messages.some((m: { kind: string }) => m.kind === "reminder")).toBe(
      false,
    );
    await flush(new Date(+due + 11000));
    expect(sent).toHaveLength(0);
    const next = await tick("2031-02-20T20:00Z");
    await flush(next);
    await scheduleDue(db, next, org);
    await flush(next);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain(`${event}?task=${item}`);
    await configure({ event }, { ...settings, daily: "09:00", zone: "America/New_York" });
    await flush(await tick("2031-02-21T14:00Z"));
    expect(sent.some((x) => x.includes("0/1 tasks complete"))).toBe(true);
    await tick("2031-02-21T22:00Z");
    const count = sent.length;
    await act("complete", { item }, 200, other);
    await flush(new Date("2031-02-21T22:01Z"));
    expect(sent).toHaveLength(count);
    // A second occurrence must not be sent after the recipient loses access.
    await act("add", { title: "New task", direct: member, due: "2031-02-22T12:00:00Z" });
    await tick("2031-02-21T22:05Z");
    expect((await inbox()).messages.some((m: { kind: string }) => m.kind === "reminder")).toBe(
      true,
    );
    await post("team/members", { actor: member, permission: "remove", roles: [] });
    await flush(new Date("2031-02-21T22:10Z"));
    expect(sent).toHaveLength(count);
    await inbox(other, 403);
    expect(
      (await pool.query("select * from notifications where org=$1 and actor=$2", [org, member]))
        .rowCount,
    ).toBe(0);
  } finally {
    await pool.query("delete from organisations where id=$1", [org]);
    await pool.query("delete from sessions where hash in ($1,$2)", [digest(token), digest(other)]);
    await pool.query("delete from users where id=$1", [member]);
    await app.close();
    await pool.end();
  }
});
