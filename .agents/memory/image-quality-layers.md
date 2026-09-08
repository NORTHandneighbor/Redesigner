---
name: Image quality layers
description: Separates deterministic technical image validation from semantic room, design, and catalog-product grading.
---

Keep technical image QC and semantic/design QC independent. Sharp-based checks
own decoding, resolution, aspect ratio, focus/detail, and contrast. A vision
grader owns architecture/camera, function, style, layout/scale, buildability,
photorealism, brand quality, and exact catalog-product identity.

**Why:** Pixel statistics can reject broken output but cannot determine whether
a rendered sofa matches the catalog product a customer may buy.

**How to apply:** Run technical QC on every generated image before semantic
grading. Grade exact catalog identity against the same selected hero references
used by rendering. Prominent shoppable products individually gate acceptance:
they must be detected, reach 0.75 identity confidence, and score at least 75/100
overall. Persist detection, identity confidence, shape/material/color/placement
matches, overall score, and evidence; never weaken verifier-gated Shop the Look
membership based on grading alone.

Sequential product editing is a narrow repair mechanism, not a generation
strategy. It is allowed only when the room/style subtotal is excellent and
exactly one referenced product fails identity. Use the accepted candidate as
the room source plus only that product reference, and preserve every other
pixel-level design decision. Multiple-product or broad catalog failures fail
closed rather than starting an edit chain.

For report-only acceptance, retain disagreements between the standard grader
and a separately requested detailed visual assessment. Do not select the more
optimistic score or equate successful furnishing realization with exact fidelity.

**Why:** A visually resolved room can still drift in panel geometry, camera crop,
or the identity of shoppable lamp components; independent graders can judge those
details very differently.

**How to apply:** Preserve both raw assessments in the immutable report and
surface partial fidelity as a limitation in the user-facing result. A requested
single-candidate acceptance must stop after that image, regardless of QC findings.