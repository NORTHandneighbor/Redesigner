---
name: Scout prediction lifecycle
description: Durable lifecycle and provider-routing rules for Replicate Scout planning calls.
---

Create each Scout planning prediction once, persist its provider prediction ID before polling, and resume that exact ID after interruption. A retry or managed fallback may begin only after the prior prediction is terminal or its cancellation is confirmed by the provider.

**Why:** Replicate requests can outlive the initiating HTTP connection. Treating a client timeout or an unconfirmed cancellation as failure can create overlapping paid predictions and abandon still-running work.

**How to apply:** Use asynchronous create plus GET polling with a bounded deadline for every Scout text-planning stage. Persist stage, attempt, input identity, prediction ID, status, timing, and retry/fallback reasons. The configured Scout deployment is text-only, so image room analysis should route directly to a vision-capable provider rather than creating a redundant Scout prediction.