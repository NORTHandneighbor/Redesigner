---
name: Design Director V2 boundary
description: Product constraints for proving the simplified V2 redesign pipeline alongside the frozen V1 baseline.
---

Design Director V2 is a separate durable orchestration path. V1 remains the default customer pipeline and baseline. Enabling V2 exposes only its internal acceptance path; it does not redirect customer requests. Durable claims and restart recovery must always filter by pipeline version.

**Why:** V2 is intended to prove a simpler architecture without risking production behavior or accidentally inheriting V1's multi-stage creative-planning complexity.

**How to apply:** Reuse deterministic transport, storage, catalog truth, fit, architecture, fidelity, and post-render QC utilities where appropriate. Do not port RoomProgram role generation, evidence graphs, composition richness/assignment bookkeeping, creative schema repair loops, or other V1 creative planners unless a later V2 specification explicitly requires them.

The V2 creative output is a compact `DesignDirectorPlan`: broad intent, function, transformation level, eligible catalog selections, preserve/redesign lists, natural-language design moves, and material/lighting/styling direction. Product IDs must come from the supplied eligible set. The plan never carries coordinates, dimensions, evidence IDs, fake products, search terms, or V1 composition bookkeeping.

V2 may complete the visible room with generated supporting furnishings and decor, chosen through Design Director judgment rather than category quotas, furnishing counts, or layer checklists. These additions must stay in explicit supporting-design metadata and never carry catalog identities, create product records, become renderer references, enter Shop the Look, or receive catalog-fidelity grading. Rejecting one catalog product never bans its broader category.

**Why:** The catalog is the shoppable vocabulary, not the full design vocabulary. Keeping supporting additions separate lets V2 resolve inactive room areas without weakening product provenance.

**How to apply:** Include supporting additions in whole-room composition assessment and natural renderer prose. Apply objective architecture, opening, circulation, fit, installation, infrastructure, and required-function checks where facts allow; do not impose subjective taste scoring or catalog checks on them.

Supporting design must prioritize visible interior-design completeness over operational organization. Layering, softness, organic form, scale variation, and intentional open areas are matters of judgment, not category requirements. Authorized finishes remain editable when design benefits justify it.

**Why:** A plan dominated by printer storage, waste storage, and cable hardware can be functional yet still look under-designed. The user explicitly wants editorial warmth and visual completeness without another planning stage or furnishing quotas.

**How to apply:** Keep implementation mechanics in the validated plan, but express them as concealed cables and discreet organization in renderer prose. Compile visible supporting items into fluent composition, not an installation inventory; never hard-code the illustrative chair/table example into every room.

V2 makes one provider-abstracted multimodal creative call with the source room, structured facts, house guidance, request context, and eligible catalog references together. It checkpoints the validated compact plan and stops before rendering.

The director must account for every eligible catalog product exactly once, separate functional requirements from exact-object retention, and self-assess whole-room completeness. Major exclusions need room-specific reasons, not a generic negative list.

Before rendering, V2 code validates objective truth only: exact catalog identity/reference availability, known physical conflicts, observed architecture and infrastructure, authorized fixed-finish edits, exact-preserve existence, circulation, and required room function. It must not score taste or recreate V1 composition bookkeeping.

**Why:** The Design Director owns design judgment, while deterministic code prevents invented products, architecture, infrastructure, or impossible installation from reaching an image model.

**How to apply:** Keep the compact plan as the final artifact. If objective conflicts exist, allow one complete replacement-plan correction call with authoritative facts and remaining eligible products; never repair design choices in code or run a second correction loop.

The V2 renderer compiler is also a standalone boundary: it produces five fixed natural-language sections, keeps Image 1 authoritative, and orders only selected product references after it. Renderer prose and redacted manifests must never expose UUIDs, source URLs, rejected products, V1 planner metadata, coordinates, evidence, or validation language. Prompt compilation fails closed outside its word budget or on any forbidden prose; it must not silently slice arbitrary plan text.

**Why:** Acceptance initially passed one office fixture while unsafe schema-valid prose and overlong plans could still escape through the reusable compiler. Compiler-owned invariants prevent later runtime callers from bypassing acceptance-only checks.

**How to apply:** Keep reference sources and product IDs internal, log only image number/kind/label, combine compatible lamp base and shade selections as one complete lamp, and keep compiler acceptance separate from image generation.

The approved plan is the reasoning artifact, not a field-by-field renderer transcript. Deterministic compilation targets 220–300 words with a hard maximum of 325, without another model call. Preserve architecture, primary composition, major furniture/finish changes, primary placement, catalog fidelity/reference mapping, and critical circulation. Supporting purposes, rejection rationale, assessments, and hardware mechanics are not renderer instructions.

**Why:** The user explicitly authorized semantic prioritization after field serialization produced an unusably long brief. Minor supporting details are expendable; preserving every explanation is not the contract.

**How to apply:** Merge duplicate visible outcomes. Reduce redundant adjectives first, then minor accessory details, secondary placement, and minor organization. Never slice raw text to fit. Unknown major changes or placements remain complete or fail closed, even when introduced with words such as “clear” or “edit.” Keep furniture when its description also mentions cable hardware. The lower target is not a hard minimum for genuinely sparse plans.