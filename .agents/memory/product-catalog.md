---
name: Product catalog
description: How real-product catalog items feed the restyle pipeline and its known constraints.
---

# Product catalog (Client Mode, Room_Rules Section 7)

- Catalog items live in Postgres (`catalog_items`); managed only from the Atelier web studio; the mobile shop screen reads the same GET /catalog (bare array).
- Matching is automatic: rank room/style/direction fits first, then widen to the available catalog so the room plan can cover required categories instead of stopping at the first non-empty tier.
- Catalog matching must fail soft (return []) — the catalog must never break a restyle.
- Item image = uploaded storage key (signed URL) OR external URL; `imageUrl`/`price` are nullable in the API — mobile UI handles null.
- Schema changes ship as drizzle migration files in `lib/db/drizzle` (this repo uses generate + journal, not just push); the 10 legacy items are seeded idempotently by a custom migration keyed on shop_url.

**Known gap:** POST/PUT/DELETE /catalog are unauthenticated because the web studio has no login. Flagged by code review; needs a user decision before production.

**Why:** user chose auto-matching (no manual pick) and web-studio-only management via AskQuestion Aug 2026.

## Catalog-first room plans (user decision, Sep 2026)
Rule: each room type has required furnishing categories. Use real catalog items first; only a missing required category may receive an explicit generic AI filler, which is never shoppable.
**Why:** catalog-only sparse renders stopped after 2–3 products and left rooms functionally incomplete, especially playrooms.
**How to apply:** persist the complete plan before generation, insert each planned item sequentially, exclude fillers from Shop the Look, and keep failing closed when the entire catalog is empty or unavailable.

## Multi-direction items (Aug 2026)
- catalog_items stores design_directions + styles as JSON text arrays; an item can belong to several directions. Styles must map (STYLE_DESIGN_DIRECTIONS) to one of the item's directions; [] = any style within its directions.
- Schema changes go via drizzle push (post-merge script) + Replit publish-time diff — there is NO migration runner; the lib/db/drizzle SQL files are legacy. Data backfills (e.g. old design_direction → array) must be done with one-off SQL before push.

## Product reference photos (Aug 2026)
- Catalog items carry a primary photo + up to 6 extra_image_keys (JSON text array of storage keys) so the AI sees real angles.
- Pipeline decision: preserve the room through sequential GPT Image 2 edits—clear movable furnishings, then add one catalog reference or one missing-category filler per pass. Never batch multiple product photos into one edit.
- API contract: extraImageStorageKeys and extraImageUrls must stay positionally paired — drop failed signatures from both arrays; the web UI zips them by index.
