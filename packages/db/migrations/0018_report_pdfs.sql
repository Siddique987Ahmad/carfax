ALTER TABLE "messages" DROP CONSTRAINT "messages_kind";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "report_order_id" uuid;--> statement-breakpoint
ALTER TABLE "report_orders" ADD COLUMN "locale" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "report_orders" ADD COLUMN "verify_code" text;--> statement-breakpoint
ALTER TABLE "report_orders" ADD COLUMN "pdf_error" text;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_report_order_id_report_orders_id_fk" FOREIGN KEY ("report_order_id") REFERENCES "public"."report_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_orders_no_pdf" ON "report_orders" USING btree ("built_at") WHERE "report_orders"."built_at" IS NOT NULL AND "report_orders"."pdf_key" IS NULL AND "report_orders"."pdf_error" IS NULL;--> statement-breakpoint
ALTER TABLE "report_orders" ADD CONSTRAINT "report_orders_verify_code_unique" UNIQUE("verify_code");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_kind" CHECK ("messages"."kind" IN ('login_code', 'bill', 'reminder', 'report'));--> statement-breakpoint
ALTER TABLE "report_orders" ADD CONSTRAINT "report_orders_locale" CHECK ("report_orders"."locale" IN ('en', 'ur'));--> statement-breakpoint
ALTER TABLE "report_orders" ADD CONSTRAINT "report_orders_verify_code_format" CHECK ("report_orders"."verify_code" ~ '^[0-9A-Z]{8}$');