---
name: Mobile redesign count
description: Product decision for how many AI redesigns a new mobile project should generate
---

New mobile projects should generate exactly one North + Neighbor rules-led redesign. Do not add extra stochastic concepts that reuse the same Room_Rules direction and catalog match. Multiple concepts are acceptable only if the product owner adopts a deliberate, server-owned variation policy derived from the rules.

**Why:** Identically directed concepts each run a separate paid multi-step generation chain but provide no intentional product difference, so a second stochastic output makes customers pay twice for nearly the same experience.

**How to apply:** Treat one client generation request and one presented result as the default for new mobile projects. Keep the existing multi-step catalog insertion and quality-control chain within that one redesign; retries after an explicit failure remain valid and should still target only that design.