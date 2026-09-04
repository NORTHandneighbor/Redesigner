DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'catalog_items'
      AND column_name = 'design_direction'
  ) AND NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'catalog_items'
      AND column_name = 'design_directions'
  ) THEN
    ALTER TABLE "catalog_items"
      RENAME COLUMN "design_direction" TO "design_directions";
  ELSIF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'catalog_items'
      AND column_name = 'design_direction'
  ) AND EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'catalog_items'
      AND column_name = 'design_directions'
  ) THEN
    RAISE EXCEPTION
      'catalog_items has both design_direction and design_directions; refusing to guess or discard data';
  ELSIF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'catalog_items'
      AND column_name = 'design_directions'
  ) THEN
    RAISE EXCEPTION
      'catalog_items has neither design_direction nor design_directions; expected an existing column to preserve';
  END IF;
END
$$;