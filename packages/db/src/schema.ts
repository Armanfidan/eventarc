import { pgSchema, uuid, text, date, boolean, integer, index } from "drizzle-orm/pg-core";

// Keep the unauthenticated local sandbox physically separate from tenant data.
export const demo = pgSchema("demo");
export const events = demo.table("events", {
  id: uuid().primaryKey().defaultRandom(),
  organisation: text().notNull(),
  name: text().notNull(),
  venue: text().notNull(),
  day: date().notNull(),
  cover: integer().notNull(),
  draft: boolean().notNull().default(true),
});
export const tasks = demo.table(
  "tasks",
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid()
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    title: text().notNull(),
    owner: text().notNull(),
    assignee: text(),
    position: integer().notNull(),
    done: boolean().notNull().default(false),
  },
  (t) => [index("task_event_idx").on(t.eventId)],
);
