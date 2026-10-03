---
name: Product catalog
description: How real-product catalog items feed the restyle pipeline and its known constraints.
---

# Product catalog (Client Mode, Room_Rules Section 7)

Explicit Customer Finds in customer-selected room drafts are a narrow exception; see [Customer Find boundary](customer-finds-boundary.md). Automatic matching and the permanent affiliate catalog remain catalog-only.

- Catalog items live in Postgres (`catalog_items`); managed only from the Atelier web studio; the mobile shop screen reads the same GET /catalog (bare array).
- Matching is automatic: room and design direction are hard boundaries; within that subset, style is a preference and lower-ranked compatible products remain alternatives.
- Catalog reads fail closed: unavailable catalogs return a service error and zero compatible products stop the redesign rather than allowing invented furniture.
- Item image = uploaded storage key (signed URL) OR external URL; `imageUrl`/`price` are nullable in the API — mobile UI handles null.
- Schema changes ship as drizzle migration files in `lib/db/drizzle` (this repo uses generate + journal, not just push); the 10 legacy items are seeded idempotently by a custom migration keyed on shop_url.

**Why:** user chose automatic catalog casting rather than manual product selection.

## Catalog-first room plans (user decision, Sep 2026)
Rule: use every safely placeable room-compatible catalog product available; missing or unsafe roles receive explicit generic AI fillers, which are never shoppable. A complete category set is not required.
**Why:** sparse catalogs, including a Play Room with only one valid rug, must still produce a useful transformation without presenting invented products as catalog merchandise.
**How to apply:** filter by room first, keep deterministic geometry checks strict, accept a non-empty validated placement subset, rebuild missing roles as fillers, exclude fillers from Shop the Look, and fail only when the catalog is unavailable or zero compatible products can be safely used.

## Multi-direction items (Aug 2026)
- catalog_items stores design_directions + styles as JSON text arrays; an item can belong to several directions. Styles must map (STYLE_DESIGN_DIRECTIONS) to one of the item's directions; [] = any style within its directions.
- Schema changes go via drizzle push (post-merge script) + Replit publish-time diff — there is NO migration runner; the lib/db/drizzle SQL files are legacy. Data backfills (e.g. old design_direction → array) must be done with one-off SQL before push.

## Product reference photos (Aug 2026)
- Catalog items carry a primary photo + up to 6 extra_image_keys (JSON text array of storage keys) so the AI sees real angles.
- Pipeline decision: send the original room first and up to seven numbered hero-product references in one GPT Image 2 render. Missing-category fillers remain explicit and non-shoppable.
- API contract: extraImageStorageKeys and extraImageUrls must stay positionally paired — drop failed signatures from both arrays; the web UI zips them by index.

## Coherence-ranked casting
Cast program roles in priority order. Hero pieces establish the visual vocabulary; later roles score against the already-cast set and the immutable room program before dimensions, style/direction tags, and deterministic ID tie-breaking.

**Why:** Independently choosing the first role-compatible item produces rooms whose products technically fit but do not look intentionally selected together.

**How to apply:** Cache structured visual attributes from one primary-photo vision call. Enrichment failure must not block casting: use deterministic name/notes heuristics, but do not cache that fallback as successful vision metadata. Stop at program capacity and use non-shoppable fillers for unfilled roles.

Persist each role's cast score and losing runners-up inside the immutable candidate snapshot, then log the final post-layout choice against that saved ranking.

**Why:** Recomputing explanations later can produce a different answer after catalog edits, enrichment changes, or layout recovery replaces the original winner.

**How to apply:** Diagnostics must identify the role, final product, total and set-coherence scores, top losing candidates, room/program anchors, and whether layout ran in measured or vision-estimate mode.

## Generated-role matching
Rule: generated multi-word role phrases may fall back to canonical catalog roles only through compatible product categories; never infer role compatibility from loose substrings alone.

**Why:** Real acceptance exposed both sides of the failure: exact-phrase matching rejected every valid office product, while loose substring matching let “light-filtering” curtains satisfy lighting and lampshades satisfy seating.

**How to apply:** Keep exact phrase matches, then use category-gated aliases for seating, storage, tables, rugs, lighting, art, and window treatments. Preserve subtype exclusions such as chandeliers for task lamps and table lamps for floor lamps.

When every generated catalog-opportunity role has zero compatible matches, replace those unusable roles with room-type fallback opportunities before applying the room’s `maxPieces` limit. Exclude fallback roles whose function is explicitly preserved.

**Why:** Appending fallbacks after unmatched generated roles lets misses consume the piece limit, producing an empty catalog cast even when compatible room products exist.

**How to apply:** Re-run deterministic role, style, footprint, and coherence checks on fallback roles; if the resulting real-product set is still empty, stop before Design Director or rendering rather than accepting a catalog-free image.
