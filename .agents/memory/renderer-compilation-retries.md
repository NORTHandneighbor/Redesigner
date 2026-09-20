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