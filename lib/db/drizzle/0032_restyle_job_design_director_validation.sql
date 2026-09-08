ALTER TABLE "restyle_jobs" ADD COLUMN "design_director_original_plan" jsonb;
ALTER TABLE "restyle_jobs" ADD COLUMN "design_director_validation" jsonb;
ALTER TABLE "restyle_jobs" ADD COLUMN "design_director_conflicts" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "restyle_jobs" ADD COLUMN "design_director_correction_used" boolean DEFAULT false NOT NULL;