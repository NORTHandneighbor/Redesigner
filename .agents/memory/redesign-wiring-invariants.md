---
name: Redesign wiring invariants
description: Durable selection and retry rules that keep Atelier redesigns coherent before room-specific programming replaces static roles.
---

Style and mood/design direction are independent axes. Catalog matching may relax an explicit style preference only inside the requested room and design direction; it must never fall back to room-only products.

**Why:** Mapping six styles onto three mood values collapsed distinct aesthetics, while room-only fallback mixed incompatible products into sparse catalog results.

**How to apply:** Pass mood/design direction and optional style separately through catalog matching. Keep catalog ordering deterministic.

Every sequential image-edit pass must carry the same persisted design brief, including style thesis, required signals, palette/materials, forms, mood, visual standard, and avoid rules.

**Why:** The catalog insertion chain previously bypassed the assembled brand prompt, so the image model never received most style guidance.

**How to apply:** Reuse the shared design brief for clear-room, catalog-product, and filler passes. A style-specific block replaces only the generic style direction; it never removes brand guidance.

When room dimensions are unavailable, static furnishing plans include only priority-one roles. Quality retries continue from the furnished image; architecture retries restart from the source and rebuild the full insertion chain.

**Why:** Unknown dimensions previously maximized item count, and retries could return an image with none of the products still listed in Shop the Look.

**How to apply:** Keep estimated layouts restrained. Never serve a retry result whose rendered catalog set no longer corresponds to the recorded products.