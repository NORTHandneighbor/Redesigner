---
name: Typecheck contract for composite packages
description: Any typecheck of a package with project references must build the referenced declaration-only projects first.
---
Rule: never run a bare `tsc -p <pkg> --noEmit` against a package that has project references to declaration-emitting composite packages — build the references first (`tsc -b <refs>` or a `-b`-style build) or the check validates against stale/missing `dist/*.d.ts` and reports phantom errors.

**Why:** The API server's typecheck failed on main with "no exported member" / missing-property errors that did not exist in source — only in stale dist declarations, which are untracked and machine-local.

**How to apply:** Keep package `typecheck` scripts building their references first (as api-server's does), and follow the same pattern for any new package that references lib/db or lib/api-zod.
