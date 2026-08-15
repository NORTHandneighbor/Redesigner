---
name: Nano Banana structure preservation
description: Why room redesigns must chain single-reference edits instead of one multi-image call
---

The rule: never give google/nano-banana a room photo plus multiple white-background product photos in one call. Redesigns run as a chain — pass 1 empties the room, then one call per product (current image + that product's single photo), upscaling once at the end.

**Why:** Tested empirically (Aug 2026): with ~3+ product photos attached the model discards the room and invents a showroom around the products, regardless of prompt wording, ordering, "architecture lock" language, or `aspect_ratio: match_input_image`. Behavior is bimodal and stochastic — occasional lucky runs preserve the room, so single successful tests are misleading. With at most ONE reference image per call, the room photograph reliably dominates and architecture survives every step.

**How to apply:** Any new feature feeding product/reference photos into a room edit must go through the sequential chain in `callInteriorDesign`, not a fresh multi-image call. Each pass gets one retry (transient Replicate failures mid-chain are common); signed URLs need a long TTL (chain runs ~90s+, default 900s is cuttable by 429 storms); Shop-the-Look must record only the products actually inserted (photo-bearing, capped list). When judging structure fidelity, verify on a REAL room photo — a studio/product shot as source makes the model invent a room no matter what.
