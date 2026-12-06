ALTER TABLE "report_orders" ADD COLUMN "share_token_hash" text;--> statement-breakpoint
ALTER TABLE "report_orders" ADD COLUMN "share_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "report_orders" ADD CONSTRAINT "report_orders_share_token_hash_unique" UNIQUE("share_token_hash");--> statement-breakpoint
ALTER TABLE "report_orders" ADD CONSTRAINT "report_orders_share_together" CHECK (("report_orders"."share_token_hash" IS NULL) = ("report_orders"."share_expires_at" IS NULL));