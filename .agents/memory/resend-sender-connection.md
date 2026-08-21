---
name: Resend sender connection
description: How to diagnose Resend rejecting a branded sender after a domain was verified.
---

Treat a Resend 403 saying the sender domain is unverified as a provider-connection issue, even when a user reports that the domain is verified in their dashboard.

**Why:** The API key attached to the project can belong to a different or stale Resend workspace. In that case, the application can reach Resend correctly but Resend still rejects the branded sender.

**How to apply:** Confirm the verified domain belongs to the same Resend account that owns the API key attached to the project. Update that connection with a current key from the correct account, then retry a transactional email before declaring delivery complete.