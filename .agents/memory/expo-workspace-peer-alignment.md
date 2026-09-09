---
name: Expo workspace peer alignment
description: How linked workspace packages can retain an older React peer after an Expo SDK upgrade.
---

When an Expo app upgrades React inside a pnpm workspace, linked shared packages must resolve their React peer to the same version as the Expo app. A shared package can otherwise retain the workspace catalog's older React peer snapshot even when the app's direct dependency tree looks correct.

**Why:** Expo Doctor follows linked workspace dependencies and reports the older peer snapshot as a duplicate native dependency. Reinstalling or deduplicating the app package alone does not change the shared package's peer resolution.

**How to apply:** After an Expo SDK upgrade, inspect peer snapshots for linked React packages. Align the shared package's development React dependency with the Expo app when the workspace catalog intentionally remains on another version for sibling artifacts.