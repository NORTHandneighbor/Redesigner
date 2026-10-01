---
name: Catalog image retention
description: Preserve physical originals rather than deleting potentially shared catalog images during mutations.
---

Catalog mutations must not eagerly delete original image bytes. Prefer retaining unlinked catalog originals until a separate, reference-aware retention policy is available.

**Why:** Legacy images can be shared with another product or owning record; verification and mutation can also overlap. Deleting solely from one edited row's old/new difference can destroy a valid surviving reference. Storage hygiene is secondary to avoiding irrecoverable loss of original product photos.

**How to apply:** Keep catalog uploads outside anonymous guest-upload TTL ownership. Removing a catalog link is not authorization to physically delete its image. Future garbage collection must account for all owning records and coordinate reference changes; stale concurrent reference snapshots must not be reattached after unlinking.

Photo recovery must distinguish metadata recovery from actual original-byte availability. Do not roll back application/database state assuming this restores missing App Storage files.

**Why:** Database rows and code history retain identities, not externally stored image bytes. Replit's data-recovery guidance says App Storage has no built-in file recovery; a surviving key or passing code tests cannot reconstruct an original photo.

**How to apply:** Preflight exact recorded originals and trustworthy backups with bounded pixel decoding. Report available/archived originals separately from files actually restored to storage, and request missing originals instead of scraping or generating replacements.