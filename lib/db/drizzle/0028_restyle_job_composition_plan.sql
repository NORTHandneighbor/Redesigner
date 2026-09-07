ALTER TABLE "restyle_jobs" ADD COLUMN "composition_plan" jsonb;
ALTER TABLE "restyle_jobs" ADD COLUMN "composition_planner_provider" text;
ALTER TABLE "restyle_jobs" ADD COLUMN "composition_planner_fallback_used" boolean DEFAULT false NOT NULL;