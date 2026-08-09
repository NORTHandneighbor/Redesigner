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
