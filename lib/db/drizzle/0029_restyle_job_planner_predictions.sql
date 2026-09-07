ALTER TABLE "restyle_jobs" ADD COLUMN "mood_id" text;
ALTER TABLE "restyle_jobs" ADD COLUMN "planner_predictions" jsonb DEFAULT '[]'::jsonb NOT NULL;