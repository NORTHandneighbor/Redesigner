---
name: Catalog composition metadata
description: Defines the boundary between structured visual analysis and explicit catalog fields used for composition and image-reference selection.
---

Keep material, color, undertone, finish, formality, and visual weight in the
validated visual-attributes object. Keep normalized product subcategory,
composition-oriented style tags, and reference-image preference as explicit
catalog fields. Do not add another broad design-direction field.

**Why:** The visual traits are produced and validated as one coherent analysis
unit, while normalized taxonomy and reference policy need stable, independently
editable values for deterministic matching and image selection.

**How to apply:** Use normalized subcategory and concise style tags to improve
role matching and composition ranking. Use the explicit image preference only
to choose among available product photos. Preserve `auto` and empty-tag defaults
for legacy records, and keep legacy design-direction metadata out of new casts.