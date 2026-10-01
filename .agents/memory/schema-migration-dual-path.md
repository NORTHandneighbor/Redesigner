---
name: Schema migration dual path
description: How this project records schema changes while using Replit-managed development and production schema application.
---

Apply schema changes to the development database with Drizzle schema push, and also record additive changes as the next numbered SQL file with a matching Drizzle journal entry.

**Why:** Replit Publish applies the development-to-production schema diff, but repository review and validation still expect the existing numbered migration history to describe new tables and columns.

**How to apply:** For future database changes, update the Drizzle schema, push it to development, add the next migration SQL and journal entry under the existing migration history, and rely on Publish—not startup DDL or a custom production script—to update production.

Migration journal indexes must be unique and contiguous. Column renames must be recorded as direct, top-level `RENAME COLUMN` migrations, never modeled as add-new/drop-old or hidden inside procedural wrappers.

**Why:** Duplicate journal indexes fail preview migration validation, while add/drop interpretation can create an empty duplicate and discard the original column's values.

**How to apply:** Before publishing, validate journal ordering and test the rename transactionally with row/value counts unchanged. Preview validation must be able to inspect the DDL directly; resolve ambiguous schemas before creating the migration rather than with a `DO` block.

Verify live CHECK constraint expressions after schema push; a successful push can leave an existing named CHECK expression unchanged.

**Why:** Widening an allowed pipeline-policy set reported successful schema application while the database still enforced the old set. New-policy inserts would have failed despite a matching TypeScript schema.

**How to apply:** Inspect the live constraint definition, not just the push exit status. If it did not change, apply the recorded constraint-only migration transactionally to development; avoid row rewrites or startup DDL, and keep production schema application in the publish workflow.