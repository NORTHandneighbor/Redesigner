---
name: Customer complete-room selections
description: Recorded customer requirement for more than three products, optional placement preferences and layout suggestions
---

The customer flow must support more than three selected products so customers
can furnish a complete room. Placement preferences are optional; the flow
should provide automatic layout suggestions rather than require manual notes
for every item.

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

**How to apply:** Selection-storage capacity is not image-submission capacity.
Increasing saved selections does not authorize widening the renderer's budget.
Keep the full selection and optional
preferences separate from the frozen execution plan and reference budget.
Expose conflicts or unsupported capacity explicitly instead of dropping items.
Preserve exact catalog configuration, existing placement preferences, and
room/camera locks. Larger-reference strategies require measured validation
before being offered as supported rendering capacity. No additional rendering
or grading calls are authorized by this requirement or its offline implementation.