ALTER TABLE "restyle_jobs"
ADD COLUMN "pipeline_version" text DEFAULT 'v1' NOT NULL;
--> statement-breakpoint
ALTER TABLE "restyle_jobs"
ADD CONSTRAINT "restyle_jobs_pipeline_version_check"
CHECK ("pipeline_version" IN ('v1', 'v2'));