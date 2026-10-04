---
name: Customer complete-room selections
description: Recorded customer requirement for more than three products, optional placement preferences and layout suggestions
---

The customer flow must support more than three selected products so customers
can furnish a complete room. Placement preferences are optional; the flow
should provide automatic layout suggestions rather than require manual notes
for every item.

Customer conflict review is a guided, customer-only presentation of the existing
planner, not permission to relax it. Replacement choices require observed,
planner-accepted targets; other locations use the existing placement-note path.
Only an explicit “Don’t use this item” choice may exclude a selected product,
and that exclusion must be reversible without deleting original records or photos.

**Why:** The user requested friendly conflict resolution while explicitly
preserving saved projects, fit checks, product configurations and render protections.

**How to apply:** Revalidate choices through the existing arrangement workflow
before continuation. Keep the developer detail view and raw evidence intact;
verification must not invoke vision or paid rendering.

Product reference identity must survive exclusions without being renumbered.

**Why:** Excluding a middle selection can associate a later product with the
wrong saved photo if its identity is derived from its new active-list position.

**How to apply:** Carry original reference identity through active subsets,
frozen plans and previews; do not duplicate, delete or reorder original evidence.

Photo analysis is a required step before customer placement recommendations.
The user explicitly rejected generic role-based suggestions as the finished
North + Neighbor workflow. Recommendations must use observations from the
actual uploaded photograph, with uncertainty marked unknown and user-entered
measurements overriding visual estimates. Preserve architecture and camera
by default; architectural changes require an explicit, scoped user request.

If photo analysis fails, preserve the uploaded room, every selection,
preferences and measurements, and stop placement preparation until an
explicit retry. Generic placement suggestions are not an acceptable
fallback for this customer workflow.

With missing measurements, fit must remain estimated: do not invent room
dimensions or claim a particular rug size is verified. Product-specific
guidance belongs only with relevant selections. Keep technical prompt counts
and diagnostic payloads out of the main customer experience.

Every selected product must remain accounted for. Do not silently omit items,
drop their references, or quietly demote them to description-only rendering.
Do not promise fidelity or capacity beyond tested evidence.

**Why:** The user explicitly requested complete-room furnishing rather than
a three-product draft tool, while requiring product fidelity and honest
capacity limits.

Customer redesigns are replacement-aware: a selected furnishing may replace a
visible same-role item at its existing footprint, rather than needing an empty
zone. Movable sofas, rugs, window treatments and appropriate light fixtures are
replacement targets, not immutable architecture. Ambiguous replacement intent
requires customer review without dropping the selection.

**Why:** The user clarified that furnished-room redesigns must not treat every
existing object as a permanent obstruction. A seating zone is not automatically
the focal wall; evaluate visible TV/media evidence separately. Ceiling geometry
must remain unknown when the photograph does not clearly establish it.

**How to apply:** Keep raw observations immutable, derive replacement candidates
from observed IDs/roles, and preserve windows, ceiling structure, built-ins,
openings, camera and circulation when replacing functional furnishings.

Replacement roles must agree with object identity, not incidental objects
mentioned in location text or an unchecked provider role. Blankets, pillows,
art and baskets must not become targets for lighting, seating, rugs, curtains
or cabinetry. General cabinetry requires explicit compatible storage intent;
a media wall is not automatically a general storage assignment.

**Why:** The user reported a chandelier matched to a throw blanket on a
sectional and requires a semantic compatibility boundary before rendering.
They confirmed successful live room analysis and want planning corrections
to reuse that saved evidence, without paying for another analysis.

**How to apply:** Preserve the provider observations and measurements, reject
contradictory role evidence, enforce explicit compatibility for targets and
zones, and block incompatible saved proposals before preparation/execution.
Replan only on explicit customer action using the saved room analysis.

Detected ceiling lights are valid same-role replacement targets even when
reported as permanent fixture observations rather than ordinary furniture.
Replacement uses the observed existing connection; it never authorizes
relocating lighting or changing ceiling structure.

Removable accessories on replaced furniture leave with their parent object.
Blankets on a sectional, pillows on a sofa, and removable decor on a table
must not themselves prevent replacement. Association must be supported by
observed ownership/location, not merely shared zone membership. Fixed features,
unrelated furniture, and ambiguous accessory ownership still block.

**Why:** The user confirmed rug/cabinet planning improved but reported that a
detected central track light was missed and a sectional's blanket blocked its
replacement. They explicitly require fit-unverified measurement review instead
of accessory-based obstruction failures.

**How to apply:** Keep raw analysis immutable and compatibility strict. Clear
accessories only with an accepted parent replacement, including when evaluating
dependent products; a rejected parent must not clear its contents for others.

Saved-room planning regressions must reproduce the actual saved product metadata
and every relevant observation collection, not substitute cleaner categories
or a single-source inventory.

**Why:** A passing chandelier fixture used a specific category while the real
saved product had a broad retailer lamp label. The real track light also
appeared in two inventories. Both differences hid failures in mocked tests.
The user confirmed this diagnosis and requires specific compatible identity
to refine broad labels, with contradictory evidence remaining fail-closed.

**How to apply:** Verify the real saved evidence through an offline replan with
writes confined to memory before claiming its result is corrected. Keep raw
provider records immutable; deduplicate only confidently identified physical
objects and retain their source provenance.

For Cameron storage, the user intends the existing media/TV wall only. Replace
its cabinetry only when supported as movable, including an explicit homeowner
correction scoped to that exact observed cabinet. Otherwise keep customer
review; never substitute another wall. Preserve fixed
architecture, camera, circulation and the TV location by default.

**Why:** The user confirmed the corrected live rug, Lucca and Radley arrangement
and supplied a conditional Cameron placement intent, not authorization to
remove architectural cabinetry. A preferred location alone is not evidence
that the existing cabinetry can safely be removed.
They subsequently confirmed that this room's gray cabinetry is removable
furniture, not architecture, and explicitly authorized Cameron to replace it.

**How to apply:** Distinguish requested target location from an accepted
replacement assignment. Do not use customer intent to rewrite observation
provenance, confidence or fixed-feature classification.
Homeowner corrections must remain separate from the immutable visual evidence,
be reversible to permanent/unknown, and never apply to structural millwork,
walls, openings or unrelated features.

**How to apply:** Selection-storage capacity is not image-submission capacity.
Increasing saved selections does not authorize widening the renderer's budget.
Keep the full selection and optional
preferences separate from the frozen execution plan and reference budget.
Expose conflicts or unsupported capacity explicitly instead of dropping items.
Preserve exact catalog configuration, existing placement preferences, and
room/camera locks. Larger-reference strategies require measured validation
before being offered as supported rendering capacity. No additional rendering
or grading calls are authorized by this requirement or its offline implementation.