ALTER TABLE "catalog_items"
  ADD COLUMN "product_subcategory" text DEFAULT 'uncategorized' NOT NULL;

ALTER TABLE "catalog_items"
  ADD COLUMN "style_tags" text DEFAULT '[]' NOT NULL;

ALTER TABLE "catalog_items"
  ADD COLUMN "reference_image_preference" text DEFAULT 'auto' NOT NULL;

UPDATE "catalog_items"
SET "product_subcategory" = COALESCE(
  NULLIF(
    trim(BOTH '-' FROM regexp_replace(lower(trim("category")), '[^a-z0-9]+', '-', 'g')),
    ''
  ),
  'uncategorized'
);