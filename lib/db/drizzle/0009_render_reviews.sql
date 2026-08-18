CREATE TABLE IF NOT EXISTS "render_reviews" (
	"storage_key" text PRIMARY KEY NOT NULL,
	"review_status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
