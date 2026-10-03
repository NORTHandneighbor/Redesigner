# Catalog browsing and import contract

This provider-free package is the shared source of truth for the customer
category tree, stable category/subcategory slugs, legacy aliases, room ordering,
and metadata filters. `CATALOG_TAXONOMY_VERSION` identifies the taxonomy version.
It is used by customer browsing, catalog responses and single/bulk URL-import
previews. No database migration or catalog backfill is necessary.

## Import mapping

Keep the existing renderer `category` and `productSubcategory` unchanged.
Call `classifyProduct` to derive the read-only `browseCategory` and
`browseSubcategory` for a normalized import row. Do not put a broad browse group
such as `sofas-sectionals` into a renderer subtype: that does not establish that
a particular sofa is a sectional.

Future batch/CSV importers can reuse this same resolver and category registry
before human review. Preserve the imported ID (for updates), shop/affiliate URL,
image storage identities, external images, all variants, dimensions and other
metadata. Classification is additive presentation metadata, not permission to
replace an existing row. Unknown legacy categories remain visible under an
appropriate “Other” group; no product is discarded.

## Facets and units

- Brand uses recorded `brand`, not an invented brand from a retailer.
- Style uses `styleTags` and existing `styles`.
- Color/material use recorded `color` / `material` when supplied by an importer,
  or `visualAttributes.dominantColor` / `primaryMaterial`.
- Size filters compare recorded inch dimensions; a diameter supplies width/depth
  for round products. Missing dimensions never count as zero.
- Price compares the existing numeric catalog price. A future multi-currency
  importer must normalize currencies or provide currency-scoped filtering before
  mixing amounts.
- Unknown facets are kept in unfiltered browsing, but do not match an active
  facet/range. No trait or measurement is guessed from an image.

Room ordering changes relevance, never availability. Explicit `roomTypes` and
room-appropriate subcategories rank first, with every other product still
accessible through “All products.” Filters return original product objects and
never mutate metadata, selection IDs, or affiliate links.