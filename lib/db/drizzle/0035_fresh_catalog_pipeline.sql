ALTER TABLE "restyle_jobs" DROP CONSTRAINT "restyle_jobs_pipeline_version_check";
--> statement-breakpoint
ALTER TABLE "restyle_jobs" ADD CONSTRAINT "restyle_jobs_pipeline_version_check"
CHECK ("pipeline_version" IN ('v1', 'v2', 'v2-fresh'));