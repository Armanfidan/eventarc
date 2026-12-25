import { expect, test, vi } from "vitest";
import { connect } from "../../../packages/db/src";
import * as plan from "../../../packages/workflow/src/plan";
import { buildApp } from "./app";
import { digest, origin, secret } from "./auth";

test("workflow publication, rollback, dependency enforcement and idempotent completion", async () => {
  const db = connect();
  const app = await buildApp(db);
  const token = secret();
  const actor = "11111111-1111-4111-8111-111111111110";
  const pool = db.$client;
  const org = secret();
  const headers = { cookie: `session5173=${token}`, origin, "x-organisation": org };
  const post = (path: string, payload: Record<string, unknown>) =>
    app.inject({ method: "POST", url: `/api/v1/${path}`, headers, payload });
  try {
    await pool.query("insert into sessions values($1,$2,now()+interval '5 minutes')", [
      digest(token),
      actor,
    ]);
    await pool.query("insert into organisations values($1,'Test')", [org]);
    await pool.query("insert into memberships values($1,$2,'owner')", [org, actor]);
    const steps = ["Launch", "Design", "Approve"].map((title, i) => ({
      title,
      role: null,
      members: [actor],
      offset: -10,
      after: i === 2 ? 1 : null,
    }));
    const save = (base: string | null) => post("workflow/blueprints", { base, name: "Art", steps });
    steps[1].after = 2;
    expect((await save(null)).statusCode).toBe(400);
    steps[1].after = null;
    const v1 = (await save(null)).json().id;
    const publish = (id: string) => post("workflow/status", { id, action: "publish" });
    const create = (version: string) =>
      post("demo/events", {
        version,
        name: "Summer",
        day: "2030-07-10",
        organisation: org,
        venue: "Hall",
        cover: 1,
      });
    expect((await create(v1)).statusCode).toBe(409);
    expect((await publish(v1)).statusCode).toBe(200);
    const fault = vi.spyOn(plan, "schedule").mockImplementationOnce(() => {
      return ["2030-06-30T19:00:00Z", "invalid instant"];
    });
    expect((await create(v1)).statusCode).toBe(500);
    expect(fault).toHaveBeenCalledTimes(1);
    fault.mockRestore();
    expect(
      (await pool.query("select * from demo.events where organisation=$1", [org])).rowCount,
    ).toBe(0);
    const first = (await create(v1)).json().id;
    const items = async (id: string) =>
      (
        await pool.query(
          "select *,due::text date from work_items where org=$1 and event=$2 order by position",
          [org, id],
        )
      ).rows;
    const [goal, design, approval] = await items(first);
    expect(design.parent).toBe(goal.id);
    expect((await pool.query("select * from workflow_outbox where org=$1", [org])).rowCount).toBe(
      0,
    );
    expect((await post(`demo/events/${first}/activate`, {})).statusCode).toBe(200);
    const finish = (item: string) => post("workflow/complete", { event: first, item });
    expect((await finish(approval.id)).statusCode).toBe(409);
    expect((await finish(design.id)).statusCode).toBe(200);
    const retries = await Promise.all([finish(approval.id), finish(approval.id)]);
    expect(retries.map((r) => r.statusCode)).toEqual([200, 200]);
    const original = await items(first);
    expect(original[0].completed_by).toBe(actor);
    expect((await pool.query("select * from activity where org=$1", [org])).rowCount).toBe(4);
    steps[1].offset = -20;
    const abandoned = (await save(v1)).json().id;
    expect((await post("workflow/status", { id: abandoned, action: "archive" })).statusCode).toBe(
      200,
    );
    const v2 = (await save(v1)).json().id;
    expect((await publish(v2)).statusCode).toBe(200);
    expect((await create(v1)).statusCode).toBe(409);
    const next = await items((await create(v2)).json().id);
    expect(next[1].date).toBe("2030-06-20");
    expect(next[1].id).not.toBe(design.id);
    expect(original[1].date).toBe("2030-06-30");
    expect(await items(first)).toEqual(original);
  } finally {
    vi.restoreAllMocks();
    await pool.query("delete from organisations where id=$1", [org]);
    await pool.query("delete from sessions where hash=$1", [digest(token)]);
    await app.close();
    await pool.end();
  }
});
