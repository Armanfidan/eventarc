import type { Database } from "../../../packages/db/src";
import { type Step, validate } from "../../../packages/workflow/src/plan";
import { attach, syncContainers } from "./lifecycle";
import { transaction } from "./team";
import { saveTemplate } from "./workflow";

// Upgrade the original eight-task fixture in place. Retain its event ID and source rows.
export function upgrade(db: Database) {
  return transaction(db, async (c) => {
    const existing = await c.query(
      "select org,event from event_versions order by org,event for update",
    );
    for (const { org, event } of existing.rows) await syncContainers(c, org, event);
    const { rows } =
      await c.query(`select e.*,e.day::text as "day", m.actor from demo.events e join memberships m on m.org=e.organisation and m.permission='owner'
 where not exists(select from event_versions where event=e.id) for update of e`);
    const templates = new Map<string, string>();
    for (const e of rows) {
      const org = e.organisation;
      const tasks = (
        await c.query(
          'select t.title,t.owner,t.done,m.actor as assignee from demo.tasks t left join memberships m on m.actor=t.assignee and m.org=$2 where "eventId"=$1 order by position',
          [e.id, org],
        )
      ).rows;
      if (!tasks.length) continue;
      const standard = tasks.length === 8 && tasks[0].title === "Confirm the venue";
      const group = (title: string, parent: number | null, offset: number): Step => ({
        kind: parent === null ? "milestone" : "checkpoint",
        title,
        parent,
        role: null,
        offset,
      });
      const steps: Step[] = standard
        ? [
            group("Event confirmed", null, -45),
            group("Public launch", null, -21),
            group("Ticketing ready", 1, -21),
            group("Show readiness", null, 0),
            { ...group("Reconciliation", null, 7), gate: "closure" },
          ]
        : [group("Production", null, 0)];
      for (const [i, t] of tasks.entries()) {
        const required = standard ? [[], [5], [5], [6], [7, 8], [6], [9], [10, 11]][i] : [];
        steps.push({
          kind: "task",
          title: t.title,
          role: null,
          parent: standard ? [0, 0, 2, 1, 2, 3, 3, 3][i] : 0,
          offset: standard ? [-60, -45, -35, -28, -21, -7, -1, 0][i] : 0,
          needs: required,
          priority: i === 3 || i === 7 ? "High" : "Normal",
          duration: [4320, 7200, 2880, 5760, 1440, 2880, 1440, 480][i] ?? 60,
        });
      }
      if (standard)
        steps.push({
          kind: "task",
          title: "Settle event accounts",
          role: null,
          parent: 4,
          offset: 7,
          gate: "closure",
          duration: 4320,
          needs: [3],
        });
      const nodes = validate(steps);
      const key = org + JSON.stringify(steps);
      let version = templates.get(key);
      if (!version) {
        const {
          rows: [v],
        } = await c.query(
          "with b as (insert into blueprints(org) values($1) returning id) insert into blueprint_versions(org,blueprint,revision,name,status) select $1,id,1,$2,'published' from b returning id",
          [org, standard ? "Live production" : "Production checklist"],
        );
        version = String(v.id);
        templates.set(key, version);
        await saveTemplate(c, org, version, nodes);
      }
      await attach(c, e.id, e.actor, { ...e, version }, tasks, e.draft);
      // Legacy checklists did not record completion timestamps or actors.
      const done = new Set<number>();
      const stored = (
        await c.query("select id,completed_at from work_items where event=$1 order by position", [
          e.id,
        ])
      ).rows;
      for (const [i, n] of nodes.entries())
        if (stored[i].completed_at) {
          if (n.needs.some((j) => !done.has(j)))
            await c.query("update work_items set review=true where event=$1 and id=$2", [
              e.id,
              stored[i].id,
            ]);
          else done.add(i);
        }
      for (const kind of ["checkpoint", "milestone"])
        for (const [i, n] of nodes.entries()) {
          if (n.kind === kind && nodes.every((x, j) => x.parent !== i || done.has(j))) {
            await c.query("update work_items set completed_at=now() where event=$1 and id=$2", [
              e.id,
              stored[i].id,
            ]);
            done.add(i);
          }
        }
    }
  });
}
