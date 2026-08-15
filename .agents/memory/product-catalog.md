---
name: Product catalog
description: How real-product catalog items feed the restyle pipeline and its known constraints.
---

# Product catalog (Client Mode, Room_Rules Section 7)

- Catalog items live in Postgres (`catalog_items`); managed only from the Atelier web studio; the mobile shop screen reads the same GET /catalog (bare array).
- Matching is automatic: room type (item roomTypes contains it, or `[]` = any) + design direction derived from the selected style via a style→direction map (classic→moody-cozy, coastal/modern→light-timeless, transitional/warm-minimal/organic→warm-collected; default warm-collected). Max 6 items per prompt, name clipped to 60 chars, notes to 80 to protect the ~512-token FLUX budget.
- Catalog matching must fail soft (return []) — the catalog must never break a restyle.
- Item image = uploaded storage key (signed URL) OR external URL; `imageUrl`/`price` are nullable in the API — mobile UI handles null.
- Schema changes ship as drizzle migration files in `lib/db/drizzle` (this repo uses generate + journal, not just push); the 10 legacy items are seeded idempotently by a custom migration keyed on shop_url.

**Known gap:** POST/PUT/DELETE /catalog are unauthenticated because the web studio has no login. Flagged by code review; needs a user decision before production.

**Why:** user chose auto-matching (no manual pick) and web-studio-only management via AskQuestion Aug 2026.

## Catalog-only redesigns (user decision, Aug 2026)
Rule: generated redesigns may only feature catalog products — the model must never invent furniture/decor.
**Why:** the user sells/curates these products; designs must be shoppable from the catalog.
**How to apply:** matchCatalogItems widens in tiers (direction+room → direction → room-fit → any) so something always matches when the catalog is non-empty; routes fail closed — 409 when the catalog is empty, 503 when the DB read fails, 400 for unknown mobile styles (no generic-prompt fallback).

## Multi-direction items (Aug 2026)
- catalog_items stores design_directions + styles as JSON text arrays; an item can belong to several directions. Styles must map (STYLE_DESIGN_DIRECTIONS) to one of the item's directions; [] = any style within its directions.
- Schema changes go via drizzle push (post-merge script) + Replit publish-time diff — there is NO migration runner; the lib/db/drizzle SQL files are legacy. Data backfills (e.g. old design_direction → array) must be done with one-off SQL before push.

## Product reference photos (Aug 2026)
- Catalog items carry a primary photo + up to 6 extra_image_keys (JSON text array of storage keys) so the AI sees real angles.
- Pipeline decision: when matched products have photos, restyle runs google/nano-banana (multi-image edit: room photo first, then up to 9 product refs, selected round-robin one per product first via selectReferenceImages) instead of flux-kontext-pro (single image). Nano-banana IS available on the user's Replicate account despite no payment method.
- API contract: extraImageStorageKeys and extraImageUrls must stay positionally paired — drop failed signatures from both arrays; the web UI zips them by index.
