CREATE SCHEMA "demo";
--> statement-breakpoint
CREATE TABLE "demo"."events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation" text NOT NULL,
	"name" text NOT NULL,
	"venue" text NOT NULL,
	"day" date NOT NULL,
	"cover" integer NOT NULL,
	"draft" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo"."tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"eventId" uuid NOT NULL,
	"title" text NOT NULL,
	"owner" text NOT NULL,
	"position" integer NOT NULL,
	"done" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "demo"."tasks" ADD CONSTRAINT "tasks_eventId_events_id_fk" FOREIGN KEY ("eventId") REFERENCES "demo"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_event_idx" ON "demo"."tasks" USING btree ("eventId");