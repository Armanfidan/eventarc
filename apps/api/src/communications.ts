import { Readable } from "node:stream";
import { setTimeout as wait } from "node:timers/promises";
import type { FastifyInstance } from "fastify";
import type { Database } from "../../../packages/db/src";
import { admin, digest, fail, session } from "./auth";
import { defaults, projectNotices, type Rules } from "./delivery";
import { transaction } from "./team";

const path = "/api/v1/workflow";
const uuid = { type: "string", format: "uuid" };
const boolean = { type: "boolean" };
function body(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return {
    schema: { body: { type: "object", properties, required, additionalProperties: false } },
  };
}
const text = { type: "string" };
const timestamp = { type: "string", format: "date-time" };
const preferences = body({ instant: boolean, scheduled: boolean, popups: boolean }).schema.body;
const inbox = body({
  more: boolean,
  unread: { type: "integer" },
  preferences,
  messages: {
    type: "array",
    items: body({
      id: uuid,
      event: uuid,
      item: { ...uuid, nullable: true },
      title: { ...text, nullable: true },
      created: timestamp,
      seen: boolean,
      name: text,
      message: text,
      kind: { type: "string", enum: ["assignment", "ping", "reminder", "overdue", "summary"] },
    }).schema.body,
  },
}).schema.body;
const hours = { type: "integer", minimum: 0, maximum: 720 };
const fields = {
  before: hours,
  after: hours,
  daily: { type: "string", pattern: "^$|^([01][0-9]|2[0-3]):[0-5][0-9]$" },
  zone: { type: "string", maxLength: 80 },
};
type Input = {
  event?: string;
  blueprint?: string;
  action: "load" | "preview" | "save" | "inherit";
  settings?: Rules;
  preview?: string;
};
export function communications(app: FastifyInstance, db: Database) {
  const pool = db.$client;
  let stopping = false;
  app.addHook("preClose", async () => {
    stopping = true;
  });
  async function marker(org: string, actor: string) {
    return (
      await pool.query(
        `select
 (select count(*) from workflow_outbox where org=$1) changes,
 (select count(*) from activity where org=$1 and recipient=$2 and not seen) unread,
 (select md5(string_agg(actor||role::text,',' order by actor,role)) from role_memberships where org=$1) roles,
 (select md5(string_agg(actor||permission,',' order by actor)) from memberships where org=$1) members,
 (select concat(count(*),'-',count(*) filter(where not seen),'-',max(created)) from eligible_notifications where org=$1 and actor=$2) inbox,
 (select row(p.instant,p.scheduled,p.popups)::text from notification_preferences p where org=$1 and actor=$2) preferences`,
        [org, actor],
      )
    ).rows[0];
  }
  app.get(`${path}/changes`, (req) => marker(req.org, req.actor.id));
  app.get(`${path}/stream`, { schema: { produces: ["text/event-stream"] } }, async (req, res) => {
    const hash = digest(req.cookies[session] ?? "");
    let closed = false;
    res.raw.on("close", () => {
      closed = true;
    });
    const deadline = process.env.VERCEL === "1" ? Date.now() + 90000 : Infinity;
    async function* events() {
      let previous = "";
      for (let i = 0; !closed && !stopping && Date.now() < deadline; i++) {
        const allowed = await pool.query(
          "select 1 from sessions s join memberships m using(actor) where s.hash=$1 and s.expires>now() and m.org=$2 and s.actor=$3",
          [hash, req.org, req.actor.id],
        );
        if (!allowed.rowCount) {
          yield "event: revoked\ndata: {}\n\n";
          return;
        }
        const next = JSON.stringify(await marker(req.org, req.actor.id));
        if (next !== previous) yield "data: refresh\n\n";
        else if (i % 12 === 0) yield ": alive\n\n";
        previous = next;
        await wait(1000);
      }
    }
    return res
      .type("text/event-stream")
      .header("X-Accel-Buffering", "no")
      .send(Readable.from(events()));
  });
  app.get<{ Querystring: { before?: string; unread?: string } }>(
    `${path}/inbox`,
    {
      schema: {
        response: { 200: inbox },
        querystring: {
          type: "object",
          properties: { before: uuid, unread: { type: "string", enum: ["1"] } },
        },
      },
    },
    async (req) => {
      const args = [req.org, req.actor.id];
      const messages = (
        await pool.query(
          `select n.id,n.event,n.item,n.kind,n.message,n.created,n.seen,e.name,w.title from eligible_notifications n
 join demo.events e on e.id=n.event left join work_items w on (w.org,w.event,w.id)=(n.org,n.event,n.item)
 where n.org=$1 and n.actor=$2 and (not $4 or not n.seen) and ($3::uuid is null or (n.created,n.id)<(select created,id from notifications where org=$1 and actor=$2 and id=$3))
 order by n.created desc,n.id desc limit 51`,
          [...args, req.query.before ?? null, req.query.unread === "1"],
        )
      ).rows;
      const unread = Number(
        (
          await pool.query(
            "select count(*) from eligible_notifications where org=$1 and actor=$2 and not seen",
            args,
          )
        ).rows[0].count,
      );
      const preferences = (
        await pool.query(
          "select instant,scheduled,popups from notification_preferences where org=$1 and actor=$2",
          args,
        )
      ).rows[0] ?? { instant: false, scheduled: true, popups: true };
      return { messages: messages.slice(0, 50), more: messages.length > 50, unread, preferences };
    },
  );
  app.post<{ Body: { id?: string; seen: boolean } }>(
    `${path}/inbox/read`,
    body({ id: uuid, seen: boolean }, ["seen"]),
    (req) =>
      transaction(db, async (c) => {
        const { rows } = await c.query(
          `update notifications n set seen=$4 from eligible_notifications v where n.id=v.id and n.org=$1 and n.actor=$2 and ($3::uuid is null or n.id=$3)
 returning n.event,n.item,n.source,n.kind`,
          [req.org, req.actor.id, req.body.id ?? null, req.body.seen],
        );
        if (req.body.id && !rows.length) fail(404, "Message no longer available");
        await c.query(
          "update activity set seen=$3 where org=$1 and recipient=$2 and id::text=any($4::text[])",
          [
            req.org,
            req.actor.id,
            req.body.seen,
            rows.filter((x) => x.kind === "ping").map((x) => x.source),
          ],
        );
        return { ok: true, event: rows[0]?.event, item: rows[0]?.item };
      }),
  );
  app.post<{ Body: { instant: boolean; scheduled: boolean; popups: boolean } }>(
    `${path}/preferences`,
    { schema: { body: preferences } },
    async (req) => {
      const { instant, scheduled, popups } = req.body;
      await pool.query(
        `insert into notification_preferences values($1,$2,$3,$4,$5)
 on conflict(org,actor) do update set instant=$3,scheduled=$4,popups=$5`,
        [req.org, req.actor.id, instant, scheduled, popups],
      );
      return { ok: true };
    },
  );
  app.get(`${path}/retries`, async (req) => {
    admin(req);
    return (
      await pool.query(
        `select n.id,n.kind,n.attempts,n.retry_at,n.email_state,e.name,u.name recipient from notifications n
 join demo.events e on e.id=n.event join users u on u.id=n.actor where n.org=$1 and n.attempts>0 and n.email_state in ('pending','failed') order by n.retry_at limit 100`,
        [req.org],
      )
    ).rows;
  });
  app.post<{ Body: { id: string } }>(`${path}/retry`, body({ id: uuid }), async (req) => {
    admin(req);
    const result = await pool.query(
      "update notifications set retry_at=now(),attempts=0,email_state='pending' where org=$1 and id=$2 and email_state='failed'",
      [req.org, req.body.id],
    );
    if (!result.rowCount) fail(409, "Only failed messages can be retried");
    return { ok: true };
  });
  app.post<{ Body: Input }>(
    `${path}/automation`,
    body(
      {
        action: { type: "string", enum: ["load", "preview", "save", "inherit"] },
        event: uuid,
        blueprint: uuid,
        preview: { type: "string" },
        settings: body(fields).schema.body,
      },
      ["action"],
    ),
    (req) =>
      transaction(db, async (c) => {
        admin(req);
        const { action, event, blueprint, settings } = req.body;
        if (event && blueprint) fail(400, "Select one scope");
        const org = req.org;
        await c.query("select id from organisations where id=$1 for update", [org]);
        if (
          !(
            await c.query(
              "select 1 from memberships where org=$1 and actor=$2 and permission!='member'",
              [org, req.actor.id],
            )
          ).rowCount
        )
          fail(403, "Administrator required");
        const args = [org, blueprint ?? null, event ?? null];
        const events = (
          await c.query(
            `select v.event,b.blueprint,v.creator,v.timezone,e.name,v.state from event_versions v
 join blueprint_versions b on b.org=v.org and b.id=v.version join demo.events e on e.id=v.event
 where v.org=$1 and ($2::uuid is null or b.blueprint=$2) and ($3::uuid is null or v.event=$3) and v.state in ('active','draft','delivered')`,
            args,
          )
        ).rows;
        if (
          (event && !events.length) ||
          (blueprint &&
            !(await c.query("select 1 from blueprints where org=$1 and id=$2", [org, blueprint]))
              .rowCount)
        )
          fail(404, "Scope unavailable");
        const own =
          "org=$1 and blueprint is not distinct from $2::uuid and event is not distinct from $3::uuid";
        if (action === "inherit") {
          if (!event && !blueprint) fail(400, "Select an override");
          await c.query(`delete from notification_rules where ${own}`, args);
        }
        const rules = (await c.query("select * from notification_rules where org=$1", [org])).rows;
        const match = (b: string | null, e: string | null) =>
          rules.find((x) => x.event === e && x.blueprint === b);
        const current =
          match(args[1], args[2]) ??
          match(blueprint ?? (event ? events[0]?.blueprint : null) ?? null, null) ??
          match(null, null);
        const level = current?.event ? "Event" : current?.blueprint ? "Blueprint" : "Organisation";
        if (action === "load" || action === "inherit")
          return { settings: current?.settings ?? defaults, level };
        if (!settings) fail(400, "Settings required");
        if (settings.zone)
          try {
            new Intl.DateTimeFormat("en", { timeZone: settings.zone });
          } catch {
            fail(400, "Unknown time zone");
          }
        const version = digest(JSON.stringify([args, settings, current?.version]));
        if (action === "save") {
          if (req.body.preview !== version) fail(409, "Preview these settings before saving");
          await c.query(
            `insert into notification_rules(org,blueprint,event,settings) values($1,$2,$3,$4)
 on conflict(org,blueprint,event) do update set settings=excluded.settings,version=gen_random_uuid(),changed=now() where notification_rules.settings is distinct from excluded.settings`,
            [...args, settings],
          );
          return { ok: true };
        }
        const now = new Date(),
          jobs = [];
        for (const e of events) {
          if (!event && (match(null, e.event) || (!blueprint && match(e.blueprint, null))))
            continue;
          for (const j of await projectNotices(
            c,
            { ...e, org, settings, version, changed: now },
            now,
            true,
          )) {
            jobs.push({
              name: j.name,
              title: j.title,
              at: j.at < now ? now : j.at,
              zone: j.zone,
              recipient: j.recipient,
              kind: j.kind,
              email: j.email,
              draft: e.state === "draft",
              message: j.message,
            });
          }
        }
        return { preview: version, jobs: jobs.sort((a, b) => +a.at - +b.at) };
      }),
  );
}
