---
name: Customer catalog policy
description: Customer browsing and future imports organize existing products without changing catalog identity or restricting rooms.
---

Catalog organization is non-destructive: keep every product, ID, image,
affiliate link, variant and existing metadata when adding browsing categories.
Unknown products must remain accessible through “All products.”

**Why:** On 2026-10-03 the user explicitly requested category-based browsing
ahead of more products and future bulk import, without removing any catalog data.
The user confirmed this catalog structure was working well before requesting
mobile presentation refinements; preserve that separation between presentation
and catalog organization.

**How to apply:** Treat customer category groups as an additive presentation
taxonomy, not replacements for renderer-owned product types. Broad groups such
as sofas/sectionals must not turn an ordinary sofa into a sectional.

Room awareness prioritizes relevant categories and products; it does not make
other-room products unavailable.

**Why:** The user requested relevant products first while still allowing the
customer to browse everything.

**How to apply:** Preserve selected products when search, categories, facets or
room context change. Use recorded metadata for optional facets and dimensions;
do not infer missing traits through a vision call when browsing.

The mobile catalog interaction pattern has been accepted on an actual iPhone.

**Why:** On 2026-10-03 the user confirmed the Filters button, horizontal
category chips and sticky selection counter were working on iPhone.

**How to apply:** Preserve these established interactions during spacing
refinements rather than replacing the browsing controls.

Mobile browsing must remain compact and intentional, with an explicit way to see more products and an early action to continue to Room and style. Customers must not have to traverse the full catalog to continue.

**Why:** On 2026-10-03 the user reported that the installed iPhone flow placed the long product grid before My Finds and the next step, creating excessive scrolling.

**How to apply:** Keep every product accessible through browsing/search and explicit expansion. Category, filter and pagination changes must preserve the customer's global selections and existing selection cap. Continuing to room details is navigation only, not saving, analysis, planning or rendering.

For isolated North + Neighbor previews, mock product management must be
file-driven: adding or removing products should not require component edits.
Review the catalog structure before expanding it into a large inventory.

**Why:** On 2026-10-04 the user requested one central editable mock catalog,
with product attributes, tags, images, retailer/link metadata and why-it-works
copy, while explicitly preserving the recommendation logic and customer flow.

**How to apply:** Keep product records separate from recommendation logic.
Adding metadata must not silently introduce new eligibility filters or change
the ranking policy. This mock-catalog request does not authorize replacing
the live catalog, creating affiliate connections or altering production data.

Product imports must treat URL-specified size, material and configuration as
part of product identity, not accept a default variant's metadata.

**Why:** On 2026-10-04 the user explicitly required variant-specific imports,
retailer-authored dimensions, separate original affiliate and canonical URLs,
and unknown values rather than invented data.
Live Castlery inspection also exposed mixed metadata: a selected SKU/offer
could coexist with default-variant dimensions and cover details. Matching
identity alone therefore does not establish that every field is trustworthy.

**How to apply:** Match the requested variant before accepting its price,
images, dimensions or availability. Use retailer dimensions rather than
photo-based size estimates. Preserve the original affiliate URL verbatim,
including tracking parameters, separately from cleaned product URLs. If
variant identity or a field cannot be reliably verified, flag it for review
and leave it unknown. Present the extracted record for approval before
changing importer behavior when the user requests an inspection first.

For the Dalton King / removable-cover / Beach Linen import, the user approved
the current retailer label “Textured Linen Weave” after being told it differs
from their initially expected “Slub Linen Weave” label.

**Why:** The approval was of the verified current retailer record, not a request
to force an older material name into the imported data.

**How to apply:** Keep the retailer's verified material label rather than
silently mapping it to an unverified alias.

Product management must be available through a UI, not require manually
editing JSON.

**Why:** On 2026-10-04 the user explicitly said, “I do not want to manage
products by manually editing JSON.”

**How to apply:** Treat file-driven mock data as a preview implementation,
not the intended management workflow. Do not confuse the isolated mock
catalog with the database-backed catalog manager or assume they are connected.

The long-term product source is the existing PostgreSQL catalog and its API,
with separate internal-admin and customer-facing library screens.

**Why:** On 2026-10-04 the user explicitly requested database-backed products
instead of real products in catalog.json, while keeping internal management
separate from the customer-facing library.

**How to apply:** Share canonical saved records, not management controls.
Reuse the existing importer and admin authorization rather than creating a
second catalog store or exposing editing tools in the customer library.

Archive is an inventory boundary, not a historical-data removal action.

**Why:** The approved management plan preserves product identities, original
images and historical snapshots while excluding archived products from fresh
customer browsing and selection.

**How to apply:** Filter fresh inventory and selection resolution, not every
catalog read. Historical shopping references, frozen designs and storage-owner
checks must still retain archived products. Permanent deletion remains separate.