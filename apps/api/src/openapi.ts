import { organisationRoute } from "./auth";
import { fields, step } from "./workflow";

const str = { type: "string" },
  nullable = { ...str, nullable: true },
  int = { type: "integer" },
  bool = { type: "boolean" };
const map = { type: "object", additionalProperties: true };
const array = (items: object) => ({ type: "array", items });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const object = (properties: Record<string, object>, optional: Record<string, object> = {}) => ({
  type: "object",
  properties: { ...properties, ...optional },
  required: Object.keys(properties),
});
const id = object({ id: str }),
  ok = object({ ok: bool });
const entry = object({ id: str, name: str });
const history = array(
  object({
    id: str,
    item: nullable,
    created: str,
    name: str,
    action: str,
    title: nullable,
    note: nullable,
    link: nullable,
    recipient: nullable,
  }),
);
const health = { overdue: int, blocked: int, unstaffed: array(str), ordered: array(str) };
const work = object(
  {
    id: str,
    owner: str,
    people: str,
    direct: nullable,
    claimant: nullable,
    claimedByMe: bool,
    due: str,
    override: nullable,
    completedAt: nullable,
    completedBy: nullable,
    blocked: bool,
    blockers: array(str),
    blockerIds: array(str),
    done: bool,
    overdue: bool,
    group: str,
    unstaffed: bool,
    mine: bool,
    canApprove: bool,
    pending: bool,
    review: bool,
    inMyWork: bool,
    canComplete: bool,
    canStart: bool,
    canRelease: bool,
    assignees: array(entry),
    directlyAssigned: bool,
    missingApprover: nullable,
  },
  { ...step.properties, title: str, members: array(str), proposedFields: map, legacyOwner: str },
);
work.required.push(
  "title",
  "role",
  "offset",
  "kind",
  "parent",
  "needs",
  "mode",
  "priority",
  "gate",
  "required",
  "anchor",
  "unit",
);
const lifecycle = object({
  event: str,
  state: str,
  revision: int,
  start: str,
  end: nullable,
  zone: str,
  owner: str,
  description: str,
  coverImage: nullable,
  blueprint: str,
  fields,
  custom: map,
  delivery: bool,
  closure: bool,
  health: object(health),
  summary: object({ required: int, completed: int }),
  nodes: array(ref("WorkItem")),
  history,
  pings: array(object({ id: str, item: str, name: str, note: nullable })),
});
const workEvent = object({ id: str, name: str, revision: int, zone: str });
const responses: Record<string, object> = {
  "GET events": array(ref("Event")),
  "GET events/{id}": ref("Event"),
  "GET me/work": object({
    tasks: array(object({ event: workEvent, task: ref("WorkItem") })),
    pings: array(object({ event: workEvent, id: str, item: str, name: str, note: nullable })),
  }),
  "GET me": object({
    user: object(
      { id: str, name: str, email: str, loginEmail: str },
      { username: nullable, photo: nullable, details: nullable },
    ),
    organisations: array(object({ id: str, name: str, permission: str })),
  }),
  "GET team": object({
    members: array(object({ id: str, name: str, email: str, permission: str, roles: array(str) })),
    roles: array(object({ id: str, name: str, parent: nullable, description: str })),
    pending: array(object({ id: str, email: str, sent: nullable, expires: str, attempts: int })),
  }),
  "POST organisations": id,
  "POST invitations/accept": id,
  "GET workflow/history/{id}": history,
  "GET workflow/events/{id}/graph/health": object({
    ...health,
    revision: int,
    delivery: bool,
    closure: bool,
  }),
  "GET workflow/blueprints": array(
    object({
      id: str,
      blueprint: str,
      revision: int,
      lock: int,
      name: str,
      status: { ...str, enum: ["published", "draft", "archived"] },
      fields,
      steps: array(step),
    }),
  ),
  "POST workflow/blueprints": id,
  "GET workflow/changes": object({
    changes: str,
    unread: str,
    roles: nullable,
    members: nullable,
    inbox: str,
    preferences: nullable,
  }),
  "GET workflow/retries": array(
    object({
      id: str,
      kind: str,
      attempts: int,
      retry_at: nullable,
      email_state: str,
      name: str,
      recipient: str,
    }),
  ),
  "POST workflow/inbox/read": object({ ok: bool }, { event: str, item: nullable }),
  "POST workflow/automation": {
    oneOf: [
      ok,
      object({ level: str, settings: object({ before: int, after: int, daily: str, zone: str }) }),
      object({
        preview: str,
        jobs: array(
          object({
            name: str,
            title: nullable,
            at: str,
            zone: str,
            recipient: str,
            kind: str,
            email: bool,
            draft: bool,
            message: str,
          }),
        ),
      }),
    ],
  },
};
type Operation = {
  operationId?: string;
  parameters?: object[];
  security?: object[];
  responses: Record<string, { description: string; content?: Record<string, { schema: object }> }>;
};
type Document = {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, object>; securitySchemes?: object };
};
const response = (schema: object, media = "application/json") => ({
  description: "Success",
  content: { [media]: { schema } },
});

// Describe read models without passing them through Fastify's field-stripping serializer.
export function describe(doc: Document) {
  const events = doc.paths["/api/v1/events"].get.responses[200].content?.["application/json"]
    .schema as { items: { properties: Record<string, object> } };
  events.items.properties.lifecycle = ref("Lifecycle");
  Object.assign(doc.components.schemas, {
    Event: events.items,
    Lifecycle: lifecycle,
    WorkItem: work,
    Error: object({ message: str, requestId: str }),
  });
  doc.components.securitySchemes = {
    browserSession: {
      type: "apiKey",
      in: "cookie",
      name: "eventarc_session",
      description: "Hosted browser session. Mutations require the configured web Origin.",
    },
  };
  for (const [path, methods] of Object.entries(doc.paths)) {
    if (!path.startsWith("/api/v1/")) continue;
    const resource = path.slice("/api/v1/".length);
    for (const [method, op] of Object.entries(methods)) {
      op.operationId = [
        method,
        ...resource.split("/").map((segment) => segment.replace(/^\{(.*)\}$/, "by_$1")),
      ].join("_");
      if (organisationRoute(path)) {
        op.parameters ??= [];
        op.parameters.push({
          name: "x-organisation",
          in: "header",
          required: true,
          schema: str,
        });
      }
      if (resource.startsWith("auth/"))
        op.responses = { "302": { description: "Browser redirect" } };
      else {
        op.security = [{ browserSession: [] }];
        const key = `${method.toUpperCase()} ${resource}`;
        if (resource === "images/{id}")
          op.responses[200] = response({ ...str, format: "binary" }, "image/jpeg");
        else if (resource === "workflow/stream")
          op.responses[200] = response(str, "text/event-stream");
        else if (responses[key]) op.responses[200] = response(responses[key]);
        else if (op.responses[200] && !op.responses[200].content) {
          if (method === "get") throw Error(`Missing response for ${key}`);
          op.responses[200] = response(ok);
        }
      }
      for (const status of [400, 401, 403, 404, 409, 429, 500])
        op.responses[status] = {
          description: "Request failed",
          content: { "application/json": { schema: ref("Error") } },
        };
    }
  }
  return doc;
}
