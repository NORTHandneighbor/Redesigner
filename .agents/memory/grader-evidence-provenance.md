---
name: Grader evidence provenance
description: Limits of retrospective QC audits when provider image payloads have been removed.
---

Separate configured image order from proof of the exact bytes received by a
historical grader. Replicate prediction metadata can remain available while
`data_removed: true` removes both request inputs and raw outputs. A historical
model version may also be returned as `hidden`, preventing version-bound schema
inspection. Current provider schemas are not proof of the historical contract.

**Why:** A QC audit found retained prediction timestamps but no historical
multimodal payloads. The application's source-first/output-second wiring and
reconstructed derivatives established intent, not provider receipt. False
findings matching source furnishings supported image-role confusion without
proving swapped inputs or a specific provider root cause.

**How to apply:** Preserve original grades and immutable image hashes. Label
reconstructed inputs explicitly, inspect provider retention flags, and report
unavailable receipt evidence honestly. Keep visually supported rendering
violations separate from incorrect grader findings; neither an incorrect
finding nor a passing first grader approves the result.