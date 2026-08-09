---
name: Guest object lifecycle & abuse limits
description: Design decisions for anonymous image abuse limits and storage TTL cleanup
---

- Guest images are anonymous by design: "attached to an account" means some DB row references the storage key; there is no guest-to-account claim flow. **Why:** guests have no identity, so DB references are the only ownership signal. **How to apply:** any new feature that stores object keys in a new table must be added to the cleanup sweep's referenced-keys query, or its objects will be TTL-deleted.
- Unreferenced guest objects expire after 48h (hourly in-process sweep); guest clients hold only signed URLs/localStorage, so expiry is silent by design.
- Rate limits on public upload/generation endpoints are keyed by user id or client IP. `trust proxy` must stay at `1` (single Replit proxy hop), never `true` — trusting the whole X-Forwarded-For chain lets callers rotate spoofed IPs to bypass per-IP limits.
