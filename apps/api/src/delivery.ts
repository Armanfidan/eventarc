import { Temporal } from "@js-temporal/polyfill";
import type { PoolClient } from "pg";
import type { Database } from "../../../packages/db/src";
import { evaluate } from "../../../packages/workflow/src/plan";
import { mailContent } from "./mail";
import { read } from "./lifecycle";
import { transaction } from "./team";

export type Rules = { before: number; after: number; daily: string; zone: string };
export const defaults: Rules = { before: 0, after: 0, daily: "", zone: "" };
export type Schedule = {
  org: string;
  event: string;
  name: string;
  creator: string;
  timezone: string;
  settings: Rules;
  version: string;
  changed: Date;
};
type Notice = {
  event: string;
  item: string | null;
  kind: string;
  actor: string;
  recipient: string;
  name: string;
  title: string;
  source: string;
  at: Date;
  zone: string;
  message: string;
  email: boolean;
};
const hour = 3600000;
export async function projectNotices(c: PoolClient, s: Schedule, now: Date, preview = false) {
  const { org, event, settings: r } = s;
  const zone = r.zone || s.timezone;
  const life = (await read(c, org, s.creator, event)).get(event);
  if (!life || (!preview && !["active", "delivered"].includes(life.state))) return [];
  const { nodes } = life;
  const { health } = evaluate(nodes, +now);
  const { rows: people } = await c.query(
    `select m.actor,u.name,m.permission!='member' as manager,coalesce(p.scheduled,true) as email,
 coalesce((select jsonb_object_agg(t.item,t.generation) from notification_targets t where t.org=m.org and t.event=$2 and t.actor=m.actor),'{}') items
 from memberships m join users u on m.actor=u.id left join notification_preferences p using(org,actor) where m.org=$1`,
    [org, event],
  );
  const jobs: Notice[] = [];
  const add = (
    kind: string,
    item: string | null,
    title: string,
    source: string,
    at: Date,
    message: string,
    member: (typeof people)[number],
  ) => {
    jobs.push({
      event,
      item,
      kind,
      title,
      source,
      at,
      zone,
      message,
      actor: member.actor,
      recipient: member.name,
      name: s.name,
      email: member.email,
    });
  };
  const tasks = nodes.filter((n) => n.kind === "task");
  const open = tasks.filter((n) => !n.done);
  const format = (due: string) =>
    new Date(due).toLocaleString("en-GB", {
      timeZone: zone,
      dateStyle: "medium",
      timeStyle: "short",
    });
  const generations = new Map(
    (
      await c.query("select item,generation from assignments where org=$1 and event=$2", [
        org,
        event,
      ])
    ).rows.map((a) => [a.item, a.generation]),
  );
  for (const n of open) {
    const due = Date.parse(n.due);
    const key = [generations.get(n.id), s.version, due].join(":");
    const detail = `Due ${format(n.due)} · ${zone}${n.blocked ? ` · Waiting for ${n.blockers.join(", ")}` : ""}`;
    for (const m of people) {
      if (r.before && due > +now && m.items[n.id])
        add("reminder", n.id, n.title, key, new Date(due - r.before * hour), detail, m);
      if (r.after && m.manager)
        add(
          "overdue",
          n.id,
          n.title,
          key,
          new Date(due + r.after * hour),
          `${n.people} · ${detail}`,
          m,
        );
    }
  }
  if (r.daily) {
    const today = Temporal.Instant.fromEpochMilliseconds(+now)
      .toZonedDateTimeISO(zone)
      .toPlainDate();
    const stamp = (day: Temporal.PlainDate) =>
      day.toZonedDateTime({ timeZone: zone, plainTime: r.daily }).epochMilliseconds;
    const time = stamp(today);
    const day = time < +s.changed || (preview && time < +now) ? today.add({ days: 1 }) : today;
    const urgent = health.ordered
      .map((id) => open.find((t) => t.id === id))
      .filter(
        (n) =>
          n &&
          (n.overdue || n.group === "Due soon" || n.priority === "Urgent" || n.priority === "High"),
      )
      .slice(0, 4);
    const blockers = open.filter((n) => n.blocked).slice(0, 3);
    const detail = [
      `${tasks.length - open.length}/${tasks.length} tasks complete · ${health.overdue} overdue · ${health.blocked} blocked`,
      ...urgent.map((n) => `${n?.title} · ${format(n?.due ?? "")}`),
      ...blockers.map((n) => `${n.title} needs ${n.blockers.join(", ")}`),
    ].join("\n");
    for (const m of people)
      if (m.manager || Object.keys(m.items).length)
        add("summary", null, "Daily summary", day.toString(), new Date(stamp(day)), detail, m);
  }
  return jobs;
}

