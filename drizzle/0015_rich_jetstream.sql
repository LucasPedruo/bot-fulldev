ALTER TYPE "public"."message_queue_type" ADD VALUE 'contest' BEFORE 'event';--> statement-breakpoint
CREATE TABLE "contest_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"destination_group" text NOT NULL,
	"queue_message_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contest_deliveries_contest_destination_unique" UNIQUE("contest_id","destination_group")
);
--> statement-breakpoint
CREATE TABLE "contests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"external_id" text NOT NULL,
	"source" text NOT NULL,
	"organ" text NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"url" text NOT NULL,
	"fingerprint" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"discovered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contests_fingerprint_unique" UNIQUE("fingerprint"),
	CONSTRAINT "contests_source_external_id_unique" UNIQUE("source","external_id")
);
--> statement-breakpoint
ALTER TABLE "contest_deliveries" ADD CONSTRAINT "contest_deliveries_contest_id_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."contests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contest_deliveries" ADD CONSTRAINT "contest_deliveries_queue_message_id_message_queue_id_fk" FOREIGN KEY ("queue_message_id") REFERENCES "public"."message_queue"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contest_deliveries_destination_idx" ON "contest_deliveries" USING btree ("destination_group");--> statement-breakpoint
CREATE INDEX "contests_source_idx" ON "contests" USING btree ("source");--> statement-breakpoint
CREATE INDEX "contests_discovered_at_idx" ON "contests" USING btree ("discovered_at");