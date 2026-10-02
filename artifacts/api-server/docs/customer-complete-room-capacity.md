# Complete-room customer selections: implementation and original assessment

## Implemented customer flow — 2026-10-02

- `customerFlow: true` saves 1–12 distinct catalog selections. Direction and
  per-product placement preferences are optional, retained without clipping.
- The existing `roomLayoutPlan` module has a provider-free qualitative mode.
  It reuses wall/mounting/anchoring classification, proposes relationships
  for every product and exposes configuration/architecture concerns. Unlike
  its older measured/recovery path, it never invents room dimensions, reduces
  selections or replaces products. This is **not photo-grounded planning**.
- Customers review the unchanged room photo, each proposed placement,
  applicable catalog-configuration guidance, missing-measurement warnings
  and conflicts. Rug variant size and physical fit remain explicitly unverified.
- Saving and preparing are separate. A protected `/drafts/:id/prepare` request
  freezes the complete accepted proposal only when blocking conflicts are absent
  and all required product photos fit the existing seven-reference budget.
  Required secondary views consume slots too and are retained in the payload.
  Over-capacity or missing-photo selections stay saved with every item intact.
- Serializer and adapter reject excess references before dispatch; neither
  silently truncates this request. Prompt overflow also fails explicitly rather
  than trimming a product, preference or configuration instruction.
- Historical draft state/evidence and the normal 325-word compiler are unchanged.
  The customer screen omits prompt counts and diagnostic payload downloads.
  Execution remains a separate explicit, single-attempt action without grading,
  automatic retries or job recovery.

### Provider documentation and capacity distinction

