---
name: Human review gating for AI renders
description: How generated variants are gated by review status and the fail-closed rules that must hold.
---

**Policy:** every new AI render — account (variant row) or guest web (review record keyed on storage key) — starts `pending`. Its authorized creator can use Shop the Look immediately, regardless of review status. Saving, downloading, sharing, gallery/client-final use, and other export paths remain locked until approval. Images predating the gate (no record anywhere) stay approved.

**Why:** human review protects exported and client-facing AI output, but shopping the verified catalog products used in a redesign is intentionally useful before approval and must not be blocked with export actions.

**How to apply:** issue Shop the Look capability to the authorized creator as soon as a real generated render exists. Keep client save/download/share and client-facing display UI gated on approved status. Preserve durable review provenance and storage-key reuse protections; never use shopping access to infer export approval.
