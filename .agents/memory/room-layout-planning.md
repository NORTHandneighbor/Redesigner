---
name: Room layout planning
description: Durable safety and provider rules for Atelier's pre-generation spatial planning stage.
---

Vision-estimated coordinates are planning guidance, not verified physical measurements. Product dimensions and deterministic boundary, obstruction, overlap, mounting, and clearance checks are authoritative. Unsized or variable-size catalog variants must be omitted rather than precision-placed.

**Why:** A single room photograph cannot establish verified real-world measurements, and presenting inferred geometry as verified fit would be misleading. The real playroom catalog also includes variable-size configurations that cannot safely drive true-scale placement.

**How to apply:** Complete width + length + ceiling height uses a persisted validated plan for every insertion and smaller same-role recovery. Estimated jobs use RoomAnalysis geometry for conservative zones and wall anchors but never claim verified fit.

User-entered room width, length, and ceiling height are authoritative solver constraints. Vision may still estimate normalized opening and usable-wall locations inside those known dimensions; optional opening widths refine those estimates without requiring exhaustive wall measurements.

**Why:** Source photos often cannot establish reliable scale, but asking users to measure every wall or object would make redesign setup impractical.

**How to apply:** Measurements must never block a first redesign. With any core dimension missing, reduce to essential products and attempt a vision-estimated plan; omit unsized variants from precision placements and fail soft to the unplanned flow. Keep Estimated Layout labeling. Only complete measurements enable fail-closed validation and smaller-alternative recovery.

Catalog recovery snapshots are immutable per accepted job and retain role-specific candidate ordering plus an append-only attempt log.

**Why:** Live catalog edits must not change an in-flight paid redesign, and failed sizing/placement decisions need enough evidence to debug catalog data and planner behavior.

**How to apply:** Persist all request-time alternatives separately from final placed products. Log exact attempted IDs/names, furnishing roles, replacements, and rejection reasons; send only the validated final products to rendering and Shop the Look.

Replicate Llama Scout may repeatedly return its canned “My name is Meta AI” response instead of JSON for one-image planning requests, even when the envelope works for two-image grading. Keep bounded, serialized retries and use the managed structured-vision fallback; fail closed if neither provider returns a valid plan.

**Why:** This occurred consistently during a live source-only playroom probe, while the Replit-managed OpenAI vision fallback returned usable room geometry.

**How to apply:** Never parse or accept the canned response and preserve deterministic validation across providers. Measured planning fails closed; estimated planning logs the failure and continues with the established no-plan fallback.

Source-room analysis and product-placement planning have mode-specific failure contracts. Analysis is cached with the immutable job snapshot and fails soft; measured placement fails closed, while estimated placement fails soft.

**Why:** Finish, light, architecture, circulation, and capacity observations improve later design decisions, but an unavailable vision provider must never prevent a user from receiving the established fallback redesign.

**How to apply:** Use source geometry for estimated zones, circulation, focal-wall, and wall-anchor guidance only; never let it override supplied measurements or become a verified-fit claim. Regenerations reuse the source-key result.