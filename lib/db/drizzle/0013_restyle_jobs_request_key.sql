ALTER TABLE "restyle_jobs" ADD COLUMN IF NOT EXISTS "request_key" text DEFAULT gen_random_uuid()::text NOT NULL;
--> statement-breakpoint
ALTER TABLE "restyle_jobs" ALTER COLUMN "request_key" DROP DEFAULT;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "restyle_jobs_request_key_idx" ON "restyle_jobs" USING btree ("request_key");