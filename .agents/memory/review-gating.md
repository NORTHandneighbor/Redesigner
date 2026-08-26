---
name: Human review gating for AI renders
description: How generated variants are gated by review status and the fail-closed rules that must hold.
---

**Policy:** every new AI render — account (variant row) or guest web (review record keyed on storage key) — starts `pending` and cannot be shopped, saved, or shared until the admin allowlist approves it. Images predating the gate (no record anywhere) stay approved. Guest clients get a status-check capability, never a shop capability, until approval.

**Why:** human review of AI output is a product requirement; any generation path that skips it (guest web, duplicate rows reusing a storage key, client-side export buttons) is a gate bypass.

**How to apply:** when adding a new generation or export path, wire it into the review model and fail closed — check ALL records for a storage key, reject storage-key reuse across variants, and gate client share/save UI on approved status. Do not trust a client-declared variant type to choose the gate: every saved variant needs durable review provenance.
