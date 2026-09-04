---
name: Atelier image masters
description: Quality-preservation rules for generated redesigns and Saved Designs delivery.
---

Keep provider-returned image bytes unchanged between sequential catalog insertion passes. Apply the watermark once and store the final full-resolution redesign as a lossless PNG master; Saved Designs cards must use separate small WebP thumbnails.

Request GPT Image 2's largest stable source-ratio-aware output: 2048×2048 for square rooms, 2048×1152 or 1152×2048 for wide/tall rooms, and the matching 1536-class size for 3:2 or 4:3 sources. Keep provider quality at `high` and request PNG. Do not use the schema's 4K modes by default while the provider labels sizes above 2560×1440 experimental and more variable.

**Why:** Re-encoding every provider pass as JPEG compounded blur, grain, and texture artifacts in multi-product redesigns. The old aspect-ratio-only request also returned 1024-class output even though the live provider supports native 2048-class generation. A full-quality master must survive save, refresh, and reopen without becoming the gallery preview.

**How to apply:** Recheck the live provider schema before changing size choices. Every generation or recovery path must decode and quality-check the complete output before marking a job complete. Never replace the master with a thumbnail, and never add artificial sharpening as a substitute for native detail.