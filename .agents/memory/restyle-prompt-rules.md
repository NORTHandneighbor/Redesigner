---
name: Restyle prompt & Room_Rules integration
description: How bounded brand rules from Room_Rules.md feed the compact production prompt
---

Room_Rules.md (repo root) is the user's brand prompt playbook. `loadRoomRulesGuidance()` in the shared interior-restyle pipeline re-reads it on every redesign request and extracts structured fields (Section 2 architecture clause, Section 5 Mood 2 "Warm + Collected" fragment — the brand default, capped Section 4 avoid-list), assembled per the Section 6 master template.

**Pipeline history:** Grounded SAM mask + FLUX Fill Dev inpainting produced choppy, cut-out-looking renders the user rejected. Per Room_Rules Section 1, real photo edits now use `black-forest-labs/flux-kontext-pro` (instruction-based edit, `input_image` + `aspect_ratio: "match_input_image"`, no mask) — cohesive, photorealistic, ~15s vs ~100s. Don't reintroduce mask-based inpainting for full-room restyles.

**Prompt budget:** FLUX T5 encoder ~512 tokens; keep the avoid-list capped and task-specific content early.

**How to apply:** if the user edits Room_Rules.md, no code change is needed — it's read per request and fails soft (empty string) when missing. Any new prompt inputs should also be placed before the rules guidance.

## Compact GPT Image 2 production contract

The cohesive render prompt has eight visual sections only: original-room authority; design intent; preserved function/exact items; catalog product references; composition; Earthy Modern materials/style; lighting/photography; short negatives.

**Why:** GPT Image needs a concise designer brief, not serialized planner output. Internal geometry, IDs, evidence, fit disclaimers, validation language, and raw foreground/midground/background lists distract from visual judgment.

**How to apply:** Keep Image 1 authoritative, number product-fidelity references from Image 2, translate validated placements and approved fillers into natural spatial prose, make fidelity category-aware, and keep initial/retry renderer prompts in the same eight-section shape.

Composition judgment distinguishes technical presence from design-quality sufficiency. Existing conditions do not automatically satisfy a need; transformation opportunity may be high even with attractive architecture when the room remains sparse or overly functional.

Style counterbalance is a separate required judgment from transformation opportunity. Preserve accepted catalog products exactly even when they introduce rustic, traditional, or farmhouse signals; offset drift through surrounding contemporary forms, abstract art, tailored textiles, sculptural ceramics, greenery, asymmetry, and refined rugs.

**Why:** A required product can be faithful yet pull the whole room away from Earthy Modern. Suppressing the product breaks catalog fidelity; blindly coordinating with it compounds the drift.

**How to apply:** Budget requested, existing, and catalog style signals before assembly. Give every deterministic filler a design problem, style contribution, and counterbalance/reinforcement purpose. For moderate/strong risk, compile one natural counterbalance sentence without enum labels. Keep one-product briefs near 300–450 words across the full dynamic filler range, not only minimal fixtures.

## Rules-led customer flow

New redesigns must not ask customers to choose a style, mood, or room dimensions. The customer supplies only a room photo and room type; the server reads the shared North + Neighbor design DNA and default mood from the current Room_Rules.md. Legacy saved records may retain and display their old style/mood/dimension metadata, but clients must not silently reapply those values to a new upload.

**Why:** The user explicitly rejected a hidden Warm Minimal (or any other fixed client/server style) fallback. Automatic direction must remain editable through Room_Rules.md rather than being presented as a customer choice or embedded in client code.

**How to apply:** Keep style optional at API boundaries for legacy compatibility, reject invalid styles only when explicitly supplied, and use the live rules-file direction for catalog matching and generation whenever style is absent.

Related: shop-the-look authorization is either an authenticated owner (object ACL) or a short-lived HMAC token (SESSION_SECRET over storage key + expiry) issued alongside generated images — never accept arbitrary private storage keys for vision analysis, and rate-limit it (paid per call).

Vision analysis runs on Replicate-hosted `openai/gpt-4o-mini` (user chose their Replicate account over an OpenAI key). Replicate LLMs take `prompt`/`system_prompt`/`image_input` and stream output as an array of text chunks — join before JSON-parsing, and strip markdown fences.

## Extraction fragility (Aug 2026)
Room_Rules.md was restructured and section numbers shifted, which made number-based regex extraction inject raw template placeholders ([TASK] [INPUT IMAGE ROLES]…) into live prompts for some time.
**Rule:** extract guidance from the "Production prompt template" code block by named ALL-CAPS section headers (ARCHITECTURE LOCK, NEGATIVE CONSTRAINTS) and the Warm + Collected mood-table row; keep hardcoded fallbacks. Beware: with the `m` regex flag, `$` matches every line end — use `(?![\s\S])` for end-of-string.
