import rateLimit from "@fastify/rate-limit";
import { randomUUID } from "node:crypto";
import { runtime } from "./config";
import swagger from "@fastify/swagger";
import { eq } from "drizzle-orm";
import Fastify from "fastify";
import type { Database } from "../../../packages/db/src";
import { type Brief, setDone } from "../../../packages/db/src/events";
import { events, tasks } from "../../../packages/db/src/schema";
import { admin, auth, fail, origin } from "./auth";
import { communications } from "./communications";
import { graphs } from "./graph";
import { imageInput, profiles } from "./profile";
import { team } from "./team";
import { activateEvent, instantiate, workflow, workspace } from "./workflow";

const string = { type: "string" };
const uuid = { type: "string", format: "uuid" };
const bool = { type: "boolean" };
const int = { type: "integer" };
function object(properties: Record<string, unknown>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
const label = { ...string, minLength: 1, maxLength: 100, pattern: "\\S" };
const brief = {
  name: label,
  venue: { ...string, maxLength: 100 },
  organisation: { type: "string", maxLength: 80 },
  day: { type: "string", format: "date", pattern: "^[1-9][0-9]{3}-" },
  cover: { ...int, minimum: 0, maximum: 5 },
};
const task = object({
  id: uuid,
  eventId: uuid,
  title: string,
  owner: string,
  assignee: { ...string, nullable: true },
  position: int,
  done: bool,
});
const item = {
  ...task,
  properties: {
    ...task.properties,
    due: string,
    completedBy: { ...string, nullable: true },
    completedAt: { ...string, nullable: true },
    blocked: bool,
    prerequisite: { ...string, nullable: true },
    people: string,
    blueprint: string,
  },
};
const core = object({
  ...brief,
  id: uuid,
  draft: bool,
  progress: { ...int, nullable: true },
  days: int,
  tasks: { type: "array", items: item },
});
const event = {
  ...core,
  properties: {
    ...core.properties,
    milestone: item,
    lifecycle: { type: "object", additionalProperties: true },
  },
};
const status = object({ ok: bool });
const error = object({ message: string, requestId: string });
const errors = { 401: error, 400: error, 403: error, 404: error, 500: error };
const params = object({ id: uuid });

export async function buildApp(db: Database, logger = false, vercel = false) {
  const app = Fastify({
    trustProxy: runtime.proxy,
    // Older web builds used the demo prefix and the activate verb.
    rewriteUrl: (request) =>
      (request.url ?? "/")
        .replace(/^\/api\/v1\/demo\/(events|tasks)(?=\/|\?|$)/, "/api/v1/$1")
        .replace(/^(\/api\/v1\/events\/[^/?]+)\/activate(?=\?|$)/, "$1/publish"),
    logger: logger
      ? {
          serializers: {
            err: () => ({ type: "request_error", message: "Request failed", stack: "" }),
            req: (req: { method: string }) => ({ method: req.method }),
          },
        }
      : false,
    genReqId: () => randomUUID(),
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });
  await app.register(swagger, {
    openapi: { info: { title: "eventArc API", version: "1.0.0" } },
  });
  app.addHook("onRequest", async (req, reply) => {
    reply
      .header("x-content-type-options", "nosniff")
      .header("referrer-policy", "no-referrer")
      .header("content-security-policy", "default-src 'none'; frame-ancestors 'none'");
    if (runtime.hosted) reply.header("strict-transport-security", "max-age=31536000");
    reply.header("x-request-id", req.id).header("cache-control", "no-store");
    if (!runtime.hosts.has(req.hostname) || (req.headers.origin && req.headers.origin !== origin)) {
      return reply.code(403).send({ requestId: req.id, message: "Invalid host or origin" });
    }
  });
  app.addHook("onResponse", async (req, reply) => {
    if (reply.elapsedTime > 500 && !req.routeOptions.url?.endsWith("/stream"))
      req.log.warn(
        { route: req.routeOptions.url, elapsedMs: Math.round(reply.elapsedTime) },
        "Slow API response",
      );
  });
  if (runtime.hosted) {
    await app.register(rateLimit, {
      max: 300,
      keyGenerator: (req) => (vercel ? String(req.headers["x-real-ip"] || req.ip) : req.ip),
      timeWindow: "1 minute",
      global: false,
      allowList: (req) => req.url === "/ready" || req.url === "/health",
    });
    // Run before session lookup, including requests that will fail authentication.
    app.addHook("onRequest", app.rateLimit());
  }
  await auth(app, db);
  profiles(app, db);
  team(app, db);
  workflow(app, db);
  graphs(app, db);
  communications(app, db);
  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send({ message: "Route not found", requestId: req.id }),
  );
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const dbError = ["23505", "23503"].includes((err as { code?: string }).code ?? "");
    const code = dbError ? 409 : err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (code === 500)
      req.log.error({ route: req.routeOptions.url, status: code }, "Request failed");
    reply.code(code).send({
      requestId: req.id,
      message:
        (err as { publicMessage?: string }).publicMessage ??
        (dbError
          ? "Duplicate or invalid reference"
          : code === 429
            ? "Too many requests. Try again later."
            : code === 500
              ? "Request failed"
              : "Invalid request"),
    });
  });
  app.get("/health", { schema: { response: { 200: status } } }, async () => ({ ok: true }));
  app.get("/ready", { schema: { response: { 200: status, 503: status } } }, async (_, reply) => {
    try {
      await db.select().from(events).leftJoin(tasks, eq(tasks.eventId, events.id)).limit(0);
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });
  app.get("/api/v1/me/work", async (req) => {
    const shows = await workspace(db, req);
    const entries = shows.flatMap((show) => {
      if (!("lifecycle" in show)) return [];
      const { nodes, revision, zone, pings } = show.lifecycle;
      const event = { id: show.id, name: show.name, revision, zone };
      return [{ event, pings, tasks: nodes.filter((n) => n.inMyWork) }];
    });
    return {
      tasks: entries
        .flatMap(({ event, tasks }) => tasks.map((task) => ({ event, task })))
        .sort((a, b) => Date.parse(a.task.due) - Date.parse(b.task.due)),
      pings: entries.flatMap(({ event, pings }) =>
        pings.map(({ id, item, name, note }) => ({ event, id, item, name, note })),
      ),
    };
  });
  const path = "/api/v1/events";
  app.get(
    path,
    { schema: { response: { 200: { type: "array", items: event }, ...errors } } },
    (req) => workspace(db, req),
  );
  app.get<{ Params: { id: string } }>(
    `${path}/:id`,
    { schema: { params, response: { 200: event, ...errors } } },
    async (req) => {
      const [show] = await workspace(db, req, req.params.id);
      if (!show) fail(404, "Event unavailable");
      return show;
    },
  );
  app.post<{ Body: Brief & { version: string } }>(
    path,
    {
      schema: {
        body: {
          ...object({
            ...brief,
            version: uuid,
            coverImage: imageInput,
            description: { type: "string", maxLength: 5000 },
            time: string,
            end: string,
            zone: string,
            custom: { type: "object", additionalProperties: true },
          }),
          required: [...Object.keys(brief), "version"],
        },
        response: { 201: object({ id: uuid }), ...errors },
      },
    },
    async (req, reply) => {
      admin(req);
      if (req.body.organisation !== req.org) fail(403, "Wrong organisation");
      const id = await instantiate(db, req, req.body);
      return reply.code(201).send({ id });
    },
  );
  app.patch<{ Params: { id: string }; Body: { done: boolean } }>(
    "/api/v1/tasks/:id",
    { schema: { params, body: object({ done: bool }), response: { 200: status, ...errors } } },
    async (req, reply) => {
      if (
        !(await setDone(
          db,
          req.params.id,
          req.body.done,
          req.org,
          req.permission === "member" ? req.actor.id : undefined,
        ))
      )
        return reply.code(404).send({ message: "Task not found", requestId: req.id });
      return { ok: true };
    },
  );
  app.post<{ Params: { id: string } }>(
    `${path}/:id/publish`,
    { schema: { params, body: object({}), response: { 200: status, ...errors } } },
    async (req, _reply) => {
      admin(req);
      return activateEvent(db, req, req.params.id);
    },
  );
  await app.ready();
  return app;
}
