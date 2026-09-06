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