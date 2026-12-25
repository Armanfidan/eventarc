import { sql, and, asc, eq, inArray } from "drizzle-orm";
import { today, progress, daysUntil } from "../../workflow/src/calendar";
import type { Database } from "./index";
import { events, tasks } from "./schema";

const examples: [string, string, number, number][] = [
  ["Afterglow", "The Cause, London", 9, 6],
  ["Orbit Sessions", "Village Underground, London", 17, 4],
  ["Into the Green", "Phonox, London", 31, 3],
  ["Daybreak", "Night Tales, London", 39, 4],
  ["Frequency", "EartH, London", 54, 2],
  ["Low Tide", "The Pickle Factory, London", 68, 1],
  ["Open Air", "The Terrace, London", 83, 0],
  ["Equinox", "KOKO, London", -14, 8],
];
const checklist = [
  "Confirm the venue",
  "Sign artist contracts",
  "Set ticket tiers",
  "Approve artwork",
  "Launch tickets",
  "Publish the running order",
  "Confirm guest list",
  "Check production setup",
];
export async function seed(db: Database, reset = false) {
  await db.transaction(async (tx) => {
    await tx.execute("select pg_advisory_xact_lock(90214)");
    if (reset)
      await tx
        .delete(events)
        .where(sql`not exists(select 1 from event_versions where event=${events.id})`);
    if ((await tx.select().from(tasks).limit(1)).length) return;
    const start = today();
    for (const organisation of ["aya", "lone"]) {
      for (const [i, [name, venue, offset, complete]] of examples.entries()) {
        if (
          !(await tx.execute(sql`select 1 from organisations where id=${organisation}`)).rows.length
        )
          continue;
        const lone = organisation === "lone";
        if (lone && i > 1) continue;
        const [event] = await tx
          .insert(events)
          .values({
            name: lone ? ["Signal", "Parallel"][i] : name,
            venue,
            organisation,
            day: start.add({ days: offset + (lone ? 5 : 0) }).toString(),
            cover: (i + (lone ? 3 : 0)) % 6,
            draft: offset === 83,
          })
          .returning();
        await tx.insert(tasks).values(
          checklist.map((title, position) => ({
            eventId: event.id,
            title,
            position,
            assignee: `11111111-1111-4111-8111-11111111111${position % 3}`,
            owner: ["Alex Morgan", "Sam Lee", "Mia Patel"][position % 3],
            done: position < complete,
          })),
        );
      }
    }
  });
}
export async function listEvents(db: Database, org: string) {
  const rows = await db.query.events.findMany({
    where: eq(events.organisation, org),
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
