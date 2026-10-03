---
name: Customer entry boundary
description: Fresh customer testing must not resume developer drafts or expose internal render evidence.
---

Customer test sessions start with an empty photo/product selection, independently
of any saved developer/admin draft. Retain the separate developer review surface.

**Why:** On 2026-10-03 the user said the evidence/review page is not the customer
starting point and requested a clean, mobile-friendly North + Neighbor flow.

**How to apply:** Keep customer state separate from developer state. A fresh
entry must ignore both old customer and developer drafts; after explicit saving,
refresh may resume that customer's current tab. Never delete developer records
to achieve a fresh customer screen.

Customer screens must exclude diagnostics, evidence downloads, receipts,
provider details, regression language and saved-draft debugging at every stage,
including errors. Analysis and paid creation remain explicit customer actions.

**Why:** These exclusions and no automatic generation were explicit requirements,
not a cosmetic preference for only the first screen.

**How to apply:** Check nested arrangement and post-render components as well
as the entry form; do not display raw service errors on the customer surface.

Optional customer product measurements inform placement without mutating
catalog data, selected identities, reference images or sectional topology.

**Why:** The requested customer flow includes product measurements, while exact
catalog fidelity and the working initial render path must remain intact.

**How to apply:** Blank dimensions retain catalog defaults; supplied dimensions
belong only to selected products and remain room-specific saved inputs.