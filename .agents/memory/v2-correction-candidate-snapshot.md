---
name: V2 correction candidate snapshot
description: Which catalog snapshot governs deterministic revalidation after a V2 objective correction
---

Revalidate a corrected V2 plan against the remaining eligible catalog candidates
after product-specific objective conflicts are removed, not the original full
candidate snapshot.

**Why:** A corrected plan legitimately omits decision rows for products excluded
by the initial objective conflicts. Revalidating it against the original snapshot
creates a false catalog-completeness failure even though the blocked product
remains unselected.

**How to apply:** Preserve both immutable snapshots in acceptance artifacts:
the original candidate set for provenance and the post-conflict set as the exact
input to corrected-plan revalidation.