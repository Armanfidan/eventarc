import { assignmentLabels, type Member } from "../../../packages/workflow/src/assignments";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { Database } from "../../../packages/db/src";
import { digest, fail, origin } from "./auth";

export async function readAssignmentLabels(c: Pool | PoolClient, org: string) {
  const { rows } = await c.query<{ id: string; name: string; roles: string[] | null }>(
    `
    select id::text, name, null::uuid[] roles from roles where org=$1
    union all
    select u.id, u.name, array(select role from role_memberships where org=$1 and actor=u.id)
    from users u join memberships m on m.actor=u.id where m.org=$1`,
    [org],
  );
  return assignmentLabels(
    rows.filter((r) => !r.roles),
    rows.filter((r): r is Member => !!r.roles),
  );
}

export async function transaction<T>(db: Database, fn: (c: PoolClient) => Promise<T>) {
  const c = await db.$client.connect();
  try {
    await c.query("begin");
    const result = await fn(c);
    await c.query("commit");
    return result;
  } catch (err) {
    await c.query("rollback");
    throw err;
  } finally {
    c.release();
  }
}
const label = { type: "string", minLength: 1, maxLength: 80, pattern: "\\S" };
const uuid = { type: "string", format: "uuid" };
const roles = { type: "array", items: uuid, uniqueItems: true, maxItems: 100 };
function body(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return {
    schema: {
      body: {
        type: "object",
        properties,
        required,
        additionalProperties: false,
      },
    },
  };
}
export function team(app: FastifyInstance, db: Database) {
  const pool = db.$client;
  // Serialize mutations per organisation, then recheck privileges under the lock.
  function write(req: FastifyRequest, fn: (c: PoolClient, p: string) => Promise<unknown>) {
    return transaction(db, async (c) => {
      await c.query("select id from organisations where id=$1 for update", [req.org]);
      const permission = (
        await c.query("select permission from memberships where org=$1 and actor=$2", [
          req.org,
          req.actor.id,
        ])
      ).rows[0]?.permission;
      if (!permission || permission === "member") fail(403, "Administrator required");
      await fn(c, permission);
      return { ok: true };
    });
  }
  app.post<{ Body: { name: string } }>("/api/v1/organisations", body({ name: label }), (req) =>
    transaction(db, async (c) => {
      const {
        rows: [org],
      } = await c.query("insert into organisations(name) values($1) returning id", [
        req.body.name.trim(),
      ]);
      await c.query("insert into memberships values($1,$2,'owner')", [org.id, req.actor.id]);
      return org;
    }),
  );
  app.delete("/api/v1/team", (req) =>
    write(req, async (c, p) => {
      if (p !== "owner") fail(403, "Owner required");
      await c.query("delete from organisations where id=$1", [req.org]);
    }),
  );
  app.get("/api/v1/team", async (req) => {
    const args = [req.org];
    const members = (
      await pool.query(
        "select id,name,coalesce((select contact from user_profiles where actor=id),email) email,permission,array(select role from role_memberships r where r.org=m.org and r.actor=m.actor) roles from memberships m join users on actor=id where m.org=$1 order by name",
        args,
      )
    ).rows;
    const roles = (
      await pool.query(
        "select id,name,parent,description from roles where org=$1 order by name",
        args,
      )
    ).rows;
    const pending =
      req.permission === "member"
        ? []
        : (
            await pool.query(
              "select i.id,i.email,i.expires,o.sent,o.attempts from invitations i join invitation_outbox o on o.org=i.org and o.invitation=i.id where i.org=$1 and accepted is null and expires>now()",
              args,
            )
          ).rows;
    return { members, roles, pending };
  });
  app.post<{
    Body: { name: string; description?: string; id: string | null; parent: string | null };
  }>(
    "/api/v1/team/roles",
    body(
      {
        name: label,
        description: { type: "string", maxLength: 4000 },
        id: { ...uuid, nullable: true },
        parent: { ...uuid, nullable: true },
      },
      ["name", "id", "parent"],
    ),
    (req) =>
      write(req, async (c) => {
        const { id, name, parent, description } = req.body;
        if (!id) {
          await c.query("insert into roles(org,name,parent,description) values($1,$2,$3,$4)", [
            req.org,
            name.trim(),
            parent,
            description?.trim() ?? "",
          ]);
          return;
        }
        const ancestors = await c.query(
          "with recursive chain as (select id,parent from roles where org=$1 and id=$2 union select r.id,r.parent from roles r join chain on r.id=chain.parent where r.org=$1) select 1 from chain where id=$3",
          [req.org, parent, id],
        );
        if (ancestors.rowCount) fail(409, "A role cannot report to itself or its descendants");
        if (
          !(
            await c.query(
              "update roles set name=$3,parent=$4,description=coalesce($5,description) where org=$1 and id=$2",
              [req.org, id, name.trim(), parent, description?.trim()],
            )
          ).rowCount
        )
          fail(404, "Unknown role");
      }),
  );
  app.post<{ Body: { actor: string; permission: string; roles: string[] } }>(
    "/api/v1/team/members",
    body({
      actor: label,
      permission: { type: "string", enum: ["owner", "admin", "member", "remove"] },
      roles,
    }),
    (req) =>
      write(req, async (c, p) => {
        const { actor, permission, roles } = req.body;
        const args = [req.org, actor];
        const old = (
          await c.query("select permission from memberships where org=$1 and actor=$2", args)
        ).rows[0]?.permission;
        if (!old) fail(404, "Unknown member");
        if ((old === "owner" || permission === "owner") && old !== permission)
          fail(403, "Owner cannot be changed");
        if (p !== "owner" && (old !== "member" || permission !== "member"))
          fail(403, "Owner required");
        // A former role member must not silently reclaim open work on rejoining.
        await c.query(
          `update assignments a set claimant=null from work_items w
          where a.org=$1 and a.claimant=$2 and w.org=a.org and w.event=a.event and w.id=a.item
          and (w.completed_at is null or w.review)
          and ($4 or (a.actor is distinct from $2 and not ($2=any(a.extra_people)) and not (coalesce(a.role=any($3::uuid[]),false) or a.extra_roles && $3::uuid[])))`,
          [...args, roles, permission === "remove"],
        );
        if (permission === "remove") {
          await c.query("delete from memberships where org=$1 and actor=$2", args);
          return;
        }
        await c.query("update memberships set permission=$3 where org=$1 and actor=$2", [
          ...args,
          permission,
        ]);
        await c.query("delete from role_memberships where org=$1 and actor=$2", args);
        await c.query("insert into role_memberships select $1,unnest($3::uuid[]),$2", [
          ...args,
          roles,
        ]);
      }),
  );
  app.post<{ Body: { email: string; roles: string[] } }>(
    "/api/v1/team/invitations",
    body({ email: { type: "string", format: "email", maxLength: 254 }, roles }),
    (req) =>
      write(req, async (c) => {
        const email = req.body.email.toLowerCase();
        const args = [req.org, email];
        if (
          (
            await c.query(
              "select 1 from memberships join users on actor=id where org=$1 and email=$2",
              args,
            )
          ).rowCount
        )
          fail(409, "Already a member");
        await c.query(
          "delete from invitations where org=$1 and email=$2 and accepted is null",
          args,
        );
        const {
          rows: [invite],
        } = await c.query("insert into invitations(org,email) values($1,$2) returning id", args);
        await c.query("insert into invitation_roles select $1,$2,unnest($3::uuid[])", [
          req.org,
          invite.id,
          req.body.roles,
        ]);
        await c.query("insert into invitation_outbox(org,invitation,origin) values($1,$2,$3)", [
          req.org,
          invite.id,
          origin,
        ]);
      }),
  );
  app.post<{ Body: { token: string } }>(
    "/api/v1/invitations/accept",
    body({ token: label }),
    (req) =>
      transaction(db, async (c) => {
        const {
          rows: [invite],
        } = await c.query(
          "update invitations set accepted=now() where hash=$1 and email=$2 and accepted is null and expires>now() returning org,id",
          [digest(req.body.token), req.actor.email],
        );
        if (!invite) fail(403, "Invitation expired, used or addressed to another account");
        await c.query("insert into memberships values($1,$2,'member')", [invite.org, req.actor.id]);
        await c.query(
          "insert into role_memberships select org,role,$2 from invitation_roles where org=$1 and invitation=$3",
          [invite.org, req.actor.id, invite.id],
        );
        return { id: invite.org };
      }),
  );
}
