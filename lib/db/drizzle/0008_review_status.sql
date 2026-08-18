-- RoomLock Phase 1: human-review gate for generated renders.
-- Additive only. The DEFAULT 'approved' doubles as the backfill: every
-- existing row gets 'approved' so historical renders keep working exactly
-- as before (visible, shareable, Shop-the-Look intact). New AI renders are
-- inserted with an explicit 'pending' by the restyle routes.
ALTER TABLE "home_image_variants" ADD COLUMN "review_status" text DEFAULT 'approved' NOT NULL;
