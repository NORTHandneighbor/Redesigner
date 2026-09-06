---
name: Render product traceability
description: Distinguishes Shop the Look eligibility from the complete catalog-product supply snapshot used for rendering.
---

Use every selected, non-placeholder catalog product from the accepted render as
the Shop the Look list. Store renderer-supply provenance for those products,
including products supplied only through text because the image-reference cap
was exhausted. For older empty mappings, recover IDs from immutable render
metadata.

**Why:** a separate presence verifier can be unavailable or overly conservative
and previously erased all retailer links even though the accepted render was
built and quality-graded from catalog products. Placeholder furnishings remain
excluded.

**How to apply:** Freeze product ID, required role, reference-set inclusion,
stable catalog-image index, final prompt image number, and nullable product
fidelity score when a generation is recorded. Never persist expiring signed
reference URLs. The semantic/design grader compares exact hero references and
populates per-product scores without removing selected products from Shop the
Look. Build
one ephemeral image-role manifest after layout validation and reuse it for
prompt labels, rendering inputs, semantic grading, and recorded provenance;
never independently reselect references at those stages.