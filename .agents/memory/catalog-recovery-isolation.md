---
name: Catalog recovery isolation
description: Storage-only recovery must not trigger generation or change historical job evidence.
---

Restoring catalog originals does not authorize a live redesign or planning/image-provider call. Keep recovery checks separate from normal application startup and preserve historical failed-job evidence unchanged.

**Why:** Photo availability and successful code checks are independent of rendering readiness. Application startup can resume pending generation and probe providers, so an otherwise routine server restart can violate a storage-only recovery request.

**How to apply:** Use isolated storage/byte-decoding checks for original recovery. Require exact product-bound provenance and byte-identical read-back, report missing originals separately from passing tests, and obtain explicit approval before any live generation.

Provider-free preview verification must cover every dispatch trigger, not just
buttons that explicitly say “generate.” Keep generation paused until the user
authorizes it; successful media validation alone is not that authorization.

**Why:** A status/polling path can resume queued work, and an ordinary startup can
probe providers or resume jobs. A page that looks read-only can therefore violate
the requested recovery boundary.

**How to apply:** Verify the active preview's pause boundary before interactive
checks, while leaving authentication, photo uploads, and ordinary reads usable.