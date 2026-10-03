CREATE TABLE "customer_projects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token_hash" text NOT NULL,
  "owner_user_id" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_finds" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "origin_project_id" uuid NOT NULL REFERENCES "customer_projects"("id"),
  "owner_user_id" uuid REFERENCES "users"("id"),
  "data" jsonb NOT NULL,
  "image_storage_key" text,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_project_finds" (
  "project_id" uuid NOT NULL REFERENCES "customer_projects"("id"),
  "find_id" uuid NOT NULL REFERENCES "customer_finds"("id"),
  CONSTRAINT "customer_project_finds_project_id_find_id_pk" PRIMARY KEY ("project_id", "find_id")
);