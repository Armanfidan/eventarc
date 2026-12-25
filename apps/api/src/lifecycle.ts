import { freshSubtasks, subtaskList } from "./subtasks";
import { randomUUID } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import type { Database } from "../../../packages/db/src";
import { type Brief, listEvents } from "../../../packages/db/src/events";
import { progress } from "../../../packages/workflow/src/calendar";
import {
  checkFields,
  completionFields,
  customFields,
  deriveAssignments,
  normalize,
  evaluate,
  eventFields,
  execution,
  type Field,
  type Life,
  local,
  move,
  order,
  schedule,
  validate,
  type Work,
  type Subtask,
} from "../../../packages/workflow/src/plan";
import { type ActorContext, admin, fail } from "./auth";
import { imageInput, saveCover } from "./profile";
import { readAssignmentLabels, transaction } from "./team";
import { checkAssignees, fieldKeys, record } from "./workflow";

function checked<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    return fail(400, (err as Error).message);
  }
}
function dayOf(instant: string, zone: string) {
  return Temporal.Instant.from(instant).toZonedDateTimeISO(zone).toPlainDate().toString();
}
type Input = Brief & {
  version: string;
  description?: string;
  coverImage?: string;
  custom?: Record<string, unknown>;
  zone?: string;
  time?: string;
  end?: string;
};
function checkDetails(fields: Field[], venue: string, description?: string, end?: string | null) {
  for (const f of eventFields(fields)) {
    if (
      f.required &&
      ((f.key === "venue" && !venue?.trim()) ||
        (f.key === "description" && !description?.trim()) ||
        (f.key === "end" && !end))
    )
      throw Error(`${f.label} is required`);
  }
}
// Refresh the same rows used for permissions, inbox delivery and role membership changes.
export async function syncContainers(c: PoolClient, org: string, event: string) {
  const { rows } = await c.query(
    `select w.id,w.spec,a.role,a.extra_roles "extraRoles",
    array_remove(array_prepend(a.actor,a.extra_people),null) members
    from work_items w join assignments a on (a.org,a.event,a.item)=(w.org,w.event,w.id)
    where w.org=$1 and w.event=$2 order by w.position`,
    [org, event],
  );
  const nodes = deriveAssignments(
    rows.map(({ spec, ...assignment }, i) => normalize({ ...spec, ...assignment }, i)),
  );
  const changes = nodes.flatMap((n, i) => {
    const old = rows[i];
    if (
      n.kind === "task" ||
      (old.role === n.role &&
        old.extraRoles.join() === n.extraRoles?.join() &&
        old.members.join() === n.members?.join())
    )
      return [];
    return [
      {
        id: old.id,
        role: n.role,
        roles: n.extraRoles,
        person: n.members?.[0],
        people: n.members?.slice(1),
      },
    ];
  });
  if (changes.length)
    await c.query(
      `update assignments a set role=x.role,actor=x.person,
    extra_roles=x.roles,extra_people=x.people,claimant=null,generation=gen_random_uuid()
    from jsonb_to_recordset($3::jsonb) as x(id uuid,role uuid,roles uuid[],person text,people text[])
    where a.org=$1 and a.event=$2 and a.item=x.id`,
      [org, event, JSON.stringify(changes)],
    );
}

