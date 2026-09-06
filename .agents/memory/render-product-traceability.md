---
name: Render product traceability
description: Distinguishes Shop the Look eligibility from the complete catalog-product supply snapshot used for rendering.
---

Keep the verifier-approved catalog ID array as the backward-compatible source
for Shop the Look. Store renderer-supply provenance separately for every
shoppable catalog product, including products supplied only through text because
the image-reference cap was exhausted.

**Why:** A product can be supplied to rendering without being verified in the
finished image, and Shop the Look must not expose unverified products. Combining
those concepts would either lose debugging provenance or weaken the shopping
gate.

**How to apply:** Freeze product ID, required role, reference-set inclusion,
stable catalog-image index, final prompt image number, and nullable product
fidelity score when a generation is recorded. Never persist expiring signed
reference URLs. The semantic/design grader compares exact hero references and
populates per-product scores without changing Shop the Look membership. Build
one ephemeral image-role manifest after layout validation and reuse it for
prompt labels, rendering inputs, semantic grading, and recorded provenance;
never independently reselect references at those stages.