---
name: Atelier image masters
description: Quality-preservation rules for generated redesigns and Saved Designs delivery.
---

Keep provider-returned image bytes unchanged between sequential catalog insertion passes. Apply the watermark once and store the final full-resolution redesign as a lossless PNG master; Saved Designs cards must use separate small WebP thumbnails.

**Why:** Re-encoding every provider pass as JPEG compounded blur, grain, and texture artifacts in multi-product redesigns. A full-quality master also must survive save, refresh, and reopen without becoming the gallery preview.

**How to apply:** Any generation or recovery path must decode and quality-check the complete output before marking a job complete. Never replace the master with a thumbnail, and never add artificial sharpening as a substitute for preserving source/provider bytes.