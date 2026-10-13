---
name: Atelier Saved Designs
description: Durable ownership and persistence model for guest web redesign libraries.
---

Use the durable restyle job as the canonical Saved Design record. Associate new guest web jobs with one random browser-library capability stored locally and sent with generation requests; do not create a duplicate image/design record.

**Why:** Atelier customers do not have web accounts, while individual job capabilities cannot discover other jobs. A stable browser capability gives later-return discovery without introducing sign-in or copying generated assets.

**How to apply:** Any future Saved Designs list/detail or job creation change must require the browser-library capability, preserve both source and output objects from guest cleanup, and keep failed/in-progress jobs visible alongside completed ones.

The newer North + Neighbor web saved-room flow intentionally retains private
draft capabilities and resume links, rather than account-bound ownership.

**Why:** The user explicitly approved preserving private-room token access for
the production route fix, after being told that it cannot prove cross-account
ownership. Account binding would require a separately approved ownership and
guest-room migration design.

**How to apply:** Verify missing, expired, wrong-scope and cross-room token
rejection. Do not describe these checks as account isolation or silently require
login. Production route availability must exclude legacy drafts and diagnostic
downloads without changing saved-room data or rendering behavior.