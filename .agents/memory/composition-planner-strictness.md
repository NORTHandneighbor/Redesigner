---
name: Composition planner strictness
description: Durable guidance for handling weak Scout composition output without weakening room-design invariants.
---

Keep composition validation fail-closed when Scout assigns roles to omitted optional objects, changes required preservation modes, uses internal layout IDs as design objects, or returns unsupported semantic-role names.

**Why:** Repeated real-office attempts produced structurally valid JSON that still violated the design contract. Even an error-guided repair call can repeat the initial payload unchanged, so retry success must never be assumed.

**How to apply:** Pass only exact/functional preserved objects into planner context, derive hierarchy from one assignment list, require evidence IDs for resolved needs, and never render until repair validates. Treat an exact eligible objectId used in a label field as a mechanical identifier/label normalization, not a design decision.

Exact-ID schemas and repair prompts do not guarantee namespace retention: Scout may repeat a bare catalog UUID and unsupported semantic aliases such as `workstation-anchor`. Reject both rather than guessing; a bounded repair that repeats them must stop before rendering.

Even with a small enum-constrained decision object, Scout may return every required free-text intent as `""` on repeated attempts. Require non-empty strings in schema and include the exact parser error in the single retry prompt.

An `existing_*` strategy is only feasible when spatial truth and semantics already provide compatible evidence for that exact need. Never relayer an object to make the strategy pass. Resolve safely in code when a validated fallback region exists; otherwise fail before rendering, while retaining the original Scout choice for audit.