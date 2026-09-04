---
name: Guest redesign persistence
description: Durable storage boundary for anonymous redesign jobs and completed image URLs.
---

Persist only the guest redesign request ID, job ID, and job token. Keep completed output URLs in screen state and obtain a fresh URL by polling the durable job after remount.

**Why:** Completed URLs are temporary and may be very large in browser-compatible forms. Persisting them is redundant and can exhaust AsyncStorage/localStorage during a later refinement, even though the compact job capability is sufficient to recover the result.

**How to apply:** Any guest generation or refinement flow may persist the polling capability before submission and while queued. On completion, render the returned URL without adding it to durable browser storage.