ALTER TABLE "job_photos" ADD COLUMN "processed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "job_photos" ADD COLUMN "thumb_key" text;--> statement-breakpoint
ALTER TABLE "job_photos" ADD COLUMN "display_key" text;--> statement-breakpoint
ALTER TABLE "job_photos" ADD COLUMN "invalid_reason" text;--> statement-breakpoint
ALTER TABLE "job_photos" ADD COLUMN "exif_taken_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "job_photos" ADD COLUMN "exif_lat" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "job_photos" ADD COLUMN "exif_lng" numeric(9, 6);--> statement-breakpoint
CREATE INDEX "job_photos_unprocessed" ON "job_photos" USING btree ("uploaded_at") WHERE "job_photos"."uploaded_at" IS NOT NULL AND "job_photos"."processed_at" IS NULL;--> statement-breakpoint
ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_processed_after_upload" CHECK ("job_photos"."processed_at" IS NULL OR "job_photos"."uploaded_at" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_processed_result" CHECK (("job_photos"."processed_at" IS NULL AND "job_photos"."thumb_key" IS NULL AND "job_photos"."display_key" IS NULL AND "job_photos"."invalid_reason" IS NULL)
        OR ("job_photos"."processed_at" IS NOT NULL AND "job_photos"."invalid_reason" IS NULL AND "job_photos"."thumb_key" IS NOT NULL AND "job_photos"."display_key" IS NOT NULL)
        OR ("job_photos"."processed_at" IS NOT NULL AND "job_photos"."invalid_reason" IS NOT NULL AND "job_photos"."thumb_key" IS NULL AND "job_photos"."display_key" IS NULL));--> statement-breakpoint
ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_invalid_reason_format" CHECK ("job_photos"."invalid_reason" ~ '^[a-z][a-z_]{1,39}$');--> statement-breakpoint
ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_exif_lat_range" CHECK ("job_photos"."exif_lat" BETWEEN -90 AND 90);--> statement-breakpoint
ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_exif_lng_range" CHECK ("job_photos"."exif_lng" BETWEEN -180 AND 180);