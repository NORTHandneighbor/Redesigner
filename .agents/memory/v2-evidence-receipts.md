---
name: V2 evidence and receipts
description: Durable rules for deterministic source-object validation and non-interfering V2 stage diagnostics.
---

Validate existing-object operations against action-scoped targets, not every noun in the sentence. Apply negation before evidence checks, use structured `fixed` status rather than object nouns, and honor explicit material and wall-location qualifiers. Canonical aliases must cover both schema enum labels and natural-language labels emitted from the same observation; descriptive modifiers such as “built-in” must not become extra required identities when a specific object identity is present.

**Why:** Whole-sentence matching confuses destination/context objects with operation targets, object names do not establish architectural authority, and loose qualifier matching can accept the wrong source feature.

**How to apply:** Canonicalize each coordinated target independently. Test schema camel-case values and likely plan-language variants as pairs. Treat destination/context phrases after “from” or “off” as outside the action target, and do not interpret decorative compounds such as “window-frame decor” as architecture. Fail closed when a structured source registry exists, but preserve explicit negation (including plain “no”) and distinguish movable objects from fixed architecture.

The single correction pass must choose exact-preserve objects from an enum of authoritative source labels, while code restores approved high-level direction fields after parsing the response.

**Why:** A full-plan correction can invent embellished names for real objects or rewrite valid creative direction while repairing an unrelated objective conflict.

**How to apply:** Build the correction-only label enum from verified observed objects and fixed/opening facts. Keep room type, design intent, functional requirements, transformation level, material/styling direction, negative direction, and whole-room assessment immutable; allow operational conflict fields to change.

Stage receipts are diagnostic-only, best-effort writes keyed by stage plus attempt; receipt storage failures must never change pipeline behavior. Persist terminal failure stage and code separately from validation state.

**Why:** Awaited diagnostic failures can corrupt successful work, repeated phases can overwrite earlier evidence, and replacing a valid validation record with a later internal failure destroys root-cause context.

**How to apply:** Record started and terminal states per attempt, preserve prior attempts across restart, separate QC from persistence, and leave valid validation evidence intact when a later stage fails.