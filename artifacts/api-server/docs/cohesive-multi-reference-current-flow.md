# Current `/image-gen/restyle` request flow

Branch: `cohesive-multi-reference-redesign`

This document records the current behavior before the cohesive multi-reference
redesign work begins. It is intentionally descriptive: it does not change the
UI or generation pipeline.

## 1. Source upload and generation capability

The redesign starts with `POST /image-gen/upload` in
`src/routes/imageGen.ts`.

1. Multer keeps the uploaded JPEG, PNG, WebP, or GIF in memory.
2. The route enforces the 20 MB upload limit.
3. The source is written to object storage.
4. The response contains:
   - `storageKey`
   - a signed `previewUrl`
   - an ordinary history/rehydration token
   - an expiry-enforced `generateToken`
5. The caller must retain the upload-issued `generateToken` for the later
   redesign request.

`POST /image-gen/rehydrate` can reissue a signed preview URL for a known
storage key and ordinary token. It does not reissue the generation token, so
rehydration alone cannot authorize a new paid redesign.

## 2. `POST /image-gen/restyle`

The route is implemented in `src/routes/imageGen.ts`.

### Validation and idempotency

The request requires:

- `storageKey`
- supported `roomType`
- UUID `requestId`
- the upload-issued `sourceToken`

Optional fields include `styleId`, `roomDimensions`, `moodId`, and
`libraryToken`.

The route first looks up `restyle_jobs.request_key`. If the request already
exists, it returns the existing durable job capability and restarts a queued
job if necessary. This happens before generation-token expiry and rate-limit
checks so a lost client response cannot cause a second paid request.

For a new request, the route:

1. Verifies that the source key is an upload-owned object.
2. Validates the source token for that exact key.
3. Normalizes new style requests to `earthy-modern`; legacy style IDs remain
   accepted as historical input but do not control new prompts or casts.
4. Parses bounded room dimensions when supplied.
5. Parses the independent mood value, defaulting to `warm-collected`.
6. Applies the redesign rate limit after validation and authorization.

## 3. Request-time analysis and program

The route signs the source image for provider access, then calls
`analyzeSourceRoom()` from `src/lib/roomAnalysis.ts`.

Room analysis is fail-soft. If signing or the vision provider fails, the
request continues with nullable analysis. When available, analysis includes:

- room type and shape
- estimated proportions and area
- permanent finishes and features
- natural-light information
- explicit window and door inventories
- focal wall and circulation paths
- existing furnishings and function-critical items
- constraints and capacity

`generateRoomProgram()` in `src/lib/roomProgram.ts` converts the analysis,
room type, normalized style, mood, and dimensions into an immutable request
program. The program includes roles, exclusions, palette/material direction,
capacity, composition guidance, and room-function priorities.

The initial route stores the analysis and program on the durable job. The
worker only regenerates missing analysis or program data for legacy or
incomplete rows; accepted values are reused rather than silently recomputed.

## 4. Catalog matching and immutable candidate snapshot

`matchCatalogItems()` in `src/lib/catalogMatch.ts` loads catalog rows and:

1. Fails with `CatalogUnavailableError` when the catalog query is unavailable.
2. Hard-filters by compatible room type.
3. Ranks exact `styleId` matches first.
4. Uses all remaining room-compatible products as the fallback tier.
5. Uses category presence, image availability, and dimension completeness as
   deterministic ranking signals within each tier.
6. Does not copy legacy `designDirections` metadata into generation
   candidates; it is not a required or preferred matching criterion.
7. Signs catalog image references, with controlled external-image fallback.
8. Scores the available photography and freezes a `heroReferenceImage` decision
   per product. The score prefers designated primary images, isolated/studio
   photography, three-quarter views, neutral backgrounds, complete silhouettes,
   and high-resolution source hints while penalizing lifestyle, detail, close-up,
   and swatch framing.

Role casting then applies a role-aware readiness rank. Major furniture such as
sofas, beds, dressers, desks, dining tables, bookcases, cabinets, sideboards,
and credenzas strongly prefers complete verified width/depth/height. Across all
roles, usable signed product photography ranks ahead of missing references.
Dimensionless small decor remains eligible.

