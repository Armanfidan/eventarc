import { freshSubtasks, subtaskList } from "./subtasks";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import type { Database } from "../../../packages/db/src";
import {
  checkFields,
  completionFields,
  deriveAssignments,
  normalize,
  eventFields,
  type Field,
  type Step,
  validate,
} from "../../../packages/workflow/src/plan";
import { type ActorContext, admin, fail } from "./auth";
import { registerLifecycle } from "./lifecycle";
import { imageInput, saveCover } from "./profile";
import { transaction } from "./team";

export { activateEvent, instantiate, workspace } from "./lifecycle";

const uuid = { type: "string", format: "uuid" };
const label = { type: "string", maxLength: 100, pattern: "\\S" };
function object(properties: Record<string, unknown>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
const idx = { type: "integer", minimum: 0, maximum: 199 };
export const fieldKeys = { type: "array", items: label, maxItems: 80, uniqueItems: true };
export const step = {
  ...object({
    title: label,
    completionFields: fieldKeys,
    subtasks: subtaskList,
    description: { type: "string", maxLength: 4000 },
    extraRoles: { type: "array", items: uuid, uniqueItems: true, maxItems: 100 },
    members: { type: "array", items: uuid, uniqueItems: true, maxItems: 100 },
    role: { ...uuid, nullable: true },
    offset: { type: "integer", minimum: -3650, maximum: 3650 },
    after: { ...idx, nullable: true },
    kind: { type: "string", enum: ["milestone", "checkpoint", "task"] },
    parent: { ...idx, nullable: true },
    needs: { type: "array", items: idx, maxItems: 200, uniqueItems: true },
    mode: { type: "string", enum: ["manual", "automatic", "approval"] },
    approver: { ...uuid, nullable: true },
    required: { type: "boolean" },
    priority: { type: "string", enum: ["Normal", "High", "Low", "Urgent"] },
    duration: { type: "integer", minimum: 0, maximum: 525600 },
    gate: { type: "string", enum: ["delivery", "closure"] },
    anchor: { anyOf: [idx, { type: "string", enum: ["start", "end", "fixed"] }] },
    unit: { type: "string", enum: ["days", "hours"] },
    fixed: { type: "string", maxLength: 60 },
  }),
  required: ["title", "role", "offset"],
};
export const fields = {
  type: "array",
  maxItems: 80,
  items: {
    ...object({
      preset: imageInput,
      key: label,
      label,
      type: label,
      required: { type: "boolean" },
      options: { type: "array", items: label, uniqueItems: true },
    }),
    required: ["key", "label", "type", "required", "options"],
  },
};
const path = "/api/v1/workflow";
type Edit = { fields?: Field[]; lock?: number; name: string; steps: Step[]; base: string | null };

export async function record(
  c: PoolClient,
  req: ActorContext,
  event: string,
  action: string,
  item?: string,
  note?: string,
  link?: string,
  recipient?: string,
) {
  await c.query(
    `with inserted as (
 insert into activity(org,event,actor,action,item,note,link,recipient) values($1,$2,$3,$4,$5,$6,$7,$8) returning org,event,id)
 insert into workflow_outbox(org,event,entry) select * from inserted`,
    [req.org, event, req.actor.id, action, item, note, link, recipient],
  );
}

export function workflow(app: FastifyInstance, db: Database) {
  const pool = db.$client;
  registerLifecycle(app, db);
  app.get(`${path}/blueprints`, async (req) =>
    (
      await pool.query(
        `
 select b.id,b.blueprint,b.revision,b.name,b.status,b.fields,b.lock_version as lock,
 json_agg(t.spec || jsonb_build_object('title',t.title,'role',t.role) order by t.position) steps
 from blueprint_versions b join template_items t on t.org=b.org and t.version=b.id

 where b.org=$1 and ($2 or b.status='published') group by b.org,b.id order by b.name,b.revision desc`,
        [req.org, req.permission !== "member"],
      )
    ).rows.map((b) => ({ ...b, steps: deriveAssignments(b.steps.map(normalize)) })),
  );
  app.post<{ Body: Edit }>(
    `${path}/blueprints`,
    {
      schema: {
        body: {
          ...object({
            fields,
            lock: { type: "integer" },
            name: label,
            base: { ...uuid, nullable: true },
            steps: { type: "array", items: step, minItems: 1, maxItems: 200 },
          }),
          required: ["name", "base", "steps"],
        },
      },
    },
    (req) =>
      transaction(db, async (c) => {
        admin(req);
        const { name, steps, base } = req.body;
        let nodes: ReturnType<typeof validate>;
        try {
          nodes = validate(steps.map((s) => ({ ...s, subtasks: freshSubtasks(s.subtasks) })));
          checkFields(req.body.fields ?? []);
          for (const n of nodes) completionFields(req.body.fields ?? [], n.completionFields);
        } catch (err) {
          return fail(400, (err as Error).message);
        }
        const definitions = eventFields(req.body.fields ?? []);
        for (const field of definitions) {
          if (field.key === "cover")
            field.preset = (await saveCover(c, req.org, field.preset)) ?? "";
          else if ((field.preset?.length ?? 0) > 4000) fail(400, "Default value too long");
        }
        await checkAssignees(c, req.org, nodes);
        for (const n of nodes)
          if (
            n.mode === "approval" &&
            !(await c.query("select 1 from roles where org=$1 and id=$2", [req.org, n.approver]))
              .rowCount
          )
            fail(400, "Invalid approver");
        const org = req.org;
        let version = base;
        if (base) {
          const {
            rows: [previous],
          } = await c.query("select * from blueprint_versions where org=$1 and id=$2 for update", [
            org,
            base,
          ]);
          if (!previous || previous.status === "archived") fail(409, "Version unavailable");
          if (previous.status === "draft") {
            if (previous.lock_version !== req.body.lock)
              fail(409, "Draft changed. Reload before editing.");
            await c.query("delete from template_items where org=$1 and version=$2", [org, base]);
            await c.query("update blueprint_versions set name=$3 where org=$1 and id=$2", [
              org,
              base,
              name.trim(),
            ]);
          } else {
            version = (
              await c.query(
                "insert into blueprint_versions(org,blueprint,revision,name,status) select $1,$2,max(revision)+1,$3,'draft' from blueprint_versions where org=$1 and blueprint=$2 returning id",
                [org, previous.blueprint, name.trim()],
              )
            ).rows[0].id;
          }
        } else {
          version = (
            await c.query(
              "with b as (insert into blueprints(org) values($1) returning id) insert into blueprint_versions(org,blueprint,revision,name,status) select $1,id,1,$2,'draft' from b returning id",
              [org, name.trim()],
            )
          ).rows[0].id;
        }
        await c.query(
          "update blueprint_versions set fields=$3, lock_version=lock_version+1 where org=$1 and id=$2",
          [org, version, JSON.stringify(definitions)],
        );
        await saveTemplate(c, org, version as string, nodes);
        return { id: version };
      }),
  );
  app.post<{ Body: { id: string; action: "publish" | "archive" } }>(
    `${path}/status`,
    {
      schema: {
        body: object({ id: uuid, action: { type: "string", enum: ["publish", "archive"] } }),
      },
    },
    (req) =>
      transaction(db, async (c) => {
        admin(req);
        const { id, action } = req.body;
        const {
          rows: [v],
        } = await c.query("select * from blueprint_versions where org=$1 and id=$2 for update", [
          req.org,
          id,
        ]);
        if (!v || v.status === "archived" || (action === "publish" && v.status !== "draft"))
          fail(409, "Version unavailable");
        if (action === "publish")
          await c.query(
            "update blueprint_versions set status='archived' where org=$1 and blueprint=$2 and status='published'",
            [req.org, v.blueprint],
          );
        await c.query("update blueprint_versions set status=$3 where org=$1 and id=$2", [
          req.org,
          id,
          action === "publish" ? "published" : "archived",
        ]);
        return { ok: true };
      }),
  );
}
export async function saveTemplate(
  c: PoolClient,
  org: string,
  version: string,
  nodes: ReturnType<typeof validate>,
) {
  const ids = nodes.map(() => randomUUID());
  for (const [i, n] of nodes.entries()) {
    await c.query(
      "insert into template_items(org,version,id,kind,title,position,offset_days,role,spec) values($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [org, version, ids[i], n.kind, n.title.trim(), i, n.offset, n.role, n],
    );
  }
  for (const [i, n] of nodes.entries())
    if (n.parent !== null)
      await c.query("update template_items set parent=$4 where org=$1 and version=$2 and id=$3", [
        org,
        version,
        ids[i],
        ids[n.parent],
      ]);
}

export async function checkAssignees(c: PoolClient, org: string, nodes: Step[]) {
  const roles = new Set<string>(),
    people = new Set<string>();
  for (const n of nodes) {
    if (n.role) roles.add(n.role);
    if (n.extraRoles?.length && (!n.role || n.extraRoles.includes(n.role)))
      fail(400, "Check role selection");
    for (const id of n.extraRoles ?? []) roles.add(id);
    for (const id of n.members ?? []) people.add(id);
  }
  if (
    roles.size &&
    (
      await c.query("select id from roles where org=$1 and id=any($2::uuid[]) for share", [
        org,
        [...roles],
      ])
    ).rowCount !== roles.size
  )
    fail(400, "Choose current roles");
  if (
    people.size &&
    (
      await c.query(
        "select actor from memberships where org=$1 and actor=any($2::text[]) for share",
        [org, [...people]],
      )
    ).rowCount !== people.size
  )
    fail(400, "Choose current members");
}
