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

Vision grading must use an endpoint with a verified image-input contract.
Text prompts containing image URLs do not establish vision support. Freeze
the actual image bytes, label source/result/catalog roles explicitly, and
require result findings and product comparisons to acknowledge those identities.
Treat configured credentials as configuration, not proof of a successful
live vision evaluation.

**Why:** The audited Scout endpoint exposed prompt/system_prompt but no image
input; sending multimodal messages to it did not establish that it received
or evaluated the images. Mocked request checks prove application wiring, not
the accuracy of a provider's visual observations.

**How to apply:** Reject missing or cross-image attribution without relaxing
the final quality gate. Keep saved-output tests separate from live provider
verification. Correcting a grader does not repair visible placement or
architecture defects in the saved image.

Image identity validation is not visual accuracy validation. Explicit labels,
hashes and correctly echoed bindings can coexist with confident but incorrect
spatial and architecture judgments. Preserve audited negative controls when
evaluating a live grader, rather than accepting its confidence as verification.

**Why:** An independent live vision check stopped repeating source-only object
claims, but incorrectly judged a behind-sofa table as being on the opposite
wall and overlooked visible fixed-landmark frame drift.

**How to apply:** Report identity-contract success and semantic accuracy
separately. A model's claimed compliance pass must not override supported
visual defects. Keep response-contract failures distinct from those defects,
and never silently repair a rejected report into an approval. Keep intended
placements and audit verdicts out of the initial observation step; only compare
them after spatial and landmark observations are frozen.

Independent observation prompts do not guarantee independent measurements.
Vision output can mix camera-relative and furniture-facing relationships, and
copy the same coordinates into source and output while confidently claiming
preservation.

**Why:** A controlled observation-only check described a table as behind seating
in prose but encoded a camera-relative front relationship. It also repeated
identical anchors despite the saved audit's visible landmark drift. The stage
failed validation, so no comparison or approval followed.

**How to apply:** Treat generated coordinates as unverified model claims, not
measurement proof. Check spatial reference conventions and independent
source/output grounding; repairing a response-contract failure alone does not
establish perceptual accuracy. Preserve the failed response without rewriting
its findings or using the audit to supply the model's answers.

Keep the initial observation contract free of compliance, preservation and
placement-match verdicts, not just free of accepted placement instructions.
Only the comparison stage receives intended style, policy and placements.
Spatial matching must use the same explicit reference frame; camera depth
cannot establish a sofa's seating-facing side.

**Why:** The nominally observation-only request still required verdict fields,
including placement scores with no placement requirements. Its response reused
all source/output anchors and repeated a single horizontal line for three
different ceiling boundaries despite visibly different feature positions.

**How to apply:** Require independent pixel-grounded geometry evidence before
automatic architecture approval. Model coordinates and confidence are claims,
not verifier receipts. Identical coordinates alone are neither a failure nor
a pass; an unchanged-image positive control should legitimately match.
Until a calibrated geometry verifier is available, distinguish unverified
architecture from a proven architecture change and keep approval blocked.

Manual-assisted geometry demonstrations must disclose who chose each region,
which coordinates remain manual, and whether an external reviewer confirmed
them. Local edge refinement is not independent validation of the annotation.

**Why:** Exact source-image and translated-copy controls can recover perfect
pixel matches while saying nothing about detection under changed finishes,
lighting, reflected edges or an AI-redesigned image.

**How to apply:** Separate correspondence/arithmetic control success from
cross-redesign localization accuracy. Preserve raw crops, manual inputs,
uncertain features and preprocessing hashes. Require review and calibration
before turning a demonstration into production architecture approval.

Keep the offline geometry demonstration as diagnostic evidence. Further
geometry-verifier development requires renewed explicit authorization.

**Why:** The user paused that development and requested rendering work instead.
The demonstration's suggested next implementation is not permission to build it.

**How to apply:** Preserve the diagnostic receipts and overlays unchanged;
do not extend the verifier or use the demonstration to approve a render.