---
name: Renderer-compilation retries
description: Retry boundary for validated V2 plans that fail before image generation.
---

A V2 job that fails during renderer compilation may be retried from a new
immutable job using the persisted validated plan and candidate snapshot.
Dimension refinements still require full replanning.

**Why:** Renderer prompt-budget failures happen after paid planning and
objective validation. Replanning changes an already-approved design and spends
another provider call without addressing the deterministic compiler failure.

**How to apply:** Resume only when the failure stage is renderer compilation,
the saved validation status is valid, and both the plan and candidate snapshot
are present. Revalidate the saved plan schema, then compile and continue from
rendering. Never reuse this boundary after an ambiguous image-provider call.

A separately authorized saved-plan execution may also reuse a plan whose
original job failed earlier, once the corrected objective validator accepts
that exact plan and the current selected catalog references are verified.
Create a distinct single-attempt execution; preserve the historical failure.
Bind the accepted plan by a content hash and reject changed or invalid reuse
metadata without falling through to planning. This is not automatic recovery.

**Why:** After a deterministic validator repair, a new planning call would
rewrite an already-valid design and spend another provider call without
addressing compilation or rendering.

**How to apply:** Require explicit authorization, current catalog/architecture
checks, immutable source/plan identity, and one render with no correction,
fallback, or retry. Preserve the provider-returned image before QC so a later
rejection retains evidence without promoting a failed image to completed.