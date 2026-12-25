import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { connect } from "../../../packages/db/src";
import type { Life } from "../../../packages/workflow/src/plan";
import { buildApp } from "./app";
import { digest, origin, secret } from "./auth";

test("role handover preserves attribution, invalidates claims and limits edits to current members", async () => {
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
    const act = async (
      action: string,
      data: Record<string, unknown>,
      status = 200,
      cookie = other,
    ) =>
      post(
        "workflow/action",
        { event, action, revision: (await read()).revision, ...data },
        status,
        cookie,
      );
    const details = { title: "New name", venue: "Room", description: "Test", custom: { fc: 15 } };
    await act("details", details, 403);
    await act("details", { ...details, custom: { fc: "bad" } }, 400, token);
    await act("details", details, 200, token);
    expect((await read()).custom.fc).toBe(15);
    const add = {
      title: "Inspect",
      role,
      due: new Date(Date.now() + 3600000).toISOString(),
      needs: [1],
    };
    await act("add", { ...add, direct: randomUUID() }, 400);
    await act("add", { ...add, needs: [2] }, 400);
    await act("add", add);
    const life = await read(other),
      item = life.nodes[2].id;
    expect(life.nodes[2].blockerIds).toEqual([life.nodes[1].id]);
    expect(life.health.blocked).toBe(1);
    const queue = async (cookie: string) => {
      const response = await app.inject({ url: "/api/v1/me/work", headers: headers(cookie) });
      expect(response.statusCode).toBe(200);
      return response.json().tasks.find((row: { task: { id: string } }) => row.task.id === item);
    };
    expect(await queue(other)).toMatchObject({
      event: { id: event, revision: life.revision },
      task: { canStart: false, canComplete: false },
    });
    expect(await queue(token)).toBeUndefined();
    const path = `workflow/events/${event}`;
    const getGraph = async (suffix: string) =>
      (
        await app.inject({
          method: "GET",
          url: `/api/v1/${path}/graph${suffix}`,
          headers: headers(other),
        })
      ).json();
    expect((await getGraph("")).nodes).toContainEqual(
      expect.objectContaining({ id: item, title: "Inspect" }),
    );
    expect((await getGraph("/health")).blocked).toEqual(life.health.blocked);
    const edge = { source: item, target: life.nodes[1].id, revision: life.revision };
    await post(`${path}/dependencies`, edge, 403, other);
    await post(`${path}/dependencies`, { ...edge, source: randomUUID() }, 400);
    await act("claim", { item }, 409);
    await act("complete", { item: life.nodes[1].id });
    expect((await queue(other)).task.canStart).toBe(true);
    await act("claim", { item });
    await act("claim", { item }, 409);
    expect((await queue(other)).task).toMatchObject({ canStart: false, canRelease: true });
    await act("comment", { item, link: "javascript:invalid" }, 400);
    await act("ping", { item, recipient: randomUUID() }, 400);
    await act("assign", { item, direct: member }, 403);
    expect((await queue(other)).task.canComplete).toBe(true);
    expect((await read(other)).nodes[2].group).toBe("Due soon");
    await post("team/members", { actor: member, permission: "member", roles: [] });
    expect((await read()).health.unstaffed).toContain("Crew");
    await post("team/members", { actor: owner, permission: "owner", roles: [role] });
    expect((await read(other)).nodes[2].mine).toBe(false);
    expect(await queue(other)).toBeUndefined();
    await act("complete", { item }, 403);
    const changed = await read();
    expect(changed.nodes[2]).toMatchObject({ mine: true, claimant: null });
    expect(changed.nodes[1].completedBy).toBe("Crew member");
    await act("assign", { item, direct: member, revision: life.revision }, 409, token);
    await act("assign", { item, direct: member }, 200, token);
    expect((await read(other)).nodes[2].mine).toBe(true);
  } finally {
    await pool.query("delete from organisations where id=$1", [org]);
    await pool.query("delete from sessions where hash in ($1,$2)", [digest(token), digest(other)]);
    await pool.query("delete from users where id=$1", [member]);
    await app.close();
    await pool.end();
  }
});
