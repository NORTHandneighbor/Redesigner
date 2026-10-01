# Original catalog-photo recovery

This command is separate from the running API. It never imports the server
entrypoint, mutates catalog/job rows, or invokes a planning/image provider.

The default command is a **read-only storage preflight**. It archives verified
original bytes into an immutable, unique workspace report directory. It does
not claim that missing files have been restored.

From the workspace root:

```sh
pnpm --filter @workspace/api-server exec tsc -p tsconfig.recovery.json --noEmit
pnpm --filter @workspace/api-server exec vitest run src/lib/catalogOriginalRecovery.test.ts
pnpm --filter @workspace/api-server exec esbuild scripts/recover-catalog-originals.ts \
  --bundle --platform=node --format=esm \
  --external:@google-cloud/storage --external:sharp \
  --alias:@workspace/db=../../lib/db/src/index.ts \
  --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
  --outfile=.local/recover-catalog-originals.mjs
cd artifacts/api-server
node .local/recover-catalog-originals.mjs
```

The database package's dependencies must be bundled from their owning
workspace rather than left as bare external imports: the API package does
not directly own `pg`. Native Sharp and the configured storage SDK stay
external. Do not install another database client or change storage credentials.

Use `--apply` only after a preflight finds trustworthy, identity-matched,
decodable original backups. It writes only a confirmed-missing original key
with a create-only storage precondition, checks the catalog link, then verifies
decoded SHA-256 readback. It never overwrites or deletes an existing object.

An upload checklist with missing references means **restoration is incomplete
and awaiting originals**, regardless of passing code tests. Do not dispatch
any redesign as part of recovery. Newly supplied originals require an explicit
product and primary/additional-photo mapping; do not infer ownership from
visual similarity.