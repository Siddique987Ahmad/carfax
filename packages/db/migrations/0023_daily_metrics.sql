CREATE TABLE "daily_metrics" (
	"date" date NOT NULL,
	"city" text NOT NULL,
	"metric" text NOT NULL,
	"value" numeric,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_metrics_date_city_metric_pk" PRIMARY KEY("date","city","metric")
);
--> statement-breakpoint
CREATE INDEX "daily_metrics_metric_date_index" ON "daily_metrics" USING btree ("metric","date");