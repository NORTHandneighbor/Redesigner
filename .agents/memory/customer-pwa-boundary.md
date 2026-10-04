---
name: Customer PWA boundary
description: Installation-only scope, dynamic-data caching restrictions, and iOS browser-storage isolation.
---

The customer PWA is an installation/app-shell pass, not a second app or a second project store. Preserve the existing workflows, backend, render protections and canonical projects.

**Why:** The user explicitly prohibited a rebuild, separate PWA project storage, business-logic changes, and analysis/planning/generation during this work.

**How to apply:** Keep future installation changes separate from product behavior. Do not introduce a service worker or offline data cache without a new requirement: stale catalog, saved-project or draft state is unacceptable.

Safari and an iPhone Home Screen app may have separate local browser storage. Do not promise automatic transfer of Safari's saved-project list. Existing private resume links reopen the same canonical project; importing a link must not create a duplicate server project.

**Why:** The project list is browser-specific, while project identity and resume authorization belong to the existing server-side record. iOS installation is not a storage-migration guarantee.

**How to apply:** Explain the private-link bridge for the first Home Screen launch. Distinguish fixture-based close/reopen tests and mobile browser screenshots from physical Safari installation, native keyboard and safe-area verification.

The user confirmed that iPhone Home Screen installation works and opens in standalone mode. Icon launches must enter the customer start/home experience, without automatically opening the last saved draft. Saved Projects and intentionally used private resume links must remain available.

**Why:** Automatically restoring the last project led straight into Draft Review instead of the intended customer home experience.

**How to apply:** Keep launch policy separate from intentional resume behavior. Never achieve a fresh launch by deleting draft references, clearing storage, changing project identity, or redirecting intentional private links. Preserve the installed app identity when updating its launch target.