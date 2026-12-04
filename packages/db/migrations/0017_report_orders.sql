CREATE TYPE "public"."order_status" AS ENUM('pending', 'paid', 'delivered', 'refunded', 'cancelled');--> statement-breakpoint
CREATE TABLE "report_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"car_id" uuid NOT NULL,
	"buyer_id" uuid,
	"buyer_phone" varchar(13),
	"price_pkr" integer DEFAULT 0 NOT NULL,
	"status" "order_status" DEFAULT 'pending' NOT NULL,
	"report_snapshot" jsonb,
	"built_at" timestamp with time zone,
	"pdf_key" text,
	"refunded_at" timestamp with time zone,
	"refund_ref" text,
	"refund_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_orders_price_not_negative" CHECK ("report_orders"."price_pkr" >= 0),
	CONSTRAINT "report_orders_buyer_phone_format" CHECK ("report_orders"."buyer_phone" ~ '^\+923[0-9]{9}$'),
	CONSTRAINT "report_orders_built_together" CHECK (("report_orders"."report_snapshot" IS NULL) = ("report_orders"."built_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "garages" ADD COLUMN "show_name_in_reports" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "report_orders" ADD CONSTRAINT "report_orders_car_id_cars_id_fk" FOREIGN KEY ("car_id") REFERENCES "public"."cars"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_orders" ADD CONSTRAINT "report_orders_buyer_id_users_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_orders_buyer_phone_index" ON "report_orders" USING btree ("buyer_phone");--> statement-breakpoint
CREATE INDEX "report_orders_car_id_index" ON "report_orders" USING btree ("car_id");--> statement-breakpoint
CREATE INDEX "report_orders_status_created_at_index" ON "report_orders" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "report_orders_unbuilt" ON "report_orders" USING btree ("created_at") WHERE "report_orders"."built_at" IS NULL;--> statement-breakpoint
CREATE TRIGGER report_orders_set_updated_at BEFORE UPDATE ON report_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