The final render does not receive every catalog angle. It reserves one selected
hero reference per product first. A second, distinct strong angle is eligible
only for unusually ambiguous furniture such as sectionals, modular or chaise
seating, sleepers, bunk/canopy beds, extendable tables, recliners, and corner or
L-shaped pieces, and only when reference budget remains after all heroes.

## Generated-image product traceability

`generated_image_products.catalog_item_ids` remains the verifier-approved,
ordered source for Shop the Look. A separate `render_metadata` JSON snapshot
records every shoppable catalog product actually supplied to the renderer,
including description-led products beyond the seven-image cap.

Each product snapshot stores its catalog ID, required furnishing role, whether
it consumed a final image-reference slot, and—when applicable—the catalog image
index and final prompt image number for its hero and secondary references.
Signed URLs are deliberately not persisted. `productFidelityScore` is reserved
as nullable metadata until a catalog-product identity grader is introduced.

The route maps catalog failures to a `503` and an empty/ineligible catalog to a
`409`. It does not invent shoppable products when the catalog is unavailable.

`buildFurnishingCandidateSnapshot()` in `interiorRestyle.ts` then:

- evaluates role-compatible candidates
- selects initial products
- records rejected candidates and reasons
- records runners-up and immutable catalog metadata
- preserves non-shoppable placeholder roles when a safe catalog product is
  unavailable

`planCatalogSnapshotWithRecovery()` continues to reject unsafe selections and
try frozen alternatives without querying a changed live catalog. Missing roles
remain explicit id-less, non-shoppable placeholders rather than invented
catalog merchandise.

The selected products, candidate snapshot, and diagnostics are persisted on
the job before the paid image work begins.

## 5. Prompt construction and durable job admission

`buildRestylePrompt()` emits a compact production contract in a fixed order:

1. Image 1 as the untouched room authority
2. Permission contract separating strict architecture from high furniture and styling freedom
3. Architecture lock, opening inventory, and function-critical preservation
4. Room goal, dimensions, and estimated-versus-verified fit language
5. North + Neighbor / Earthy Modern style and independent mood
6. Numbered catalog image references with exact product identities
7. Authoritative placement instructions from the accepted layout plan
8. Explicit non-shoppable filler instructions
9. Photography and rendering standard
10. Concise negative constraints

The permission contract is explicit: `architectureLock: strict`,
`existingFurnitureFreedom: high`, and `stylingFreedom: high`. Architecture
includes the camera, perspective, walls, windows, doors, ceiling, permanent
built-ins, and room proportions. Movable furniture may be replaced unless the
user explicitly asked to keep it; styling may be substantially redesigned
within the catalog, layout, and brand constraints.

The builder still parses the named production-template sections from
`Room_Rules.md`, but includes only bounded render-relevant guidance rather than
copying the rulebook into the image request. The cohesive GPT Image 2 render
consumes this production contract directly.

After layout validation, the durable worker freezes one image-role manifest
from the final planned products. Each entry binds the final image number,
catalog product ID and name, furnishing role, hero/secondary role, selected
catalog-image index, and ephemeral signed reference URL. Prompt assembly,
candidate generation, semantic grading, and renderer-provenance recording all
reuse this same manifest. Signed URLs are never persisted.

The route inserts a `restyle_jobs` row with the finalized prompt and durable
capabilities. The job stores:

- request and access tokens
- source storage key
- prompt
- final product list
- immutable candidate snapshot
- attempt log
- style and mood metadata
- room dimensions
- nullable analysis and program
- layout outcome
- output and thumbnail storage keys
- grading status, outcome, and scorecard

The route returns a `202` response containing the job ID and job token. The
worker is started asynchronously.

## 6. Durable worker and planning recovery

`runRestyleJob()` in `src/lib/restyleJobs.ts` claims the queued job and marks
it `running`.

It then:

1. Loads the source from object storage and signs it for provider use.
2. Reuses persisted analysis/program data, filling only legacy gaps.
3. Calls `planCatalogSnapshotWithRecovery()` from `roomLayoutPlan.ts`.
4. Persists the accepted layout outcome, products, snapshot, prompt, and
   attempt log before image generation.

