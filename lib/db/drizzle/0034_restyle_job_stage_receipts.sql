ALTER TABLE "restyle_jobs"
  ADD COLUMN "stage_receipts" jsonb DEFAULT '{}'::jsonb NOT NULL,
  ADD COLUMN "terminal_failure_stage" text,
  ADD COLUMN "terminal_failure_code" text;