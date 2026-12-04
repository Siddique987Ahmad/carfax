CREATE TABLE "message_opt_outs" (
	"phone_hash" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_opt_outs_hash_format" CHECK ("message_opt_outs"."phone_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "garages" ADD COLUMN "reminder_send_method" text DEFAULT 'wa_me' NOT NULL;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "outcome" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "reminder_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_reminder_id_reminders_id_fk" FOREIGN KEY ("reminder_id") REFERENCES "public"."reminders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messages_reminder_id_index" ON "messages" USING btree ("reminder_id");--> statement-breakpoint
ALTER TABLE "garages" ADD CONSTRAINT "garages_reminder_send_method" CHECK ("garages"."reminder_send_method" IN ('wa_me', 'cloud_api'));--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_outcome" CHECK ("reminders"."outcome" IN ('returned', 'not_returned'));--> statement-breakpoint
-- Reminders already marked returned by the sync push (api/13) get their outcome.
UPDATE "reminders" SET "outcome" = 'returned' WHERE "returned_job_id" IS NOT NULL;
