ALTER TABLE "restyle_jobs" ADD COLUMN "planner_provider" text;
ALTER TABLE "restyle_jobs" ADD COLUMN "planner_fallback_used" boolean DEFAULT false NOT NULL;