---
name: Focused UI evidence
description: Capture readable evidence for native dialogs on long customer pages.
---

Capture native dialogs and arrangement panels directly for user-facing evidence, rather than relying only on full-page screenshots.

**Why:** Full-page captures on long catalog pages place fixed dialog content at the current document scroll position. The dialog can be in the middle of the image, and scaling the entire page makes its fields unreadable. Cropping the last viewport is not reliable.

**How to apply:** During the existing offline browser pass, capture the dialog locator or current viewport and the arrangement panel. Preserve full-page screenshots as supplementary context. Do not run another browser pass just for presentation.