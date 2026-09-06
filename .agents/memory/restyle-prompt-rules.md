---
name: Restyle prompt & Room_Rules integration
description: How bounded brand rules from Room_Rules.md feed the compact production prompt
---

Room_Rules.md (repo root) is the user's brand prompt playbook. `loadRoomRulesGuidance()` in the shared interior-restyle pipeline re-reads it on every redesign request and extracts structured fields (Section 2 architecture clause, Section 5 Mood 2 "Warm + Collected" fragment — the brand default, capped Section 4 avoid-list), assembled per the Section 6 master template.

**Pipeline history:** Grounded SAM mask + FLUX Fill Dev inpainting produced choppy, cut-out-looking renders the user rejected. Per Room_Rules Section 1, real photo edits now use `black-forest-labs/flux-kontext-pro` (instruction-based edit, `input_image` + `aspect_ratio: "match_input_image"`, no mask) — cohesive, photorealistic, ~15s vs ~100s. Don't reintroduce mask-based inpainting for full-room restyles.

**Prompt budget:** FLUX T5 encoder ~512 tokens; keep the avoid-list capped and task-specific content early.

**How to apply:** if the user edits Room_Rules.md, no code change is needed — it's read per request and fails soft (empty string) when missing. Any new prompt inputs should also be placed before the rules guidance.

## Compact GPT Image 2 production contract

The cohesive render prompt has a fixed order: Image 1 authority; architecture lock; room goal; North + Neighbor / Earthy Modern style; numbered catalog references; authoritative layout placements; explicit non-catalog fillers; photography/rendering standard; concise negative constraints.

**Why:** Explicit image roles reduce ambiguity and keep the untouched room authoritative without dumping the full rulebook into a paid render request.

**How to apply:** Continue extracting the named production-template sections from Room_Rules.md, but include only bounded render-relevant guidance. Number selected primary product references from Image 2 onward, state exact catalog identity, and have the cohesive render consume this contract directly rather than reconstructing a second prompt.

The prompt must also state three independent permissions: `architectureLock: strict`, `existingFurnitureFreedom: high`, and `stylingFreedom: high`.

**Why:** A successful redesign must remain unmistakably the same photographed room without treating its movable furnishings or styling as immutable.

**How to apply:** Define architecture as camera, perspective, walls, openings, ceiling, permanent built-ins, and room proportions. Movable furniture may be replaced unless explicitly kept or function-critical without a same-role replacement; styling may change freely within catalog, layout, and brand constraints.

## Rules-led customer flow

New redesigns must not ask customers to choose a style, mood, or room dimensions. The customer supplies only a room photo and room type; the server reads the shared North + Neighbor design DNA and default mood from the current Room_Rules.md. Legacy saved records may retain and display their old style/mood/dimension metadata, but clients must not silently reapply those values to a new upload.

**Why:** The user explicitly rejected a hidden Warm Minimal (or any other fixed client/server style) fallback. Automatic direction must remain editable through Room_Rules.md rather than being presented as a customer choice or embedded in client code.

**How to apply:** Keep style optional at API boundaries for legacy compatibility, reject invalid styles only when explicitly supplied, and use the live rules-file direction for catalog matching and generation whenever style is absent.

Related: shop-the-look authorization is either an authenticated owner (object ACL) or a short-lived HMAC token (SESSION_SECRET over storage key + expiry) issued alongside generated images — never accept arbitrary private storage keys for vision analysis, and rate-limit it (paid per call).

Vision analysis runs on Replicate-hosted `openai/gpt-4o-mini` (user chose their Replicate account over an OpenAI key). Replicate LLMs take `prompt`/`system_prompt`/`image_input` and stream output as an array of text chunks — join before JSON-parsing, and strip markdown fences.

## Extraction fragility (Aug 2026)
Room_Rules.md was restructured and section numbers shifted, which made number-based regex extraction inject raw template placeholders ([TASK] [INPUT IMAGE ROLES]…) into live prompts for some time.
**Rule:** extract guidance from the "Production prompt template" code block by named ALL-CAPS section headers (ARCHITECTURE LOCK, NEGATIVE CONSTRAINTS) and the Warm + Collected mood-table row; keep hardcoded fallbacks. Beware: with the `m` regex flag, `$` matches every line end — use `(?![\s\S])` for end-of-string.
