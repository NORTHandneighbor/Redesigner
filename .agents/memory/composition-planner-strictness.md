---
name: Composition planner strictness
description: Durable guidance for handling weak Scout composition output without weakening room-design invariants.
---

Keep composition validation fail-closed when Scout assigns roles to omitted optional objects, changes required preservation modes, uses internal layout IDs as design objects, or reuses one object to satisfy multiple hierarchy fields.

**Why:** Repeated real-office attempts produced different structurally valid JSON objects that still violated the design contract: catalog status drove hero selection, optional objects appeared without preservation, exact role sets were incomplete, and hierarchy fields were filled mechanically. Retrying the same prompt did not reliably correct these semantic errors.

**How to apply:** Inspect raw prediction output after a failed real-room test. Prefer explicit authorized-object sets and deterministic normalization only where the evidence is unambiguous; do not weaken catalog fidelity, preservation, spatial constraints, or hierarchy-quality checks merely to make the planner pass.