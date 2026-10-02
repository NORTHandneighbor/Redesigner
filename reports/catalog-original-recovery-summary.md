# Catalog original-photo recovery

## Final verified catalog results

The newer verified catalog results supersede the earlier missing-photo counts.
The read-only report from October 2, 2026 at 00:28 UTC confirms:

- **23 current catalog products**, with **33 of 33 references available**.
- Every current product has a fully pixel-decoded original photo.
- **Zero missing or unverified current references; no further uploads needed.**
- All 33 verified originals were archived with byte hashes.
- **16 products are living-room eligible**; seven are excluded by room tags,
  not missing image bytes.
- Failed-job fingerprints remained unchanged, with no active jobs.

Current authoritative evidence:
`artifacts/api-server/recovery/catalog-originals/run-20261002T002749947Z-c97f40cd/report.json`
and the `living-room-eligibility.csv` in that same directory.

## Historical recovery evidence

The counts below describe the earlier October 1 storage checks, not current
catalog availability. Keep them as historical evidence only.

The latest failed fresh living-room request has 18 compatible catalog products,
with 18 primary and 12 extra stored references.

- **Restored:** 2 original primary photos (Ceramic Lamp Base Black and Burlap
  Tapered Lamp Shade Brown), at their existing catalog storage keys.
- **Still missing:** 28 references: 16 primary photos and all 12 extra photos.
- **Room source:** downloaded and fully pixel-decoded successfully.
- Across the entire catalog, 2 of 41 distinct stored references are available.

The two recovered files are retained original catalog downloads, not generated
experiment images. Their product UUID/file mapping is recorded in the existing
composite-authority experiment script; their bytes match its pre-existing
reference receipt. Both are 1200 × 1200 PNGs. Recovery did not transcode them,
replace product identities, or change catalog metadata. Read-back hashes match
the backup hashes exactly.

Frozen job reference URLs for those backups are empty, so canonical source-key
matching is **not** claimed. Recovery used the trusted product-bound original
backup, restoring that product's missing recorded primary reference.

No other original photos were found in local uploads/backups, visible Git
history, storage version listings, or soft-deleted object listings. Recorded
canonical storage references found in historical job snapshots point to the
already-checked configured namespace, not an alternate surviving original.
The initial version/soft-delete check found no matching originals. Version
listings after restoration include the two newly restored current objects;
these are not additional historical backups.

## Evidence

- Initial read-only storage preflight:
  `catalog-reference-preflight-2026-10-01T22-30-25-388Z-63dbc751.json`
- Actual restore and matching read-back hashes:
  `catalog-original-recovery-2026-10-01T22-34-54-696Z.json`
- Historical canonical provenance / backup inventory:
  `catalog-original-recovery-2026-10-01T22-36-21-455Z.json`
- Final read-only byte preflight:
  `catalog-reference-preflight-2026-10-01T22-36-31-410Z-b1de5616.json`
- Exact missing-original request manifest (28 rows):
  `catalog-reference-preflight-2026-10-01T22-36-31-410Z-b1de5616-missing-originals.csv`

## Code/test success (separate from asset availability)

- 37 focused tests passed across reference byte verification, metadata parsing,
  catalog upload/availability, guest retention, original recovery, read-only
  preflight, and create-only storage writes.
- API TypeScript check, build, and whitespace check passed.
- Recovery refuses mismatched product/key/hash evidence, refuses overwrites,
  checks full pixel decoding, and requires byte-identical post-write proof.
- A generation-match precondition prevents overwriting a concurrently created
  object; failed verification never deletes an existing catalog original.


## Accepted final scope

The user instructed finalization using the newer verified catalog results and
stated that no further uploads are needed. Recovery is therefore closed with
all 33 current references verified. This does not authorize live generation.

The earlier missing-original manifest remains historical evidence, not an outstanding
upload request. Do not use visually similar replacement photos, generated
substitutes, alternate products, or ambiguous retailer scraping.

## Safety and commands

No restyle job was changed, retried, or dispatched. No planning/image provider
was called. Live generation still requires separate explicit approval.

Run these from the workspace root:

```sh
pnpm --filter @workspace/api-server run preflight:catalog-references
pnpm --filter @workspace/api-server run recover:catalog-originals
```

Both commands are storage-only and default to read-only checks. The recovery
command's `--restore` flag explicitly enables the two proven backup restores.
It is not a general-purpose importer for arbitrary replacement files.

The API workflow was intentionally **not restarted** during storage-only work:
server startup automatically resumes pending generation work and performs a
provider health probe. Starting it would violate the no-provider-call boundary.
The standalone tools do not start the server or guest cleanup scheduler.
