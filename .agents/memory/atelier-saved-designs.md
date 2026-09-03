---
name: Atelier Saved Designs
description: Durable ownership and persistence model for guest web redesign libraries.
---

Use the durable restyle job as the canonical Saved Design record. Associate new guest web jobs with one random browser-library capability stored locally and sent with generation requests; do not create a duplicate image/design record.

**Why:** Atelier customers do not have web accounts, while individual job capabilities cannot discover other jobs. A stable browser capability gives later-return discovery without introducing sign-in or copying generated assets.

**How to apply:** Any future Saved Designs list/detail or job creation change must require the browser-library capability, preserve both source and output objects from guest cleanup, and keep failed/in-progress jobs visible alongside completed ones.