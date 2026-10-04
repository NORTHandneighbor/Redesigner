# North + Neighbor product library

Real products are loaded from GET `/api/catalog`, backed by PostgreSQL
`catalog_items`. This preview no longer imports `catalog.json`; that file is
retained only as an unused historical mock fixture, not a product-management
workflow or fallback.

## Product management

Open `/image-gen/admin/catalog` and sign in with an authorized team account.
The internal manager lists real saved records and supports search, filters,
read-only details, URL import/review/save, editing, archiving/restoring and
confirmed permanent deletion. No JSON editing is required.

GET `/api/catalog/admin` is protected and includes archived records. Public
GET `/api/catalog` includes active products only. Archiving retains product
identity, metadata and images; original image bytes are not deleted by catalog
mutations.

## Customer preview

Open `/__mockup/preview/north-neighbor-studio/Pieces` to browse the saved product
library. `_shared/useLiveCatalog.ts` loads the API; `_shared/catalog.ts` adapts
records without inventing missing metadata. Unknown fields remain unknown.
Signed image URLs stay in memory and refresh when the preview regains focus.

The initial edit still uses one product per category, with alternatives within
that category. The library below it shows every active saved product, with
customer search/category filtering and product details. Admin mutation controls
are not exposed in this customer surface.

Room-plan illustrations, style interpretation and sample project screens remain
demonstrations. Connecting product records does not run vision, plan a room,
generate an image, validate fit or guarantee live retailer prices/stock.
USD subtotals exclude unknown/non-USD prices. Catalog errors are explicit and
offer retry; there is no mock-product fallback.