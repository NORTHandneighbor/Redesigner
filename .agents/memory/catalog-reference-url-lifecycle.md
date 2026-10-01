---
name: Catalog reference URL lifecycle
description: Durable redesigns must not treat expiring signed catalog-image URLs as render-ready references.
---

Persist stable catalog product identity and storage-backed reference provenance, not signed URLs as durable render inputs. Refresh every storage-backed product reference immediately before a render or renderer-only retry.

**Why:** A durable office plan and prompt validated successfully, but a later GPT Image call failed input validation because its frozen hero reference still pointed at an expired signed URL. Refreshing only the room source or only `imageUrls` is insufficient when a separately persisted hero-reference field can still win reference selection.

**How to apply:** At the final rendering boundary, resolve all selected hero and secondary catalog references from stable storage keys and update every reference-selection field consistently. Reports should record stable object paths or catalog IDs, never expiring signed URLs.

Catalog image metadata and planner-ready references are separate evidence. Refresh references before creative planning and validation as well as rendering; a durable candidate with empty reference fields is not usable merely because its catalog row still has a storage key.

**Why:** Persisted references can be empty while catalog storage metadata remains. Planning without actual references cannot see the selected products; absent reference URLs do not establish whether image bytes are missing or merely inaccessible.

**How to apply:** Diagnose both persisted candidate references and current catalog metadata without assuming stored bytes are missing or present. For retries, require real call-time image references and verified catalog identity before paid planning. Never repair missing references by inventing an image or silently replacing the product.

Image-reference verification must force bounded pixel decoding, not just inspect image metadata.

**Why:** A truncated PNG can expose valid dimensions and format through Sharp metadata while failing when pixels are decoded. HTTP success, a signed URL, and recognizable image headers do not prove that the renderer can use the image.

**How to apply:** Decode downloaded reference bytes with byte, pixel, and time limits before admitting a fresh catalog candidate; repeat at the rendering boundary. Test the real image decoder with corrupt/truncated images as well as mocking network responses. Record an omission warning and fail closed instead of creating a replacement object.

Distinguish absent storage objects from signing, download, and pixel-decoding failures. A catalog row's surviving image key is not proof that its original bytes still exist.

**Why:** An entire fresh candidate set was omitted under a generic “not decodable” warning, but read-only storage checks showed missing primary and extra objects; decoding had never started. Missing primary bytes alone do not prove the historical deletion cause.

**How to apply:** Verify existence against the configured storage namespace, report the failing boundary without exposing signed URLs, and admit only verified references attached to the exact same catalog identity. If all its originals are absent, restore those originals or remain blocked; a code fix must not claim to have recovered missing assets or mutate historical failure evidence.