Layout behavior is provenance-aware:

- Complete measurements can produce a `VERIFIED LAYOUT`.
- Missing measurements use analysis geometry and produce an
  `ESTIMATED LAYOUT`.
- Estimated layouts always carry `verifiedFit: false`.
- Provider or validation failure in estimated mode persists a compact
  planning-failure outcome and passes no invalid plan to the renderer.
- Measured-mode fit failures remain fail-closed.

When a valid plan exists, its `placements` array is the authoritative render
contract. It determines the exact product set and insertion order; omitted or
unplaced products do not enter the image chain. Every insertion prompt consumes
the planned role, zone, normalized footprint, surface or wall, orientation,
true dimensions, and required clearances. The image model may reconcile
perspective and lighting, but it may not independently redesign the layout.

The attempt log contains structured catalog and planning recovery information.

## 7. Multi-reference image generation

`callInteriorDesign()` in `src/lib/interiorRestyle.ts` executes the room edit
through `editRoomWithReferences()` in `src/lib/openaiImage.ts`.

The original source determines one supported output canvas. That pinned size is
passed through generation and retries.

Production creates two independent planned renders. Candidate A and Candidate B
each send `input_images` as the same untouched original room first, followed by
the same set of up to seven hero-product references. Candidate B never uses
Candidate A as its source. Each prompt:

1. Clears movable contents while preserving architecture, openings, camera,
   circulation, and function-critical items.
2. Restyles editable finishes and room direction.
3. Maps each numbered product reference to its exact catalog identity and
   validated placement.
4. Describes no-photo and beyond-cap catalog items without attaching more
   references.
5. Adds explicit non-shoppable fillers only for roles without a safe catalog
   product.
6. Keeps the original source as the structural authority.

Both candidates receive complete semantic/design grades before any corrective
edit. Selection is deterministic: an automatically passing candidate outranks a
failing one, followed by total score, architecture/camera score, and
catalog-product-fidelity score. Candidate A wins an exact tie.

Only the selected stronger candidate proceeds to correction. Architecture
correction restarts from the untouched source. A non-architectural quality
correction may edit the selected candidate itself, but never the discarded
candidate.

`openai/gpt-image-2` is called through Replicate. Provider errors are
classified into user-safe messages. The stored master remains lossless PNG;
provider-only derivatives are not used as masters.

## 8. Technical QC and semantic/design grading

After generation, `technicalImageQuality.ts` runs deterministic Sharp-based QC.
It catches corrupt or undecodable output, unusable dimensions and aspect ratio,
extreme blur, low detail/focus, weak contrast, and insufficient technical
quality. `imageQuality.ts` remains a compatibility barrel only.

Semantic/design grading uses the separate contracts in
`designImageQuality.ts`:

1. Prepares bounded JPEG derivatives of both original and generated images for
   the grader.
2. Supplies each selected catalog hero reference with product ID, name, and
   required role.
3. Tries the Replicate Scout vision grader first.
4. Falls back to the managed structured vision provider if Scout is unavailable
   or returns unusable non-JSON/schema-invalid responses.
5. Validates the complete semantic scorecard and requires exactly one
   per-product fidelity finding for every supplied catalog hero.

Each product finding records:

- `detected`
- `identity_confidence`
- `shape_match`
- `material_match`
- `color_match`
- `placement_match`
- an overall 0–100 product-fidelity score
- concise visual evidence

Confidence and component-match scores use a 0–1 range. Products are matched by
their explicit catalog ID; category similarity is never sufficient.

Hard grading rules include architecture/camera drift and invented or changed
openings. The expanded 120-point rubric retains architecture/camera, function,
style legibility, style separation, scale/layout, buildability, photorealism,
and brand quality, and adds a substantial 20-point
`catalog_product_fidelity` category. A passing grade requires:

- no hard failure
- total score at least `102`
- architecture/camera score at least `27`
- catalog-product fidelity at least `15/20` when references are supplied
- every prominent shoppable product detected with identity confidence at least
  `0.75` and overall product fidelity at least `75/100`
- the remaining configured style, buildability, and photorealism minimums