Read-only documentation checked on 2026-10-02:
[Replicate GPT Image 2 schema](https://replicate.com/openai/gpt-image-2/api/schema)
lists `input_images` as an array without a published numeric maximum.
Its `number_of_images` range (1–10) concerns **outputs**, not input references.
[API reference](https://replicate.com/openai/gpt-image-2/api) recommends hosted
URLs for larger image inputs; this is not evidence of a higher input count.
The existing application budget remains seven product photos plus the room.
It is a configured/mock-transport-tested budget, **not** a verified provider
hard maximum or demonstrated visual-fidelity threshold.

### Offline verification and remaining live evidence

131 targeted backend tests and eight mocked desktop/mobile browser cases passed.
Coverage includes 4/7/8/12 selections, blank notes, reload persistence, missing
photos, architecture conflicts, required secondary views, protected preparation,
full payload preservation and mocked render/download with a single execution.
Typechecks and the frontend build passed. External transport was prohibited
in customer backend tests; browser API/planning/render responses were mocked.
No live planning, rendering, grading or background recovery was run.

Photo-grounded arrangement quality, real physical fit, provider payload-byte
limits and exact catalog/architecture fidelity for larger compositions still
need separately authorized live validation. Do not promise them from these tests.

## Original offline assessment (before implementation)

## Recorded requirement

Customers must be able to select more than three products to furnish a complete
room. Placement preferences are optional. Provide automatic layout suggestions.
Retain every selected item, exact catalog configuration and room/camera locks.
Do not promise capacity or fidelity beyond measured evidence.

This is an assessment and proposed implementation, not an increased selection
cap or authorization for rendering, grading, retries or background work.

## Current preparation fix

New explicit drafts use a frozen, draft-only full-user-intent brief. It retains
complete Direction and placement notes under the existing 450-word draft
allowance; normal compilation retains its 325-word contract.
Placement notes allow 500 characters with explicit validation instead of
browser clipping. Form changes clear obsolete errors; late responses from an
earlier form snapshot cannot replace the current preparation state.

The representative offline regression uses a 206-character Direction and
279-character couch note, producing 327 compiled words. It keeps the Radley
assembly, Everett against the back wall opposite the couch, and room/camera
preservation. This is not the exact unavailable screenshot text.
87 targeted tests, a mocked browser check, typechecks and frontend build passed.
An incidental broader test run surfaced a separate living-room replay
conflict-count failure; that flow was not changed.
Archived evidence hashes remain unchanged.

## Limits actually established by local evidence

| Layer | Current limit / behavior | What it proves |
| --- | --- | --- |
| Draft UI, request schema, preflight | 1–3 selected products; placement required | Current supported draft input contract only |
| Image adapter | 7 product-reference images plus Image 1 room | Configured application request budget, not a verified provider hard maximum |
| Adapter over-limit handling | `productSources.slice(0, 7)` | Excess references are discarded; this must not serve a widened customer flow |
| General reference selection | Primary references first, spare slots for secondary angles | Slots count images, not necessarily distinct products |
| Plan parser | At most 12 catalog selections | Accepted plan shape only; not end-to-end renderer capacity |
| Prompt compilation | Normal 325 words; new explicit draft 450 words | Text checks; longer selections may exhaust the budget |
| Request serialization | Serializes supplied image list without its own reference-count check | Serialization alone is not authorization to send a larger request |

Source locations:
- `src/lib/openaiImage.ts`: model, reference cap, serializer and adapter slicing.
- `src/lib/openaiImage.test.ts`: nine supplied references become seven plus
  the original room in mocked transport.
- `src/lib/interiorRestyle.ts`: primary/secondary reference slot selection.
- `src/lib/designDirectorPlanV2.ts`: twelve-selection validation.
- `src/lib/designDirectorRendererV2.ts`: normal and explicit-draft word budgets.
- `src/lib/draftOnlyRender.ts`, draft request schema and `DraftStudio.tsx`:
  three-product draft contract.

The isolated adapter test passed with provider transport mocked. No new
provider schema was fetched and no image was generated. Local evidence does
not establish the provider's current hard reference maximum, request-byte
ceiling, or image/pixel limits.

Seven references are transport-tested, not a demonstrated seven-product
visual-fidelity threshold. Even the archived three-product draft has unresolved
sectional configuration fidelity. Larger capacity must not be described as
visually validated merely because requests serialize or a schema accepts them.

## Proposed implementation

### 1. Complete selection and optional preferences

Keep a canonical selection inventory: product ID/version, quantity, instance
identity, immutable configuration, reference identity and optional placement
preference. Repeated instances can share a catalog reference, but retain
separate quantities and layout positions.

Allow customers to assemble a room selection beyond three independently of the
current render budget. Show clearly when that selection cannot yet be rendered.
Do not treat selecting a product as a promise of supported rendering capacity.
Do not silently cap, filter, substitute or delete selected items.

Separate optional requested preferences from resolved plan placements.
Re-use the layout/composition planning infrastructure for suggestions, retaining
dimensions, focal-wall orientation, circulation, surface compatibility and
catalog configuration constraints. A suggestion must account for every
selected instance. Expose conflicts and missing dimensions; estimated layouts
are not physically verified fit.

Show suggested placements and allow adjustments before freezing the execution
plan. Preserve requested Everett opposite-wall placement and rotate Radley as
one rigid assembly; do not let automatic planning override these preferences
silently.

### 2. Explicit reference accounting and fail-closed execution

Before widening any render cap:
- Remove silent adapter slicing for the new customer path; reject unsupported
  requests before dispatch, without changing frozen historical requests.
- Maintain a complete selected-instance -> planned-instance -> reference-slot
  ledger. Verify no selection was lost between UI, planning, prompt, payload and
  shopping output.
- Reserve Image 1 exclusively for original-room/camera authority. Reserve one
  primary reference per distinct product before secondary views; configuration
  needs may require extra images and reduce distinct-product capacity.
- Check reference count, byte/pixel limits and instruction coverage at the final
  outbound boundary, not only during UI selection.
- Never reduce a customer-selected product to text-only instructions as an
  undisclosed fallback. If every selected item cannot be supported, keep the
  selection and block rendering with a specific explanation.
- Do not truncate notes to fit a prompt. Use structured resolved instructions
  with traceable user preferences, retain exact configuration locks, and expose
  unresolved text-budget conflicts.

### 3. Validate the next capacity tier, then release only that tier

Start with offline 4–7-product preparation fixtures, not a blanket public
"seven-product fidelity" promise. Include mixed room roles, long notes, missing
preferences, duplicate quantities, secondary-angle requirements, Radley
topology, Everett opposite-wall intent and an eight-distinct-product case that
fails visibly without dropping anything.

Offline tests must prove full inventory coverage, exact reference identity/order,
layout coverage, budget rejection, immutable preparation, room/camera locks and
zero provider dispatch. Refresh authoritative provider limits only when network
verification is permitted; local constants are not provider documentation.

After separate authorization, controlled rendered examples should measure
per-product presence, quantity, catalog/configuration fidelity, occlusion,
geometry/camera preservation and cumulative error across room types and
selection sizes. Publish only the capacity supported by that evidence.
Those rendered experiments are not part of this offline assessment.

### 4. More than the validated single-pass reference budget

Do not promise a strategy yet. Candidate experiments include numbered composite
reference sheets or a provider with an independently verified larger reference
budget. Sheets reduce per-product resolution and may merge identities;
regional/sequential edits risk accumulated room and product drift. Neither is
an established fidelity-preserving solution here.

Until a strategy passes evidence-based checks, preserve the larger selection
and expose the rendering limitation. Do not silently choose seven "hero" items
and omit the remainder. No additional renders are authorized now.