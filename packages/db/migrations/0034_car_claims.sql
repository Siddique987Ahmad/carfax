CREATE TYPE "public"."claim_method" AS ENUM('phone', 'chassis');--> statement-breakpoint
CREATE TABLE "car_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"car_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"method" "claim_method" NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "car_claims_car_user_unique" UNIQUE("car_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "car_claims" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "car_claims" ADD CONSTRAINT "car_claims_car_id_cars_id_fk" FOREIGN KEY ("car_id") REFERENCES "public"."cars"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_claims" ADD CONSTRAINT "car_claims_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "car_claims_user_id_index" ON "car_claims" USING btree ("user_id");--> statement-breakpoint
CREATE POLICY "car_claims_system_only" ON "car_claims" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.scope', true) = 'system') WITH CHECK (current_setting('app.scope', true) = 'system');