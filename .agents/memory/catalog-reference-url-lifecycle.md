---
name: Catalog reference URL lifecycle
description: Durable redesigns must not treat expiring signed catalog-image URLs as render-ready references.
---

Persist stable catalog product identity and storage-backed reference provenance, not signed URLs as durable render inputs. Refresh every storage-backed product reference immediately before a render or renderer-only retry.

**Why:** A durable office plan and prompt validated successfully, but a later GPT Image call failed input validation because its frozen hero reference still pointed at an expired signed URL. Refreshing only the room source or only `imageUrls` is insufficient when a separately persisted hero-reference field can still win reference selection.

**How to apply:** At the final rendering boundary, resolve all selected hero and secondary catalog references from stable storage keys and update every reference-selection field consistently. Reports should record stable object paths or catalog IDs, never expiring signed URLs.