---
name: Product catalog
description: How real-product catalog items feed the restyle pipeline and its known constraints.
---

# Product catalog (Client Mode, Room_Rules Section 7)

- Catalog items live in Postgres (`catalog_items`); managed only from the Atelier web studio; the mobile shop screen reads the same GET /catalog (bare array).
- Matching is automatic: room compatibility is a hard boundary; within that subset, rank style/direction fits first and retain lower-ranked room-compatible candidates as alternatives.
- Catalog matching must fail soft (return []) — the catalog must never break a restyle.
- Item image = uploaded storage key (signed URL) OR external URL; `imageUrl`/`price` are nullable in the API — mobile UI handles null.
- Schema changes ship as drizzle migration files in `lib/db/drizzle` (this repo uses generate + journal, not just push); the 10 legacy items are seeded idempotently by a custom migration keyed on shop_url.

**Known gap:** POST/PUT/DELETE /catalog are unauthenticated because the web studio has no login. Flagged by code review; needs a user decision before production.

**Why:** user chose auto-matching (no manual pick) and web-studio-only management via AskQuestion Aug 2026.

## Catalog-first room plans (user decision, Sep 2026)
Rule: use every safely placeable room-compatible catalog product available; missing or unsafe roles receive explicit generic AI fillers, which are never shoppable. A complete category set is not required.
**Why:** sparse catalogs, including a Play Room with only one valid rug, must still produce a useful transformation without presenting invented products as catalog merchandise.
**How to apply:** filter by room first, keep deterministic geometry checks strict, accept a non-empty validated placement subset, rebuild missing roles as fillers, exclude fillers from Shop the Look, and fail only when the catalog is unavailable or zero compatible products can be safely used.

## Multi-direction items (Aug 2026)
- catalog_items stores design_directions + styles as JSON text arrays; an item can belong to several directions. Styles must map (STYLE_DESIGN_DIRECTIONS) to one of the item's directions; [] = any style within its directions.
- Schema changes go via drizzle push (post-merge script) + Replit publish-time diff — there is NO migration runner; the lib/db/drizzle SQL files are legacy. Data backfills (e.g. old design_direction → array) must be done with one-off SQL before push.

## Product reference photos (Aug 2026)
- Catalog items carry a primary photo + up to 6 extra_image_keys (JSON text array of storage keys) so the AI sees real angles.
- Pipeline decision: preserve the room through sequential GPT Image 2 edits—clear movable furnishings, then add one catalog reference or one missing-category filler per pass. Never batch multiple product photos into one edit.
- API contract: extraImageStorageKeys and extraImageUrls must stay positionally paired — drop failed signatures from both arrays; the web UI zips them by index.
