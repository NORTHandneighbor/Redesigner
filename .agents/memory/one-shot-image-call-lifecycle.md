---
name: One-shot image call lifecycle
description: Safe execution rules for exact-once image experiments with long synchronous provider calls.
---

Run exact-once image stages in separate resumable harness stages or in a
background shell that is not constrained by the foreground shell deadline.
Persist each stage's receipt and output before beginning the next stage.

**Why:** Multiple high-resolution synchronous image calls can exceed the
foreground shell's maximum duration. If the caller is terminated after sending a
request but before receiving its response, the provider output is not recoverable
and retrying may violate the exact-once control.

**How to apply:** Pre-commit the planned calls, save Stage N immediately, then
start Stage N+1 from that immutable output. Prefer a background task for a
multi-stage run. If a synchronous invocation loses its response, mark the
experiment inconclusive; never silently retry an exact-once call.

An explicitly single-attempt concept must stop at the first failure, including
initial planning validation. It does not authorize an automatic plan correction,
fallback, replacement render, or restart recovery, even if rendering never began.

**Why:** A one-concept authorization with a no-retry instruction is a limit on
the complete attempt, not merely the number of accepted image outputs.

**How to apply:** Keep the opt-out durable through planning snapshots. Preserve
the failed plan and exact conflicts, report the failure, and request fresh
authorization before another paid attempt. Keep unrelated automatic cleanup and
old-job recovery disabled when the user requires historical records unchanged.

A one-request live grading authorization does not silently authorize an
observation-plus-comparison pair. Scope those as two sequential grading
requests, not as a retry, before any future live verification.

**Why:** Separating visual observation from requested placements prevents the
grading prompt from supplying the very location the model must independently
observe, but changes the number of provider requests needed for the check.

**How to apply:** Offline fixes and mocked regressions need no live calls.
Obtain explicit live scope before exercising both stages against saved images;
do not reuse a single-request promise or approve a historical draft by default.

An explicitly review-only render may stop as an unapproved diagnostic draft
without running grading, but must remain isolated from production completion
and recovery state. This exception does not relax normal approval requirements.

**Why:** The user authorized inspecting one corrected-renderer result before
grading, while forbidding automatic grading, retries, corrections and recovery.
The normal saved-plan workflow couples rendering to grading and cannot be used
by disabling credentials or pretending those checks passed.

**How to apply:** For that explicitly authorized scope, retain the exact checked
outbound payload, original/reference identities and raw returned image; use an
exclusive authorization claim that survives failure/process loss. Keep the
draft read-only, labelled “Draft—review required,” with original/reference
comparison and estimated-fit notice. Never register it as a completed or
recoverable production job or infer permission for a later grade.