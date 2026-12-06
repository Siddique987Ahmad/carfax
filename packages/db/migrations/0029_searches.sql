CREATE TABLE "searches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"query_normalised" text NOT NULL,
	"matched_by" text,
	"car_id" uuid,
	"found" boolean NOT NULL,
	"records_count" integer DEFAULT 0 NOT NULL,
	"ip_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "searches_matched_by" CHECK ("searches"."matched_by" IN ('plate', 'chassis')),
	CONSTRAINT "searches_found_has_records" CHECK ("searches"."found" = ("searches"."records_count" > 0))
);
--> statement-breakpoint
ALTER TABLE "searches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "searches" ADD CONSTRAINT "searches_car_id_cars_id_fk" FOREIGN KEY ("car_id") REFERENCES "public"."cars"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "searches_created_at_index" ON "searches" USING btree ("created_at");--> statement-breakpoint
CREATE POLICY "searches_system_only" ON "searches" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.scope', true) = 'system') WITH CHECK (current_setting('app.scope', true) = 'system');