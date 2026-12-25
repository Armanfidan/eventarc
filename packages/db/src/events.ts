import { and, asc, eq, inArray } from "drizzle-orm";
import { today, progress, daysUntil } from "../../workflow/src/calendar";
import type { Database } from "./index";
import { events, tasks } from "./schema";

export async function listEvents(db: Database, org: string, id?: string) {
  const rows = await db.query.events.findMany({
    where: and(eq(events.organisation, org), id ? eq(events.id, id) : undefined),
    orderBy: asc(events.day),
  });
  const allTasks = await db
    .select()
    .from(tasks)
    .where(
      inArray(
        tasks.eventId,
        rows.map((e) => e.id),
      ),
    )
    .orderBy(asc(tasks.position));
  const now = today();
  return rows.map((event) => {
    const items = allTasks.filter((t) => t.eventId === event.id);
    return { ...event, days: daysUntil(event.day, now), progress: progress(items), tasks: items };
  });
}
export type Brief = Pick<
  typeof events.$inferInsert,
  "organisation" | "name" | "venue" | "day" | "cover"
>;
export async function setDone(
  db: Database,
  id: string,
  done: boolean,
  org: string,
  owner?: string,
) {
  const active = db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.draft, false), eq(events.organisation, org)));
  return (
    (
      await db
        .update(tasks)
        .set({ done })
        .where(
          and(
            owner ? eq(tasks.assignee, owner) : undefined,
            eq(tasks.id, id),
            inArray(tasks.eventId, active),
          ),
        )
        .returning()
    ).length === 1
  );
}
