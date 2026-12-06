CREATE TYPE "public"."credit_reason" AS ENUM('grant', 'monthly', 'use', 'expire', 'refund');--> statement-breakpoint
CREATE TYPE "public"."dealer_status" AS ENUM('active', 'paused', 'closed');--> statement-breakpoint
CREATE TABLE "dealer_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"business_name" text NOT NULL,
	"plan_name" text NOT NULL,
	"monthly_credits" integer NOT NULL,
	"price_pkr" integer NOT NULL,
	"verified_badge" boolean DEFAULT false NOT NULL,
	"status" "dealer_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dealer_accounts_user_unique" UNIQUE("user_id"),
	CONSTRAINT "dealer_accounts_credits_not_negative" CHECK ("dealer_accounts"."monthly_credits" >= 0),
	CONSTRAINT "dealer_accounts_price_not_negative" CHECK ("dealer_accounts"."price_pkr" >= 0)
);
--> statement-breakpoint
ALTER TABLE "dealer_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "dealer_credit_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dealer_account_id" uuid NOT NULL,
	"change" integer NOT NULL,
	"reason" "credit_reason" NOT NULL,
	"period" varchar(7),
	"order_id" uuid,
	"created_by" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dealer_credit_ledger_change_not_zero" CHECK ("dealer_credit_ledger"."change" <> 0),
	CONSTRAINT "dealer_credit_ledger_period_format" CHECK ("dealer_credit_ledger"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "dealer_credit_ledger_period_needed" CHECK (("dealer_credit_ledger"."reason" IN ('monthly', 'expire')) = ("dealer_credit_ledger"."period" IS NOT NULL)),
	CONSTRAINT "dealer_credit_ledger_sign" CHECK (("dealer_credit_ledger"."reason" IN ('use', 'expire') AND "dealer_credit_ledger"."change" < 0) OR ("dealer_credit_ledger"."reason" IN ('grant', 'monthly', 'refund') AND "dealer_credit_ledger"."change" > 0)),
	CONSTRAINT "dealer_credit_ledger_grant_note" CHECK ("dealer_credit_ledger"."reason" <> 'grant' OR "dealer_credit_ledger"."note" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "dealer_credit_ledger" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dealer_accounts" ADD CONSTRAINT "dealer_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dealer_credit_ledger" ADD CONSTRAINT "dealer_credit_ledger_dealer_account_id_dealer_accounts_id_fk" FOREIGN KEY ("dealer_account_id") REFERENCES "public"."dealer_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dealer_credit_ledger" ADD CONSTRAINT "dealer_credit_ledger_order_id_report_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."report_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dealer_credit_ledger" ADD CONSTRAINT "dealer_credit_ledger_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dealer_accounts_status_index" ON "dealer_accounts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "dealer_credit_ledger_dealer_account_id_created_at_index" ON "dealer_credit_ledger" USING btree ("dealer_account_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "dealer_credit_ledger_one_monthly" ON "dealer_credit_ledger" USING btree ("dealer_account_id","period") WHERE "dealer_credit_ledger"."reason" = 'monthly';--> statement-breakpoint
CREATE UNIQUE INDEX "dealer_credit_ledger_one_expire" ON "dealer_credit_ledger" USING btree ("dealer_account_id","period") WHERE "dealer_credit_ledger"."reason" = 'expire';--> statement-breakpoint
CREATE POLICY "dealer_accounts_system_only" ON "dealer_accounts" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.scope', true) = 'system') WITH CHECK (current_setting('app.scope', true) = 'system');--> statement-breakpoint
CREATE POLICY "dealer_credit_ledger_system_only" ON "dealer_credit_ledger" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.scope', true) = 'system') WITH CHECK (current_setting('app.scope', true) = 'system');