CREATE TABLE "catalog_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"shop_url" text NOT NULL,
	"image_storage_key" text,
	"external_image_url" text,
	"category" text NOT NULL,
	"design_direction" text NOT NULL,
	"room_types" text DEFAULT '[]' NOT NULL,
	"price" real,
	"width_in" real,
	"depth_in" real,
	"height_in" real,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "photo_source_default" text;--> statement-breakpoint
ALTER TABLE "home_images" ADD COLUMN "variant_order" text;