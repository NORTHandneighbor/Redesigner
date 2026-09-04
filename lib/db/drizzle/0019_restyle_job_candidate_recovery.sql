ALTER TABLE "restyle_jobs" ADD COLUMN IF NOT EXISTS "candidate_snapshot" jsonb;
ALTER TABLE "restyle_jobs" ADD COLUMN IF NOT EXISTS "attempt_log" jsonb NOT NULL DEFAULT '[]'::jsonb;