export async function attach(
  c: PoolClient,
  event: string,
  actor: string,
  brief: Input,
  legacy?: { owner: string; assignee: string; done: boolean }[],
  draft = true,
) {
  const { organisation: org, version, zone = "Europe/London", day } = brief;
  const {
    rows: [v],
  } = await c.query(
    "select fields from blueprint_versions where org=$1 and id=$2 and status='published' for share",
    [org, version],
  );
  if (!v) fail(409, "Choose a published blueprint");
  const items = (
    await c.query("select * from template_items where org=$1 and version=$2 order by position", [
      org,
      version,
    ])
  ).rows;
  const specs = checked(() => validate(items.map((t) => ({ ...t.spec, role: t.role }))));
  await checkAssignees(c, org, specs);
  const { start, end, dates } = checked(() => {
    checkFields(customFields(v.fields), brief.custom ?? {});
    checkDetails(v.fields, brief.venue, brief.description, brief.end);
    const start = local(`${day}T${brief.time || "20:00"}`, zone);
    const end = brief.end ? local(brief.end, zone) : null;
    if (end && Date.parse(end) <= Date.parse(start)) throw Error("End must follow start");
    return { start, end, dates: schedule(specs, start, end, zone) };
  });
  await c.query(
    "insert into event_versions(org,event,version,creator,description,custom,timezone,starts,ends,state) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
    [
      org,
      event,
      version,
      actor,
      brief.description ?? "",
      brief.custom ?? {},
      zone,
      start,
      end,
      draft ? "draft" : "active",
    ],
  );
  const ids = items.map(() => randomUUID());
  let task = 0;
  for (const [i, t] of items.entries()) {
    const old = t.kind === "task" ? legacy?.[task++] : null;
    const spec = { ...specs[i], legacyOwner: old?.owner };
    await c.query(
      `insert into work_items(org,event,version,source,id,kind,title,position,due,offset_days,due_at,spec,completed_at)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,case when $13 then now() end)`,
      [
        org,
        event,
        version,
        t.id,
        ids[i],
        t.kind,
        t.title,
        i,
        dayOf(dates[i], zone),
        t.offset_days,
        dates[i],
        spec,
        !!old?.done,
      ],
    );
    await c.query(
      "insert into assignments(org,event,item,role,actor,extra_roles,extra_people) values($1,$2,$3,$4,$5,$6,$7)",
      [
        org,
        event,
        ids[i],
        spec.role,
        spec.members?.[0] ?? old?.assignee ?? null,
        spec.extraRoles ?? [],
        spec.members?.slice(1) ?? [],
      ],
    );
  }
  for (const [i, t] of items.entries()) {
    if (t.spec.parent !== null)
      await c.query("update work_items set parent=$4 where org=$1 and event=$2 and id=$3", [
        org,
        event,
        ids[i],
        ids[t.spec.parent],
      ]);
    for (const j of t.spec.needs)
      await c.query("insert into dependencies values($1,$2,$3,$4)", [org, event, ids[i], ids[j]]);
  }
  if (legacy) await syncContainers(c, org, event);
}
export function instantiate(db: Database, req: ActorContext, b: Input) {
  return transaction(db, async (c) => {
    const {
      rows: [e],
    } = await c.query(
      "insert into demo.events(organisation,name,venue,day,cover) values($1,$2,$3,$4,$5) returning id",
      [req.org, b.name, b.venue, b.day, b.cover],
    );
    await attach(c, e.id, req.actor.id, b);
    if (b.coverImage !== undefined)
      await c.query("update event_versions set cover_image=$3 where org=$1 and event=$2", [
        req.org,
        e.id,
        await saveCover(c, req.org, b.coverImage),
      ]);
    return e.id;
  });
}

