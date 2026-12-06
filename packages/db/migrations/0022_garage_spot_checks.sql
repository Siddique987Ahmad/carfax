CREATE TYPE "public"."spot_check_result" AS ENUM('ok', 'issues', 'removed');--> statement-breakpoint
CREATE TABLE "garage_spot_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"garage_id" uuid NOT NULL,
	"visited_at" timestamp with time zone NOT NULL,
	"visited_by" uuid NOT NULL,
	"result" "spot_check_result" NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "garage_spot_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "garage_spot_checks" ADD CONSTRAINT "garage_spot_checks_garage_id_garages_id_fk" FOREIGN KEY ("garage_id") REFERENCES "public"."garages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garage_spot_checks" ADD CONSTRAINT "garage_spot_checks_visited_by_users_id_fk" FOREIGN KEY ("visited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "garage_spot_checks_garage_id_visited_at_index" ON "garage_spot_checks" USING btree ("garage_id","visited_at");--> statement-breakpoint
CREATE POLICY "garage_spot_checks_system_only" ON "garage_spot_checks" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.scope', true) = 'system') WITH CHECK (current_setting('app.scope', true) = 'system');