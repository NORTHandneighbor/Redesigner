---
name: Localized hero-image edits
description: How to preserve an approved homepage composition when changing one small object region.
---

For localized edits to an already approved hero image, retain the original master as the composition source. If the image editor changes dimensions, crop, or framing, isolate only the successful edited region and feather-composite it back into the original-resolution master.

**Why:** Repeated edits of the North + Neighbor landscape hero returned square canvases despite explicit instructions to preserve the 3:2 framing. Using those files directly would silently invalidate the approved crop and architecture.

**How to apply:** Compare edited dimensions and full composition before wiring any result into UI. Reject direct replacements that differ; use a localized patch only when its boundaries can blend without changing approved content outside the requested area.