If the first grade fails, the worker performs one targeted retry:

- architecture failure uses a narrowed architecture-lock prompt
- one isolated catalog-product failure may use a single-product repair only
  when architecture, room, style, buildability, and photorealism are already
  strong; the repair receives the selected candidate plus only that product's
  exact reference and must preserve everything else
- broad or multiple-product catalog failures are not eligible for sequential
  repair and fail closed
- other quality failure uses a quality retry that preserves geometry

The retry must pass. A second graded failure throws a provider error instead
of silently serving the result. If grading is unavailable, the image can still
be served as `ungraded`, but it is marked for human review and is not an
automated acceptance pass.

The final scorecard and `graded`/`ungraded` outcome are persisted on the job.
Per-product 0–100 fidelity findings also populate the product traceability
metadata, including the component match scores and evidence, without changing
verifier-approved Shop the Look membership.

## 9. Master, thumbnail, product verification, and review gate

After winner selection and any eligible targeted repair, the worker validates
the unwatermarked generated master deterministically and then applies the
watermark. Before uploading image bytes, it reserves random master and thumbnail
object keys on the job. This checkpoint lets startup recovery finish a job
after a process interruption without repeating paid generation.

It then:

1. Uploads the PNG master.
2. Creates and uploads a WebP thumbnail capped at 640px.
3. Verifies shoppable product presence in the final image using catalog
   reference images and structured vision.
4. Drops products that are missing, low-confidence, unavailable for
   verification, or otherwise unproven.
5. Appends compact product-verification findings to `attemptLog`.
6. Records only verified product IDs through
   `recordGeneratedImageProducts()`, while reusing the frozen image-role
   manifest for exact catalog-image indices and final prompt image numbers.
7. Creates an idempotent `render_reviews` row with `reviewStatus: pending` and
   the final grading status.
8. Marks the durable job `completed` with `Redesign complete`.

Product verification failure does not fail the room render; it fails closed
for Shop the Look by recording no unverified products.

## 10. Crash recovery and failure behavior

`recoverInterruptedRestyleJobs()` scans running jobs during startup.

- If a reserved output object exists, it validates the object, restores the
  review gate, and completes the job without another paid image call.
- If no output checkpoint exists, it marks the job failed with a safe error.
- Queued jobs are relaunched.
- Provider, catalog, validation, storage, and unexpected errors are logged
  with internal detail while the job receives a safe user-facing message.

## 11. Status and client consumption

`POST /image-gen/restyle-status` validates the job ID and job token with
timing-safe comparison.

- `queued` and `running` return progress.
- `completed` returns a freshly signed output URL, output key, style metadata,
  pending review state, status token, and sanitized layout status.
- `failed` returns a safe error message and permitted planning status.
- Queued jobs are relaunched when status is requested.

The Atelier web client stores the job capability, polls status, and consumes
the signed output URL on completion. The mobile client uses the same durable
status contract through the generated API client.

## 12. Review and Shop the Look authorization

Shop access is separate from generation completion. The
`/image-gen/shop-the-look` route authorizes either account ownership or a
short-lived guest shop token, then checks all related review rows.

Shop the Look is available to the authorized creator regardless of review status.
`getShopTheLookItems()` resolves the previously recorded catalog IDs to
current catalog rows, signed product images, shop links, notes, and prices.
Missing product mappings return an error rather than guessing a replacement.

## Relevant tests

- `src/routes/imageGen.test.ts`
  - request validation, idempotency, token authorization, status responses,
    review gate, and Shop the Look authorization
- `src/lib/restyleJobs.test.ts`
  - grading checkpoints, durable fields, recovery, and diagnostics
- `src/lib/interiorRestyle.test.ts`
  - prompt assembly, multi-reference rendering, architecture rules, grading,
    and retry
- `src/lib/roomLayoutPlan.test.ts`
  - measured versus estimated layouts and planning recovery
- `src/lib/imageQuality.test.ts`
  - deterministic output checks
- `src/lib/catalogMatch.test.ts`
  - catalog room and visual eligibility rules
- `src/lib/generatedImageProducts.ts` consumers
  - product recording and Shop the Look resolution