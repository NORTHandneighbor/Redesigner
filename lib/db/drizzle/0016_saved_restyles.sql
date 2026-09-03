ALTER TABLE "restyle_jobs" ADD COLUMN "library_token" text;
--> statement-breakpoint
ALTER TABLE "restyle_jobs" ADD COLUMN "room_dimensions" jsonb;
--> statement-breakpoint
CREATE INDEX "restyle_jobs_library_token_idx" ON "restyle_jobs" USING btree ("library_token");