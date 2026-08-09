---
name: Restyle prompt & Room_Rules integration
description: How brand rules from Room_Rules.md feed the FLUX Fill restyle prompt, and the prompt-budget constraint
---

Room_Rules.md (repo root) is the user's brand prompt playbook. `loadRoomRulesGuidance()` in the shared interior-restyle pipeline re-reads it on every redesign request and distills it (Section 2 architecture clause + brand summary + capped Section 4 avoid-list) into the prompt.

**Why distill instead of dumping the whole file:** FLUX Fill's T5 encoder has a ~512-token prompt window. Guidance is capped (~1100 chars, avoid-list max 12 items) and appended AFTER the style/room/dimensions text so task-specific content is never truncated.

**How to apply:** if the user edits Room_Rules.md, no code change is needed — it's read per request and fails soft (empty string) when missing. Any new prompt inputs should also be placed before the rules guidance.

Related: shop-the-look endpoint requires an HMAC token (SESSION_SECRET over the storage key) issued by the restyle response, so arbitrary private storage keys can't be sent to the vision model.

Vision analysis runs on Replicate-hosted `openai/gpt-4o-mini` (user chose their Replicate account over providing an OpenAI key; a `r8_` token was once mistakenly saved as OPENAI_API_KEY). Replicate LLMs take `prompt`/`system_prompt`/`image_input` and stream output as an array of text chunks — join before JSON-parsing, and strip markdown fences.