export async function read(c: PoolClient, org: string, actor: string, id?: string) {
  const args = [org, actor, id ?? null];
  const { rows } = await c.query(
    `select v.event,v.state,v.revision,v.starts as "start",v.ends as "end",v.timezone zone,v.custom,v.description,v.cover_image "coverImage",
 u.name owner,b.name || ' · v' || b.revision blueprint,b.fields from event_versions v join users u on u.id=v.creator
 join blueprint_versions b on b.org=v.org and b.id=v.version where v.org=$1 and ($2::uuid is null or v.event=$2)`,
    [org, id ?? null],
  );
  const result = new Map<string, Life>();
  for (const e of rows)
    result.set(e.event, {
      ...e,
      start: e.start.toISOString(),
      end: e.end?.toISOString() ?? null,
      nodes: [],
      history: [],
      pings: [],
    });
  const work = await c.query(
    `select w.event,w.id,w.spec,w.title,w.due_at,w.override_at,w.completed_at,w.review,w.pending,u.name "completedBy",
 a.actor as direct,coalesce(a.actor=$2 or $2=any(a.extra_people),false) as "directlyAssigned",
 a.role,a.extra_roles "extraRoles",array_remove(array_prepend(a.actor,a.extra_people),null) members,
 cl.name claimant,coalesce(cl.id=$2,false) "claimedByMe",
 (select ar.name from roles ar where ar.org=w.org and ar.id::text=w.spec->>'approver' and not exists(select 1 from role_memberships rm where rm.org=ar.org and rm.role=ar.id)) "missingApprover",
 targets.people is null unstaffed,coalesce(targets.mine,false) mine,
 exists(select 1 from role_memberships where org=w.org and role::text=w.spec->>'approver' and actor=$2) "canApprove",
 coalesce(targets.people,'') people
 from work_items w join assignments a on a.org=w.org and a.event=w.event and a.item=w.id
 left join lateral (
 select string_agg(person.name,', ' order by person.name) people,bool_or(t.actor=$2) mine,bool_or(t.actor=a.claimant) claimed
 from notification_targets t join users person on person.id=t.actor
 where t.org=w.org and t.event=w.event and t.item=w.id
 ) targets on true
 left join users cl on cl.id=a.claimant and targets.claimed
 left join users u on u.id=w.completed_by where w.org=$1 and ($3::uuid is null or w.event=$3) order by w.position`,
    args,
  );
  const owner = await readAssignmentLabels(c, org);
  for (const { event, spec, due_at, override_at, completed_at, ...item } of work.rows) {
    result.get(event)?.nodes.push({
      ...spec,
      ...item,
      ...owner(item),
      due: due_at.toISOString(),
      override: override_at?.toISOString() ?? null,
      completedAt: completed_at?.toISOString() ?? null,
    });
  }
  const pings = await c.query(
    "select a.id,a.event,a.item,a.note,u.name from activity a join users u on u.id=a.actor join notifications n on n.org=a.org and n.actor=a.recipient and n.kind='ping' and n.source=a.id::text where a.org=$1 and a.recipient=$2 and not a.seen and ($3::uuid is null or a.event=$3) order by a.created desc",
    args,
  );
  for (const ping of pings.rows) result.get(ping.event)?.pings.push(ping);
  for (const life of result.values()) Object.assign(life, evaluate(life.nodes));
  return result;
}
export async function workspace(db: Database, req: ActorContext, id?: string) {
  const events = await listEvents(db, req.org, id);
  const map = await transaction(db, (c) => read(c, req.org, req.actor.id, id));
  return events.map((e) => {
    const lifecycle = map.get(e.id);
    if (!lifecycle) return e;
    const active = ["active", "delivered"].includes(lifecycle.state);
    const required = lifecycle.nodes.filter((n) => n.required && n.kind === "task");
    const summary = { required: required.length, completed: required.filter((n) => n.done).length };
    const nodes = lifecycle.nodes.map((n) => {
      const open = active && !n.done && n.mode !== "automatic";
      return {
        ...n,
        inMyWork: open && (n.mine || (n.pending && n.canApprove)),
        canComplete: open && !n.blocked && (n.pending ? n.canApprove : n.mine),
        canStart: open && !n.blocked && n.mine && !n.pending && !n.claimant,
        canRelease: open && n.mine && !n.pending && n.claimedByMe,
      };
    });
    const tasks = lifecycle.nodes
      .filter((n) => n.kind === "task" || n.mode !== "automatic")
      .map((n, i) => ({
        ...n,
        position: i,
        eventId: e.id,
        assignee: n.mine || (n.pending && n.canApprove) ? req.actor.id : null,
      }));
    return {
      ...e,
      lifecycle: { ...lifecycle, summary, nodes },
      days: Temporal.Now.plainDateISO(lifecycle.zone).until(Temporal.PlainDate.from(e.day)).days,
      tasks,
      progress: progress(required),
    };
  });
}
type Command = {
  completionFields?: string[];
  subtasks?: Subtask[];
  event: string;
  action: string;
  source?: string;
  item?: string;
  revision?: number;
  start?: string;
  end?: string | null;
  overrides?: Record<string, string | null>;
  needs?: number[];
  role?: string;
  extraRoles?: string[];
  extraPeople?: string[];
  direct?: string;
  title?: string;
  due?: string;
  parent?: number;
  required?: boolean;
  priority?: string;
  gate?: "delivery" | "closure";
  note?: string;
  link?: string;
  recipient?: string;
  venue?: string;
  description?: string;
  coverImage?: string;
  custom?: Record<string, unknown>;
};
export function activateEvent(db: Database, req: ActorContext, event: string) {
  return command(db, req, { event, action: "activate" });
}
export function command(db: Database, req: ActorContext, cmd: Command) {
  return transaction(db, async (c) => {
    const { event, action, item } = cmd;
    const org = req.org,
      actor = req.actor.id,
      args = [org, event];
    // Team edits take an exclusive organisation lock. Recheck the actor after waiting.
    await c.query("select id from organisations where id=$1 for share", [org]);
    const membership = (
      await c.query("select permission from memberships where org=$1 and actor=$2", [org, actor])
    ).rows[0];
    if (!membership) fail(403, "Organisation access revoked");
    req.permission = membership.permission;
    const {
      rows: [row],
    } = await c.query(
      "select state,revision,version from event_versions where org=$1 and event=$2 for update",
      args,
    );
    if (
      !row ||
      (row.state === "draft" &&
        action !== "activate" &&
        action !== "cancel" &&
        action !== "details" &&
        action !== "reschedule")
    )
      fail(404, "Active event required");
    if (["closed", "cancelled"].includes(row.state)) fail(409, "Event finished");
    if (
      ["add", "assign", "handover", "details", "claim", "release", "subtasks"].includes(action) &&
      cmd.revision === undefined
    )
      fail(400, "Revision required");
    if (cmd.revision !== undefined && cmd.revision !== row.revision)
      fail(409, "Workflow changed. Refresh before retrying.");
    const life = (await read(c, org, actor, event)).get(event);
    if (!life) return fail(404, "Unknown event");
    const nodes = life.nodes;
    const track = (action: string, id?: string) => record(c, req, event, action, id);
    const setDone = async (n: Work) => {
      await c.query(
        "update work_items set completed_at=now(),completed_by=$4,review=false,pending=false,spec=spec-'proposedFields' where org=$1 and event=$2 and id=$3",
        [...args, n.id, actor],
      );
      await track(n.review ? "revalidated" : `${n.kind}.completed.v1`, n.id);
      n.completedAt = new Date().toISOString();
      n.review = false;
      n.done = true;
    };
    if (action === "details") {
      admin(req);
      if (!cmd.title?.trim() || cmd.venue === undefined || !cmd.custom)
        fail(400, "Name, venue and fields required");
      if (cmd.coverImage !== undefined)
        await c.query("update event_versions set cover_image=$3 where org=$1 and event=$2", [
          ...args,
          await saveCover(c, org, cmd.coverImage),
        ]);
      checked(() => {
        checkFields(customFields(life.fields), cmd.custom);
        checkDetails(life.fields, cmd.venue ?? "", cmd.description, life.end);
      });
      await c.query("update demo.events set name=$3,venue=$4 where organisation=$1 and id=$2", [
        ...args,
        cmd.title.trim(),
        cmd.venue.trim(),
      ]);
      await c.query(
        "update event_versions set description=$3,custom=$4 where org=$1 and event=$2",
        [...args, cmd.description ?? "", cmd.custom],
      );
      await track("details.updated");
    } else if (action === "handover") {
      const n = nodes.find((work) => work.id === item);
      if (n?.kind !== "task" || !n.directlyAssigned || (n.claimant && !n.claimedByMe))
        fail(403, "Only the responsible assignee can hand over this task");
      if (n.done || n.pending || n.mode === "automatic") fail(409, "Choose an open task");
      const target = (
        await c.query(
          "select u.name from memberships m join users u on u.id=m.actor where m.org=$1 and m.actor=$2 and m.actor<>$3",
          [org, cmd.direct, actor],
        )
      ).rows[0];
      if (!target || n.members?.includes(cmd.direct ?? ""))
        fail(400, "Choose another current member");
      await c.query(
        "update assignments set actor=case when actor=$5 then $4 else actor end,extra_people=array_replace(extra_people,$5,$4),claimant=null,generation=gen_random_uuid() where org=$1 and event=$2 and item=$3",
        [...args, item, cmd.direct, actor],
      );
      await syncContainers(c, org, event);
      await record(c, req, event, "assignment.changed", item, `Handed over to ${target.name}`);
    } else if (action === "add" || action === "assign") {
      const role = cmd.role ?? null,
        direct = cmd.direct ?? null;
      const extraRoles = cmd.extraRoles ?? [],
        extraPeople = cmd.extraPeople ?? [];
      if (extraPeople.length && (!direct || extraPeople.includes(direct)))
        fail(400, "Check member selection");
      await checkAssignees(c, org, [
        { title: "", offset: 0, role, extraRoles, members: direct ? [direct, ...extraPeople] : [] },
      ]);
      let id = item;
      if (action === "add") {
        if (!cmd.title?.trim() || !cmd.due || nodes.length >= 200)
          fail(400, "Provide a task and deadline. Events support up to 200 items.");
        if (cmd.completionFields?.length) {
          admin(req);
          checked(() => completionFields(life.fields, cmd.completionFields));
        }
        id = randomUUID();
        const spec = {
          title: cmd.title.trim(),
          description: cmd.description ?? "",
          completionFields: cmd.completionFields,
          subtasks: freshSubtasks(cmd.subtasks),
          role,
          kind: "task" as const,
          offset: 0,
          anchor: "fixed" as const,
          fixed: cmd.due,
          required: cmd.required ?? true,
          priority: cmd.priority ?? "Normal",
          gate: life.state === "delivered" ? ("closure" as const) : (cmd.gate ?? "delivery"),
          parent: cmd.parent ?? null,
          needs: cmd.needs ?? [],
        };
        if (spec.parent !== null && (!nodes[spec.parent] || nodes[spec.parent].done))
          fail(409, "Choose an unfinished milestone or checkpoint");
        const n = checked(() => validate([...nodes, spec])[nodes.length]);
        await c.query(
          "insert into work_items(org,event,version,id,kind,title,position,due,offset_days,due_at,spec,parent) values($1,$2,$3,$4,'task',$5,$6,$7,0,$8,$9,$10)",
          [
            ...args,
            row.version,
            id,
            n.title,
            nodes.length,
            dayOf(cmd.due, life.zone),
            cmd.due,
            n,
            n.parent === null ? null : nodes[n.parent].id,
          ],
        );
        for (const j of n.needs)
          await c.query("insert into dependencies values($1,$2,$3,$4)", [...args, id, nodes[j].id]);
        await c.query(
          "insert into assignments(org,event,item,role,actor,extra_roles,extra_people) values($1,$2,$3,$4,$5,$6,$7)",
          [...args, id, role, direct, extraRoles, extraPeople],
        );
      } else {
        admin(req);
        const n = nodes.find((n) => n.id === item);
        if (n?.kind !== "task" || n.done || n.mode === "automatic" || n.pending)
          fail(409, "Choose an open assignment");
        await c.query(
          "update assignments set role=$4,actor=$5,extra_roles=$6,extra_people=$7,claimant=null,generation=case when role is not distinct from $4 and actor is not distinct from $5 and extra_roles=$6 and extra_people=$7 then generation else gen_random_uuid() end where org=$1 and event=$2 and item=$3",
          [...args, item, role, direct, extraRoles, extraPeople],
        );
      }
      await syncContainers(c, org, event);
      const updated = (await read(c, org, actor, event)).get(event);
      if (!updated) fail(404, "Unknown event");
      if (action === "add") nodes.push(updated.nodes[nodes.length]);
      const assigned = updated.nodes.find((n) => n.id === id);
      await record(
        c,
        req,
        event,
        action === "add" ? "task.created" : "assignment.changed",
        id,
        assigned?.owner,
      );
    } else if (["activate", "deliver", "close", "cancel"].includes(action)) {
      admin(req);
      if (
        (action === "activate" && life.state !== "draft") ||
        (action === "deliver" && (life.state !== "active" || !life.delivery)) ||
        (action === "close" && (life.state !== "delivered" || !life.closure))
      )
        fail(409, "Required outcomes are outstanding or the transition is invalid");
      const state =
        action === "activate"
          ? "active"
          : action === "deliver"
            ? "delivered"
            : action === "close"
              ? "closed"
              : "cancelled";
      await c.query("update event_versions set state=$3 where org=$1 and event=$2", [
        ...args,
        state,
      ]);
      await c.query("update demo.events set draft=false where organisation=$1 and id=$2", args);
      await track(`event.${state}`);
    } else if (action === "reschedule") {
      admin(req);
      const overrides = cmd.overrides ?? {};
      if (item && (!Object.hasOwn(overrides, item) || Object.keys(overrides).length !== 1))
        fail(400, "Provide one deadline for the selected item");
      const start = item ? life.start : cmd.start;
      const end = item ? life.end : (cmd.end ?? null);
      if (!start || cmd.revision === undefined) fail(400, "Start and revision required");
      const dates = checked(() => {
        if (!end && life.fields.some((f) => f.key === "end" && f.required))
          throw Error("An event end is required");
        if (!Number.isFinite(Date.parse(start)) || (end && !(Date.parse(end) > Date.parse(start))))
          throw Error("Invalid date range");
        if (Object.keys(overrides).some((id) => !nodes.some((n) => n.id === id && !n.completedAt)))
          throw Error("Unknown or completed item");
        return move(nodes, start, end, life.zone, overrides);
      });
      if (!item) {
        await c.query("update event_versions set starts=$3,ends=$4 where org=$1 and event=$2", [
          ...args,
          start,
          end,
        ]);
        await c.query("update demo.events set day=$3 where organisation=$1 and id=$2", [
          ...args,
          dayOf(start, life.zone),
        ]);
      }
      for (const [i, n] of nodes.entries())
        await c.query(
          "update work_items set due_at=$4,due=$5,override_at=$6 where org=$1 and event=$2 and id=$3",
          [
            ...args,
            n.id,
            dates[i],
            dayOf(dates[i], life.zone),
            Object.hasOwn(overrides, n.id) ? overrides[n.id] : n.override,
          ],
        );
      if (item) await track(overrides[item] ? "deadline.rescheduled" : "deadline.restored", item);
      else await track("event.rescheduled");
    } else {
      const n = nodes.find((n) => n.id === item);
      if (!n) return fail(404, "Unknown item");
      if (action === "subtasks") {
        if (n.kind !== "task" || !cmd.subtasks)
          fail(400, "Choose a task and provide its checklist");
        if (!n.mine) admin(req);
        if (n.done || n.pending) fail(409, "Choose an open task");
        const items = cmd.subtasks.map((s) => ({ ...s, title: s.title.trim() }));
        await c.query(
          "update work_items set spec=jsonb_set(spec,'{subtasks}',$4::jsonb) where org=$1 and event=$2 and id=$3",
          [...args, item, JSON.stringify(items)],
        );
        await track("subtasks.updated", item);
      } else if (action === "claim" || action === "release") {
        if (!n.mine || n.mode === "automatic" || n.done || n.pending)
          fail(403, "Open assignment required");
        if (action === "claim" && n.blocked) fail(409, "Complete prerequisites first");
        if (action === "claim" ? !!n.claimant : !n.claimedByMe)
          fail(409, "Task start status changed. Refresh and try again.");
        await c.query("update assignments set claimant=$4 where org=$1 and event=$2 and item=$3", [
          ...args,
          item,
          action === "claim" ? actor : null,
        ]);
        await track(action === "claim" ? "claimed" : "released", item);
      } else if (action === "comment" || action === "ping") {
        if (action === "ping") {
          await c.query("select id from users where id=$1 for update", [actor]);
          const result = await c.query(
            "select count(*) from activity where org=$1 and actor=$2 and action='pinged' and created>now()-interval '1 minute'",
            [org, actor],
          );
          if (Number(result.rows[0].count) >= 5)
            fail(429, "You can send five pings per minute. Try again shortly.");
        }
        if (!cmd.note?.trim() && !cmd.link && action === "comment")
          fail(400, "Add a comment or evidence link");
        if (cmd.link)
          checked(() => {
            if (!["https:", "http:"].includes(new URL(cmd.link as string).protocol))
              throw Error("Use an HTTP or HTTPS link");
          });
        if (
          action === "ping" &&
          (!cmd.recipient ||
            !(
              await c.query("select 1 from memberships where org=$1 and actor=$2 for share", [
                org,
                cmd.recipient,
              ])
            ).rowCount)
        )
          fail(400, "Choose a current member");
        await record(
          c,
          req,
          event,
          action === "comment" ? "commented" : "pinged",
          item,
          cmd.note?.trim(),
          cmd.link,
          action === "ping" ? cmd.recipient : undefined,
        );
      } else if (["dependencies", "addEdge", "removeEdge", "validateEdge"].includes(action)) {
        admin(req);
        if (action !== "dependencies") {
          const index = nodes.findIndex((node) => node.id === cmd.source);
          if (index < 0) fail(400, "Choose an item from this event");
          if (action === "removeEdge" && !n.needs.includes(index))
            fail(409, "Dependency no longer exists");
          cmd.needs =
            action === "removeEdge" ? n.needs.filter((i) => i !== index) : [...n.needs, index];
        }
        if (!cmd.needs || cmd.revision === undefined || n.completedAt)
          fail(409, "Select an open item");
        n.needs = cmd.needs;
        checked(() => validate(nodes));
        if (action === "validateEdge") return { ok: true };
        await c.query("delete from dependencies where org=$1 and event=$2 and item=$3", [
          ...args,
          item,
        ]);
        for (const j of n.needs)
          await c.query("insert into dependencies values($1,$2,$3,$4)", [
            ...args,
            item,
            nodes[j].id,
          ]);
        await c.query(
          "update work_items set spec=jsonb_set(spec-'proposedFields','{needs}',$4::jsonb),pending=false where org=$1 and event=$2 and id=$3",
          [...args, item, JSON.stringify(n.needs)],
        );
        await track("dependencies.changed", item);
      } else if (action === "reopen") {
        if (!n.mine) admin(req);
        if (!n.completedAt || n.mode === "automatic") fail(409, "Reopen the underlying work");
        await c.query(
          "update work_items set completed_at=null,completed_by=null,review=false,pending=false,spec=spec-'proposedFields' where org=$1 and event=$2 and id=$3",
          [...args, item],
        );
        n.completedAt = null;
        n.done = false;
        await track("reopened", item);
      } else {
        if (action === "approve" || action === "reject") {
          if (!n.pending || !n.canApprove) fail(403, "Approver required");
        } else if (!n.mine || n.mode === "automatic") fail(403, "Assignment required");
        if (n.done) return { ok: true };
        if (n.blocked) fail(409, "Complete prerequisites first");
        if (n.pending && action === "complete") return { ok: true };
        if (n.completionFields?.length && action !== "reject") {
          if (cmd.revision === undefined) fail(400, "Revision required");
          const fields = checked(() => completionFields(life.fields, n.completionFields));
          const submitted = (action === "approve" ? n.proposedFields : cmd.custom) ?? {};
          // Validate only the configured keys. Assignees cannot edit other event details.
          checked(() => checkFields(fields, submitted));
          if (action === "complete" && n.mode === "approval") {
            await c.query(
              "update work_items set spec=jsonb_set(spec,'{proposedFields}',$4::jsonb) where org=$1 and event=$2 and id=$3",
              [...args, item, submitted],
            );
          } else {
            await c.query(
              "update event_versions set custom=custom || $3::jsonb where org=$1 and event=$2",
              [...args, submitted],
            );
            await record(
              c,
              req,
              event,
              "details.updated",
              item,
              fields.map((f) => f.label).join(", "),
            );
          }
        }
        if (action === "reject" || (action === "complete" && n.mode === "approval")) {
          if (action === "reject" && n.proposedFields)
            await c.query(
              "update work_items set spec=spec-'proposedFields' where org=$1 and event=$2 and id=$3",
              [...args, item],
            );
          await c.query("update work_items set pending=$4 where org=$1 and event=$2 and id=$3", [
            ...args,
            item,
            action === "complete",
          ]);
          await track(action === "reject" ? "approval.rejected" : "approval.requested", item);
        } else {
          if (action === "approve") await track("approved", item);
          await setDone(n);
        }
      }
    }
    const edges = execution(nodes);
    for (const i of order(edges)) {
      const n = nodes[i];
      if (edges[i].some((j) => !nodes[j].done)) {
        n.done = false;
        if ((n.completedAt && !n.review) || n.pending) {
          n.review = !!n.completedAt;
          await c.query(
            "update work_items set review=$4,pending=false,spec=spec-'proposedFields' where org=$1 and event=$2 and id=$3",
            [...args, n.id, n.review],
          );
          await track("review.required", n.id);
        }
      } else if (
        (n.mode === "automatic" && !n.done && action !== "cancel" && row.state !== "draft") ||
        (n.mode === "automatic" && action === "activate" && !n.done)
      )
        await setDone(n);
    }
    await c.query("update event_versions set revision=revision+1 where org=$1 and event=$2", args);

    return { ok: true };
  });
}
export function registerLifecycle(app: FastifyInstance, db: Database) {
  const uuid = { type: "string", format: "uuid" };
  const instant = { type: "string", format: "date-time" };
  const body = {
    type: "object",
    required: ["event", "action"],
    additionalProperties: false,
    properties: {
      event: uuid,
      item: uuid,
      revision: { type: "integer" },
      action: {
        type: "string",
        enum: [
          "add",
          "subtasks",
          "assign",
          "handover",
          "claim",
          "release",
          "comment",
          "ping",
          "details",
          "deliver",
          "close",
          "cancel",
          "reschedule",
          "dependencies",
          "complete",
          "approve",
          "reject",
          "reopen",
        ],
      },
      completionFields: fieldKeys,
      subtasks: subtaskList,
      role: uuid,
      extraRoles: { type: "array", items: uuid, uniqueItems: true, maxItems: 100 },
      extraPeople: { type: "array", items: uuid, uniqueItems: true, maxItems: 100 },
      direct: uuid,
      recipient: uuid,
      link: { type: "string", maxLength: 2048, pattern: "^https?://" },
      note: { type: "string", maxLength: 4000 },
      title: { type: "string", maxLength: 140 },
      venue: { type: "string", maxLength: 140 },
      description: { type: "string", maxLength: 4000 },
      coverImage: imageInput,
      custom: { type: "object", additionalProperties: true },
      due: instant,
      parent: { type: "integer", minimum: 0, maximum: 199 },
      required: { type: "boolean" },
      priority: { type: "string", enum: ["High", "Normal", "Low", "Urgent"] },
      gate: { type: "string", enum: ["delivery", "closure"] },
      start: instant,
      end: { ...instant, nullable: true },
      overrides: { type: "object", additionalProperties: { ...instant, nullable: true } },
      needs: {
        type: "array",
        items: { type: "integer", minimum: 0, maximum: 199 },
        uniqueItems: true,
      },
    },
  };
  app.post<{ Body: Command }>("/api/v1/workflow/action", { schema: { body } }, (req) =>
    command(db, req, req.body),
  );
  app.post<{ Body: { event: string; item: string } }>(
    "/api/v1/workflow/complete",
    {
      schema: {
        body: { ...body, required: ["event", "item"], properties: { event: uuid, item: uuid } },
      },
    },
    (req) => command(db, req, { ...req.body, action: "complete" }),
  );
  app.post<{ Body: { id: string } }>(
    "/api/v1/workflow/seen",
    { schema: { body: { type: "object", required: ["id"], properties: { id: uuid } } } },
    async (req) => {
      await db.$client.query(
        `with marked as (update notifications set seen=true where org=$1 and actor=$2 and kind='ping' and source=$3::text)
 update activity set seen=true where org=$1 and recipient=$2 and id=$3::uuid`,
        [req.org, req.actor.id, req.body.id],
      );
      return { ok: true };
    },
  );
  app.get<{ Params: { id: string } }>(
    "/api/v1/workflow/history/:id",
    async (req) =>
      (
        await db.$client.query(
          "select a.id,a.item,a.created,u.name,a.action,w.title,a.note,a.link,p.name recipient from activity a left join users p on p.id=a.recipient join users u on u.id=a.actor left join work_items w on w.org=a.org and w.event=a.event and w.id=a.item where a.org=$1 and a.event=$2 order by a.created desc",
          [req.org, req.params.id],
        )
      ).rows,
  );
}
