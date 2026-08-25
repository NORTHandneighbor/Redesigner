ALTER TABLE "catalog_items"
  ADD COLUMN IF NOT EXISTS "packaged_width_in" real,
  ADD COLUMN IF NOT EXISTS "packaged_depth_in" real,
  ADD COLUMN IF NOT EXISTS "packaged_height_in" real,
  ADD COLUMN IF NOT EXISTS "required_front_clearance_in" real,
  ADD COLUMN IF NOT EXISTS "required_side_clearance_in" real,
  ADD COLUMN IF NOT EXISTS "required_back_clearance_in" real,
  ADD COLUMN IF NOT EXISTS "measurement_source" text,
  ADD COLUMN IF NOT EXISTS "dimensions_verified_at" timestamp;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "room_measurements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "home_image_id" uuid NOT NULL UNIQUE,
  "room_name" text,
  "room_type" text,
  "length_in" real,
  "width_in" real,
  "ceiling_height_in" real,
  "walls" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "doors" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "windows" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "obstacles" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "delivery_path" jsonb DEFAULT '{"doorwayWidthIn":null,"hallwayWidthIn":null,"stairWidthIn":null}'::jsonb NOT NULL,
  "photo_storage_keys" text DEFAULT '[]' NOT NULL,
  "walkthrough_video_storage_key" text,
  "status" text DEFAULT 'draft' NOT NULL,
  "validation_errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "confirmed_at" timestamp,
  "submitted_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "room_measurements"
  ADD CONSTRAINT "room_measurements_home_image_id_home_images_id_fk"
  FOREIGN KEY ("home_image_id") REFERENCES "public"."home_images"("id")
  ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fit_check_overrides" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "home_image_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "original_status" text NOT NULL,
  "override_status" text NOT NULL,
  "note" text NOT NULL,
  "reviewer_user_id" uuid NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fit_check_overrides"
  ADD CONSTRAINT "fit_check_overrides_home_image_id_home_images_id_fk"
  FOREIGN KEY ("home_image_id") REFERENCES "public"."home_images"("id")
  ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "fit_check_overrides"
  ADD CONSTRAINT "fit_check_overrides_product_id_catalog_items_id_fk"
  FOREIGN KEY ("product_id") REFERENCES "public"."catalog_items"("id")
  ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "fit_check_overrides"
  ADD CONSTRAINT "fit_check_overrides_reviewer_user_id_users_id_fk"
  FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id")
  ON DELETE no action ON UPDATE no action;