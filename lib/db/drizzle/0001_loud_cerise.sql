CREATE TABLE "home_image_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"kind" text DEFAULT 'restyle' NOT NULL,
	"label" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pending_email" text;--> statement-breakpoint
ALTER TABLE "home_image_variants" ADD CONSTRAINT "home_image_variants_parent_id_home_images_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."home_images"("id") ON DELETE cascade ON UPDATE no action;