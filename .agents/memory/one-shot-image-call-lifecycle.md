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