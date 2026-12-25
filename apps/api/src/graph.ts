import type { FastifyInstance } from "fastify";
import type { Database } from "../../../packages/db/src";
import { deriveAssignments, normalize } from "../../../packages/workflow/src/plan";
import { project, trace } from "../../../packages/workflow/src/graph";

import { admin, fail } from "./auth";
import { command, read } from "./lifecycle";
import { transaction } from "./team";

const str = { type: "string" },
  uuid = { ...str, format: "uuid" },
  integer = { type: "integer" };
function object(properties: Record<string, unknown>) {
  return {
    type: "object",
    required: Object.keys(properties),
    properties,
    additionalProperties: false,
  };
}
const strings = { type: "array", items: str };
const graphSchema = object({
  schemaVersion: integer,
  id: str,
  revision: integer,
  nodes: {
    type: "array",
    items: object({
      id: str,
      title: str,
      kind: str,
      owner: str,
      flags: strings,
      due: { ...str, nullable: true },
      gate: str,
      rule: str,
      editable: { type: "boolean" },
    }),
  },
  edges: {
    type: "array",
    items: object({
      source: str,
      target: str,
      kind: { ...str, enum: ["contains", "requires", "completion", "deadline", "stage"] },
    }),
  },
});
const base = "/api/v1/workflow/events/:id";
type EventParams = { id: string };
const params = object({ id: uuid });
export function graphs(app: FastifyInstance, db: Database) {
  for (const suffix of ["", "/health", "/tasks/:item"]) {
    const schema =
      suffix === "/health"
        ? { params }
        : suffix
          ? {
              params: object({ id: uuid, item: uuid }),
              response: {
                200: object({ predecessors: strings, successors: strings, impact: strings }),
              },
            }
          : { params, response: { 200: graphSchema } };
    app.get<{ Params: EventParams & { item?: string } }>(
      `${base}/graph${suffix}`,
      { schema },
      (req) =>
        transaction(db, async (c) => {
          const { id, item } = req.params;
          await c.query("set transaction isolation level repeatable read");
          const life = (await read(c, req.org, req.actor.id, id)).get(id);
          if (!life) fail(404, "Event unavailable");
          if (suffix === "/health")
            return {
              ...life.health,
              revision: life.revision,
              delivery: life.delivery,
              closure: life.closure,
            };
          const graph = project(id, life.revision, life.nodes, life.state, life.start, life.end);
          if (item) {
            if (!life.nodes.some((n) => n.id === item)) fail(404, "Unknown item");
            return trace(graph, item);
          }
          return graph;
        }),
    );
  }
  app.get<{ Params: EventParams; Querystring: { version: string } }>(
    "/api/v1/workflow/blueprints/:id/graph",
    { schema: { params, querystring: object({ version: uuid }), response: { 200: graphSchema } } },
    async (req) => {
      admin(req);
      const { rows } = await db.$client.query(
        `select t.id,t.title,t.spec,t.role,b.lock_version
 from template_items t join blueprint_versions b on b.org=t.org and b.id=t.version
 where b.org=$1 and b.blueprint=$2 and b.id=$3 order by t.position`,
        [req.org, req.params.id, req.query.version],
      );
      if (!rows.length) fail(404, "Unknown version");
      const directory = await db.$client.query<{ id: string; name: string; staffed: boolean }>(
        `
        select r.id::text, r.name, exists(select from role_memberships rm where rm.org=r.org and rm.role=r.id) staffed
        from roles r where r.org=$1
        union all select u.id,u.name,true from users u join memberships m on u.id=m.actor where m.org=$1`,
        [req.org],
      );
      const names = new Map(directory.rows.map((entry) => [entry.id, entry]));
      const nodes = deriveAssignments(
        rows.map(({ spec, title, role }, i) => normalize({ ...spec, title, role }, i)),
      );
      return project(
        req.query.version,
        rows[0].lock_version,
        nodes.map((node, i) => {
          const owners = [node.role, ...(node.extraRoles ?? []), ...(node.members ?? [])].flatMap(
            (id) => (id && names.has(id) ? [names.get(id)] : []),
          );
          return {
            ...node,
            id: rows[i].id,
            owner: owners.map((person) => person?.name).join(" + ") || "Unassigned",
            unstaffed: !owners.some((person) => person?.staffed),
          };
        }),
      );
    },
  );
  for (const op of ["addEdge", "removeEdge", "validateEdge"] as const) {
    app.route<{ Params: EventParams; Body: { source: string; target: string; revision: number } }>({
      method: op === "removeEdge" ? "DELETE" : "POST",
      url: base + (op === "validateEdge" ? "/graph/validate" : "/dependencies"),
      schema: { params, body: object({ source: uuid, target: uuid, revision: integer }) },
      handler: (req) =>
        command(db, req, {
          event: req.params.id,
          item: req.body.target,
          source: req.body.source,
          action: op,
          revision: req.body.revision,
        }),
    });
  }
}