// Materialise only due occurrences. Future work is derived from the current schedule,
// so moving a deadline cannot leave a second timer behind.
export async function scheduleDue(db: Database, now: Date, org?: string) {
  const events = await db.$client.query(
    `select org,event from effective_rules where state in ('active','delivered') and ($1::text is null or org=$1)`,
    [org],
  );
  for (const e of events.rows)
    await transaction(db, async (c) => {
      await lock(c, e.org, e.event);
      const rule = (
        await c.query("select * from effective_rules where org=$1 and event=$2", [e.org, e.event])
      ).rows[0];
      if (!rule) return;
      for (const j of await projectNotices(c, rule, now)) {
        if (j.at > now) continue;
        await c.query(
          `insert into notifications(org,event,item,actor,kind,source,message,created,retry_at,email_state)
 values($1,$2,$3,$4,$5,$6,$7,$8,$8,$9) on conflict do nothing`,
          [
            e.org,
            j.event,
            j.item,
            j.actor,
            j.kind,
            j.source,
            j.message,
            now,
            j.email ? "pending" : "off",
          ],
        );
      }
    });
}
async function lock(c: PoolClient, org: string, event: string) {
  await c.query("select id from organisations where id=$1 for share", [org]);
  await c.query("select event from event_versions where org=$1 and event=$2 for share", [
    org,
    event,
  ]);
}
type Mail = { to: string; subject: string; text: string; html: string; messageId: string };
export async function deliverNext(
  db: Database,
  send: (mail: Mail) => Promise<unknown>,
  now: Date,
  origin: string,
  org?: string,
) {
  return transaction(db, async (c) => {
    const job = (
      await c.query(
        `select * from notifications where email_state='pending' and retry_at<=$1 and ($2::text is null or org=$2)
 order by retry_at,id limit 1 for update skip locked`,
        [now, org],
      )
    ).rows[0];
    if (!job) return false;
    await lock(c, job.org, job.event);
    const row = (
      await c.query(
        `select coalesce((select contact from user_profiles where actor=u.id),u.email) email,coalesce(p.instant,false) instant,coalesce(p.scheduled,true) scheduled,
 e.name,w.title,w.completed_at,w.review,v.state from eligible_notifications n join users u on u.id=n.actor
 join demo.events e on e.id=n.event join event_versions v on v.org=n.org and v.event=n.event
 left join work_items w on w.org=n.org and w.event=n.event and w.id=n.item
 left join notification_preferences p on p.org=n.org and p.actor=n.actor where n.id=$1`,
        [job.id],
      )
    ).rows[0];
    const immediate = ["assignment", "ping"].includes(job.kind);
    let valid =
      row &&
      ["active", "delivered"].includes(row.state) &&
      (job.kind === "ping" || !row.completed_at || row.review);
    let message = job.message;
    if (valid && !immediate) {
      const rule = (
        await c.query("select * from effective_rules where org=$1 and event=$2", [
          job.org,
          job.event,
        ])
      ).rows[0];
      const live =
        rule &&
        (await projectNotices(c, rule, now)).find(
          (j) =>
            j.actor === job.actor && j.kind === job.kind && j.source === job.source && j.at <= now,
        );
      valid = !!live;
      if (live) message = live.message;
    }
    if (!valid || !(immediate ? row.instant : row.scheduled)) {
      await c.query("update notifications set email_state=$2 where id=$1", [
        job.id,
        valid ? "off" : "cancelled",
      ]);
      return true;
    }
    const link = `${origin}/${encodeURIComponent(job.org)}/events/${job.event}${job.item ? `?task=${job.item}` : ""}`;
    try {
      await send({
        messageId: `<${job.id}@eventarc.test>`,
        to: row.email,
        subject: `eventArc · ${row.name} · ${job.kind}`,
        ...mailContent(row.name, [row.title, message], "Open", link),
      });
    } catch {
      await c.query(
        `update notifications set attempts=attempts+1,email_state=case when attempts>=5 then 'failed' else 'pending' end,
 retry_at=$2::timestamptz+interval '10 seconds'*power(2,attempts) where id=$1`,
        [job.id, now],
      );
      return true;
    }
    await c.query("update notifications set sent=$2,email_state='sent',message=$3 where id=$1", [
      job.id,
      now,
      message,
    ]);
    return true;
  });
}
