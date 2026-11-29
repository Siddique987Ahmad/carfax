CREATE TYPE "public"."message_status" AS ENUM('queued', 'sent', 'delivered', 'read', 'failed');--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"status" "message_status" DEFAULT 'queued' NOT NULL,
	"channel" text,
	"provider" text,
	"provider_message_id" text,
	"error_code" text,
	"garage_id" uuid,
	"job_id" uuid,
	"customer_id" uuid,
	"user_id" uuid,
	"requested_by" uuid,
	"bill_send_id" uuid,
	"fallback_for_id" uuid,
	"locale" text DEFAULT 'en' NOT NULL,
	"cost_estimate_pkr" numeric(10, 2) DEFAULT 0 NOT NULL,
	"status_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_provider_message_id_unique" UNIQUE("provider_message_id"),
	CONSTRAINT "messages_kind" CHECK ("messages"."kind" IN ('login_code', 'bill', 'reminder')),
	CONSTRAINT "messages_channel" CHECK ("messages"."channel" IN ('whatsapp', 'sms')),
	CONSTRAINT "messages_locale" CHECK ("messages"."locale" IN ('en', 'ur')),
	CONSTRAINT "messages_sent_has_provider" CHECK ("messages"."status" IN ('queued', 'failed') OR ("messages"."channel" IS NOT NULL AND "messages"."provider" IS NOT NULL)),
	CONSTRAINT "messages_error_code_format" CHECK ("messages"."error_code" ~ '^[a-z][a-z0-9_]{1,59}$'),
	CONSTRAINT "messages_cost_not_negative" CHECK ("messages"."cost_estimate_pkr" >= 0)
);
--> statement-breakpoint
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "garages" ADD COLUMN "bill_send_method" text DEFAULT 'wa_me' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_garage_id_garages_id_fk" FOREIGN KEY ("garage_id") REFERENCES "public"."garages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_bill_send_id_bill_sends_id_fk" FOREIGN KEY ("bill_send_id") REFERENCES "public"."bill_sends"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_fallback_for_id_messages_id_fk" FOREIGN KEY ("fallback_for_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_job_same_garage_fk" FOREIGN KEY ("job_id","garage_id") REFERENCES "public"."jobs"("id","garage_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_customer_same_garage_fk" FOREIGN KEY ("customer_id","garage_id") REFERENCES "public"."customers"("id","garage_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messages_garage_id_created_at_index" ON "messages" USING btree ("garage_id","created_at");--> statement-breakpoint
CREATE INDEX "messages_kind_created_at_index" ON "messages" USING btree ("kind","created_at");--> statement-breakpoint
CREATE INDEX "messages_job_id_index" ON "messages" USING btree ("job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_one_fallback" ON "messages" USING btree ("fallback_for_id");--> statement-breakpoint
CREATE INDEX "messages_queued" ON "messages" USING btree ("created_at") WHERE "messages"."status" = 'queued';--> statement-breakpoint
ALTER TABLE "garages" ADD CONSTRAINT "garages_bill_send_method" CHECK ("garages"."bill_send_method" IN ('wa_me', 'cloud_api'));--> statement-breakpoint
CREATE POLICY "messages_garage_isolation" ON "messages" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.scope', true) = 'system' OR "messages"."garage_id" = nullif(current_setting('app.garage_id', true), '')::uuid) WITH CHECK (current_setting('app.scope', true) = 'system' OR "messages"."garage_id" = nullif(current_setting('app.garage_id', true), '')::uuid);--> statement-breakpoint
CREATE TRIGGER messages_set_updated_at BEFORE UPDATE ON messages
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
