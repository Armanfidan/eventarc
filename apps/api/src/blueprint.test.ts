import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { connect } from "../../../packages/db/src";
import { type Life, standardFields } from "../../../packages/workflow/src/plan";
import { buildApp } from "./app";
import { digest, origin, secret } from "./auth";

test("blueprint assignments resolve live membership once, without an implicit creator", async () => {
  const db = connect(),
    app = await buildApp(db),
    pool = db.$client;
  const org = randomUUID(),
    actors = Array.from({ length: 4 }, () => randomUUID()),
    tokens = actors.map(() => secret());
  const [owner, a, b, c] = actors;
  const [lighting, production] = [randomUUID(), randomUUID()];
  async function api(path: string, payload?: Record<string, unknown>, who = 0, status = 200) {
    const reply = await app.inject({
      method: payload ? "POST" : "GET",
      url: `/api/v1/${path}`,
      headers: { origin, cookie: `session5173=${tokens[who]}`, "x-organisation": org },
      payload,
    });
    expect(reply.statusCode, reply.body).toBe(status);
    return reply.json();
  }
  try {
    await pool.query("insert into organisations values($1,'Fixture')", [org]);
    for (const [i, id] of actors.entries()) {
      await pool.query("insert into users values($1,$2,$3)", [
        id,
        `${id}@example.test`,
        `Person ${i}`,
      ]);
      await pool.query("insert into memberships values($1,$2,$3)", [
        org,
        id,
        i ? "member" : "owner",
      ]);
      await pool.query("insert into sessions values($1,$2,now()+interval '5 minutes')", [
        digest(tokens[i]),
        id,
      ]);
    }
    await pool.query(
      "insert into roles(org,id,name) values($1,$2,'Lighting'),($1,$3,'Production')",
      [org, lighting, production],
    );
    await pool.query("insert into role_memberships values($1,$2,$3),($1,$4,$5)", [
      org,
      lighting,
      a,
      production,
      c,
    ]);
    const job = {
      title: "Rig",
      subtasks: [{ title: "Check cables", done: true }],
      offset: -1,
      role: lighting,
      extraRoles: [production],
      members: [a, b],
      description: "Check every fixture",
    };
    const data = {
      name: "Launch",
      base: null,
      fields: [
        ...standardFields.filter((f) => f.key !== "venue"),
        { key: "fticket", type: "url", label: "Ticket link", required: false, options: [] },
        { key: "fnotes", type: "text", label: "Notes", required: false, options: [] },
      ],
      steps: [
        { title: "Ready", offset: 0, role: null, description: "Before doors" },
        { ...job, parent: 3, completionFields: ["fticket"] },
        { title: "Unclaimed", offset: 0, role: null },
        {
          title: "Check",
          kind: "checkpoint",
          parent: 0,
          offset: 0,
          role: production,
          members: [owner],
        },
      ],
    };
    await api(
      "workflow/blueprints",
      { ...data, steps: [data.steps[0], { ...job, members: [randomUUID()] }] },
      0,
      400,
    );
    await api(
      "workflow/blueprints",
      { ...data, steps: [data.steps[0], { ...job, completionFields: ["name"] }] },
      0,
      400,
    );
    const version = (await api("workflow/blueprints", data)).id;
    await api("workflow/status", { id: version, action: "publish" });
    const event = (
      await api(
        "demo/events",
        { organisation: org, version, name: "Event", day: "2032-01-01", venue: "", cover: 0 },
        0,
        201,
      )
    ).id;
    await api(`demo/events/${event}/activate`, {});
    const life = async (who: number): Promise<Life> =>
      (await api("demo/events", undefined, who))[0].lifecycle;
    const before = await life(0);
    for (const i of [0, 3]) {
      expect(before.nodes[i]).toMatchObject({
        role: lighting,
        extraRoles: [production],
        members: [a, b],
        mine: false,
      });
      await api(
        "workflow/action",
        {
          event,
          item: before.nodes[i].id,
          action: "assign",
          direct: owner,
          revision: before.revision,
        },
        0,
        409,
      );
    }
    for (const i of [0, 1, 3]) expect(before.nodes[i].owner).toBe("Person 1, Person 3, Person 2");
    expect(before.nodes[0].description).toBe("Before doors");
    expect(before.nodes[1]).toMatchObject({
      description: job.description,
      mine: false,
      members: [a, b],
      extraRoles: [production],
    });
    expect(before.nodes[2]).toMatchObject({ owner: "Unassigned", mine: false, direct: null });
    for (const i of [1, 2, 3]) {
      expect((await life(i)).nodes[1].mine).toBe(true);
      expect((await api("workflow/inbox", undefined, i)).messages).toHaveLength(1);
    }
    await api(
      "workflow/action",
      {
        event,
        item: before.nodes[1].id,
        action: "handover",
        direct: owner,
        revision: before.revision,
      },
      2,
    );
    const after = await life(0);
    for (const i of [0, 1, 3]) expect(after.nodes[i].members).toEqual([a, owner]);
    expect(after.nodes[1].subtasks).toEqual([{ title: "Check cables", done: false }]);
    const update = {
      action: "subtasks",
      item: after.nodes[1].id,
      event,
      revision: after.revision,
      subtasks: job.subtasks,
    };
    await api("workflow/action", update, 2, 403);
    await api("workflow/action", { ...update, item: after.nodes[0].id }, 0, 400);
    await api("workflow/action", { ...update, subtasks: [{ title: " ", done: true }] }, 1, 400);
    await api("workflow/action", update, 1);
    await api("workflow/action", update, 1, 409);
    const changed = await life(0);
    expect(changed.nodes).toHaveLength(4);
    expect(changed.nodes[1]).toMatchObject({ done: false, subtasks: job.subtasks });
    const graph = await api(`workflow/events/${event}/graph`);
    expect(JSON.stringify(graph)).not.toContain("Check cables");
    expect((await api("workflow/blueprints"))[0].steps[1].subtasks[0].done).toBe(false);
    await api("team/members", { actor: c, permission: "member", roles: [] });
    expect((await life(3)).nodes[1].mine).toBe(false);
    expect((await life(0)).nodes[1].owner).toBe("Person 1, Production, Person 0");
    expect((await api("workflow/inbox", undefined, 3)).messages).toHaveLength(0);
    const finish = {
      action: "complete",
      event,
      item: update.item,
      revision: (await life(1)).revision,
    };
    const custom = { fticket: "https://example.test/tickets" };
    await api("workflow/action", finish, 1, 400);
    await api("workflow/action", { ...finish, custom: { fticket: "invalid" } }, 1, 400);
    await api(
      "workflow/action",
      { ...finish, custom: { ...custom, fnotes: "unexpected" } },
      1,
      400,
    );
    await api("workflow/action", { ...finish, custom }, 2, 403);
    expect((await life(1)).nodes[1].done).toBe(false);
    await api("workflow/action", { ...finish, custom }, 1);
    const completed = await life(0);
    expect(completed.nodes[1].done).toBe(true);
    expect(completed.custom).toEqual(custom);
  } finally {
    await app.close();
    await pool.query("delete from organisations where id=$1", [org]);
    await pool.query("delete from sessions where actor=any($1)", [actors]);
    await pool.query("delete from users where id=any($1)", [actors]);
    await pool.end();
  }
});
