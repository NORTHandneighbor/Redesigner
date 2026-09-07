---
name: Room composition planning
description: Authority boundaries and evidence rules for the visual-composition stage between validated layout and image prompting.
---

RoomLayoutPlan remains authoritative for physical placement, fit, scale, orientation, protected areas, and circulation. RoomCompositionPlan may organize visual hierarchy, materials, styling, lighting, focal moments, negative space, preservation modes, and restrained supporting decor, but it may not restore or reposition a rejected catalog product.

**Why:** Physical safety and visual composition are different decisions. Mixing them lets aesthetic planning silently override deterministic fit validation.

**How to apply:** Run composition only after a validated layout and catalog selection. Validate rejected-product absence and treat layout zones as immutable constraints.

Every composition requirement is one of three discriminated classes: a shoppable catalog product, a physical non-shoppable designer filler, or a non-object spatial constraint. Designer fillers never enter Shop the Look, and spatial constraints must be phrased as preservation instructions rather than objects to add.

**Why:** Generic placeholder prose previously risked turning instructions such as “preserve open circulation” into invented decorative objects.

**How to apply:** Keep spatial constraints out of object collections. Require all designer fillers to identify physical, renderable objects and hard-code their shoppable state to false.

Existing function-critical movable items default to functional preservation, not exact identity. Exact means preserving the visible object; functional means preserving its use while allowing restyling or replacement; optional means retaining it only when it improves the design.

**Why:** Automatically freezing every useful object prevents meaningful redesigns and confuses preserving room function with preserving a specific visible item.

**How to apply:** Derive explicit preservation requirements before composition planning and reject any output that escalates a functional or optional item to exact.

The composition plan is persisted and logged before image generation but is not yet injected into the GPT Image prompt.

**Why:** Planner quality and stability must be evaluated independently before changing the image-generation contract.

**How to apply:** Use persisted plans and concise logs for evaluation. Modify the final prompt only in a separately approved phase.