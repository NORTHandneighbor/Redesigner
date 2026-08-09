---
name: Restyle prompt & Room_Rules integration
description: How brand rules from Room_Rules.md feed the FLUX Fill restyle prompt, and the prompt-budget constraint
---

Room_Rules.md (repo root) is the user's brand prompt playbook. `loadRoomRulesGuidance()` in the shared interior-restyle pipeline re-reads it on every redesign request and extracts structured fields (Section 2 architecture clause, Section 5 Mood 2 "Warm + Collected" fragment — the brand default, capped Section 4 avoid-list), assembled per the Section 6 master template.

**Pipeline history:** Grounded SAM mask + FLUX Fill Dev inpainting produced choppy, cut-out-looking renders the user rejected. Per Room_Rules Section 1, real photo edits now use `black-forest-labs/flux-kontext-pro` (instruction-based edit, `input_image` + `aspect_ratio: "match_input_image"`, no mask) — cohesive, photorealistic, ~15s vs ~100s. Don't reintroduce mask-based inpainting for full-room restyles.

**Prompt budget:** FLUX T5 encoder ~512 tokens; keep the avoid-list capped and task-specific content early.

**How to apply:** if the user edits Room_Rules.md, no code change is needed — it's read per request and fails soft (empty string) when missing. Any new prompt inputs should also be placed before the rules guidance.

Related: shop-the-look authorization is either an authenticated owner (object ACL) or a short-lived HMAC token (SESSION_SECRET over storage key + expiry) issued alongside generated images — never accept arbitrary private storage keys for vision analysis, and rate-limit it (paid per call).

Vision analysis runs on Replicate-hosted `openai/gpt-4o-mini` (user chose their Replicate account over an OpenAI key). Replicate LLMs take `prompt`/`system_prompt`/`image_input` and stream output as an array of text chunks — join before JSON-parsing, and strip markdown fences.

## Extraction fragility (Aug 2026)
Room_Rules.md was restructured and section numbers shifted, which made number-based regex extraction inject raw template placeholders ([TASK] [INPUT IMAGE ROLES]…) into live prompts for some time.
**Rule:** extract guidance from the "Production prompt template" code block by named ALL-CAPS section headers (ARCHITECTURE LOCK, NEGATIVE CONSTRAINTS) and the Warm + Collected mood-table row; keep hardcoded fallbacks. Beware: with the `m` regex flag, `$` matches every line end — use `(?![\s\S])` for end-of-string.
