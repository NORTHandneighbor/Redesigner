ALTER TABLE "catalog_items" ADD COLUMN "retailer" text;
--> statement-breakpoint
ALTER TABLE "catalog_items" ADD COLUMN "brand" text;
--> statement-breakpoint
ALTER TABLE "catalog_items" ADD COLUMN "external_image_urls" text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
ALTER TABLE "catalog_items" ADD COLUMN "diameter_in" real;
--> statement-breakpoint
ALTER TABLE "catalog_items" ADD COLUMN "dimensions_note" text;
--> statement-breakpoint
ALTER TABLE "catalog_items" ADD COLUMN "available_variants" text DEFAULT '[]' NOT NULL;