---
name: Schema migration dual path
description: How this project records schema changes while using Replit-managed development and production schema application.
---

Apply schema changes to the development database with Drizzle schema push, and also record additive changes as the next numbered SQL file with a matching Drizzle journal entry.

**Why:** Replit Publish applies the development-to-production schema diff, but repository review and validation still expect the existing numbered migration history to describe new tables and columns.

**How to apply:** For future database changes, update the Drizzle schema, push it to development, add the next migration SQL and journal entry under the existing migration history, and rely on Publish—not startup DDL or a custom production script—to update production.