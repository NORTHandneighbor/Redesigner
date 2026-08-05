---
name: Replicate account limits
description: Rate/credit limits on the user's Replicate account and how to work within them.
---

The user's Replicate account has **no payment method attached**, which imposes two hard constraints:

1. **Rate limit: 6 prediction creates/minute with burst of 1.** Parallel fan-out of prediction requests gets immediate 429s.
2. **Some models return 402 (insufficient credit)** — notably `adirik/interior-design`.

**Why:** Both were confirmed against the live API; they are account-level constraints, not code bugs.

**Update (Aug 2026):** Payment method added — rate limit lifted. Also: `lucataco/clipseg` does not exist on Replicate; text-prompted segmentation uses `schananas/grounded_sam` (one call, returns mask + inverted_mask). Community models must be called via `/v1/predictions` with a `version` id, never `/v1/models/{owner}/{name}/predictions` (404).

**How to apply:** Serialize Replicate prediction creates and retry on 429 honoring the `retry_after` field in the error body (validate, cap, add jitter). Multi-call pipelines will take minutes under this quota. Adding a payment method on Replicate lifts both constraints — suggest it if the user wants speed or the interior-design model.
