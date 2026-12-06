CREATE TABLE "report_surveys" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"answer" text NOT NULL,
	"price_pkr" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_surveys_answer" CHECK ("report_surveys"."answer" IN ('yes', 'maybe', 'no')),
	CONSTRAINT "report_surveys_price_positive" CHECK ("report_surveys"."price_pkr" > 0)
);
--> statement-breakpoint
ALTER TABLE "report_surveys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "report_surveys" ADD CONSTRAINT "report_surveys_order_id_report_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."report_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_surveys_created_at_index" ON "report_surveys" USING btree ("created_at");--> statement-breakpoint
CREATE POLICY "report_surveys_system_only" ON "report_surveys" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.scope', true) = 'system') WITH CHECK (current_setting('app.scope', true) = 'system');