import { expect, test } from "vitest";
import { connect } from "../../../packages/db/src";
import { type Life, move } from "../../../packages/workflow/src/plan";
import { buildApp } from "./app";
import { digest, origin, secret } from "./auth";

test("concurrent graph edits, schedule preview, reopening, approval and separate closure", async () => {
  const db = connect(),
    pool = db.$client,
    app = await buildApp(db);
  const token = secret(),
    org = secret(),
    actor = "11111111-1111-4111-8111-111111111110";
  const headers = { cookie: `session5173=${token}`, origin, "x-organisation": org };
  const post = async (path: string, payload: Record<string, unknown>, status = 200) => {
    const res = await app.inject({ method: "POST", url: `/api/v1/${path}`, headers, payload });
    if (status) expect(res.statusCode, res.body).toBe(status);
    return res;
  };
  try {
    await pool.query("insert into sessions values($1,$2,now()+interval '5 minutes')", [
      digest(token),
      actor,
    ]);
    await pool.query("insert into organisations values($1,'Test')", [org]);
    await pool.query("insert into memberships values($1,$2,'owner')", [org, actor]);
    const role = (
      await pool.query("insert into roles(org,name) values($1,'Finance') returning id", [org])
    ).rows[0].id;
    await pool.query("insert into role_memberships values($1,$2,$3)", [org, role, actor]);
    const base = { offset: -2, role: null, members: [actor] };
    const steps = [
      { ...base, title: "Launch", kind: "milestone" },
      { ...base, title: "Signed", kind: "checkpoint", parent: 0 },
      { ...base, title: "Artist contract", parent: 1 },
      { ...base, title: "Deposit", needs: [2], anchor: 2, offset: 1 },
      {
        ...base,
        title: "Settle",
        kind: "task",
        parent: null,
        gate: "closure",
        offset: 7,
        mode: "approval",
        completionFields: ["ffees"],
        approver: role,
      },
      {
        ...base,
        title: "Optional",
        parent: null,
        required: false,
        anchor: "fixed",
        fixed: "2030-03-01T10:00Z",
      },
      { ...base, title: "Other", parent: null, required: false },
    ];
    const version = (
      await post("workflow/blueprints", {
        base: null,
        name: "Test",
        steps,
        fields: [
          { key: "fc", type: "number", label: "Capacity", required: true, options: [] },
          { key: "ffees", type: "currency", label: "Fees", required: false, options: [] },
        ],
      })
    ).json().id;
    await post("workflow/status", { action: "publish", id: version });
    const brief = {
      version,
      name: "Show",
      day: "2030-03-31",
      organisation: org,
      venue: "Hall",
      cover: 1,
    };
    await post("demo/events", brief, 400);
    const event = (await post("demo/events", { ...brief, custom: { fc: 100 } }, 201)).json().id;
    await post(`demo/events/${event}/activate`, {});
    const read = async (): Promise<Life> =>
      (await app.inject({ method: "GET", url: "/api/v1/demo/events", headers })).json()[0]
        .lifecycle;
    const life = await read();
    const ids = life.nodes.map((n) => n.id);
    const act = (action: string, item?: number, status = 200, params = {}) =>
      post(
        "workflow/action",
        { event, action, item: item == null ? undefined : ids[item], ...params },
        status,
      );
    const changeDeadline = async (index: number, date: string | null, status = 200) =>
      act("reschedule", index, status, {
        revision: (await read()).revision,
        overrides: { [ids[index]]: date },
      });
    const due = "2030-03-25T14:00:00.000Z";
    await pool.query("update memberships set permission='member' where org=$1 and actor=$2", [
      org,
      actor,
    ]);
    await changeDeadline(2, due, 403);
    await pool.query("update memberships set permission='admin' where org=$1 and actor=$2", [
      org,
      actor,
    ]);
    for (const index of [0, 1, 2]) {
      await changeDeadline(index, due);
      const changed = await read();
      expect(changed.start).toBe(life.start);
      expect(changed.nodes[index]).toMatchObject({ due, override: due });
      if (index === 2) expect(changed.nodes[3].due).toBe("2030-03-26T14:00:00.000Z");
      await changeDeadline(index, null);
      expect((await read()).nodes.map((n) => n.due)).toEqual(life.nodes.map((n) => n.due));
    }
    const revision = (await read()).revision;
    const both = await Promise.all([
      act("dependencies", 5, 0, { revision, needs: [6] }),
      act("dependencies", 6, 0, { revision, needs: [5] }),
    ]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const start = "2030-04-07T19:00:00Z";
    const overrides = { [ids[2]]: "2030-04-03T14:00:00Z" };
    const preview = move(life.nodes, start, null, life.zone, overrides);
    await act("reschedule", undefined, 200, {
      start,
      overrides,
      revision: (await read()).revision,
    });
    expect((await read()).nodes.map((n) => Date.parse(n.due))).toEqual(
      preview.map((d) => Date.parse(d)),
    );
    await act("complete", 2);
    await changeDeadline(2, due, 400);
    await act("complete", 3);
    expect((await read()).delivery).toBe(true);
    await act("reopen", 2);
    const open = await read();
    expect(open.nodes[3].review).toBe(true);
    expect(open.nodes[3].completedBy).toBe("Alex Morgan");
    expect(open.delivery).toBe(false);
    await act("deliver", undefined, 409);
    await act("complete", 2);
    await act("complete", 3);
    await act("deliver");
    await act("close", undefined, 409);
    await act("complete", 4, 200, { revision: (await read()).revision, custom: { ffees: 35 } });
    const pending = await read();
    expect(pending.nodes[4].proposedFields).toEqual({ ffees: 35 });
    expect(pending.custom).toEqual({ fc: 100 });
    await act("reject", 4);
    expect((await read()).nodes[4].proposedFields).toBeUndefined();
    await act("complete", 4, 200, { revision: (await read()).revision, custom: { ffees: 0 } });
    await act("approve", 4, 200, { revision: (await read()).revision, custom: { ffees: 99 } });
    expect((await read()).custom).toEqual({ fc: 100, ffees: 0 });
    await act("close");
    expect((await read()).state).toBe("closed");
    expect(
      (await pool.query("select * from scheduled_reminders where org=$1", [org])).rows,
    ).toHaveLength(0);
  } finally {
    await pool.query("delete from organisations where id=$1", [org]);
    await pool.query("delete from sessions where hash=$1", [digest(token)]);
    await app.close();
    await pool.end();
  }
});
