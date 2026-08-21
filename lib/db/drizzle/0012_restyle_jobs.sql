CREATE TABLE IF NOT EXISTS "restyle_jobs" (
"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
"access_token" text NOT NULL,
"status" text DEFAULT 'queued' NOT NULL,
"progress" text DEFAULT 'Queued' NOT NULL,
"source_storage_key" text NOT NULL,
"prompt" text NOT NULL,
"products" jsonb DEFAULT '[]'::jsonb NOT NULL,
"style_id" text,
"room_type" text NOT NULL,
"output_storage_key" text,
"grading_status" text,
"error_message" text,
"created_at" timestamp DEFAULT now() NOT NULL,
"updated_at" timestamp DEFAULT now() NOT NULL
);