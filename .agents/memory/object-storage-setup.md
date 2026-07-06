---
name: Object storage setup
description: How object storage (GCS) is wired into the project — bucket, routes, schema, and mobile upload flow.
---

# Object Storage Setup

## Bucket
Provisioned via `setupObjectStorage()`. Secrets set: `DEFAULT_OBJECT_STORAGE_BUCKET_ID`, `PRIVATE_OBJECT_DIR`, `PUBLIC_OBJECT_SEARCH_PATHS`.

## Server files (artifacts/api-server/src/)
- `lib/objectStorage.ts` — ObjectStorageService wrapper (GCS, presigned URLs). Do NOT modify GCS client config — uses Replit sidecar auth.
- `lib/objectAcl.ts` — ACL policy framework (owner field + visibility).
- `routes/storage.ts` — `POST /storage/uploads/request-url` (requires JWT auth), `GET /storage/objects/*` (requires JWT + owner ACL check), `GET /storage/public-objects/*` (public).
- `routes/homeImages.ts` — `POST /home-images`, `GET /home-images`, `GET /home-images/:id` (all JWT-protected, owner-scoped).

## DB schema
`lib/db/src/schema/home-images.ts` — `homeImagesTable` (id, ownerId, storageKey, label, createdAt). Storage key format: `/objects/uploads/<uuid>`.

## OpenAPI naming rule
**Why:** orval auto-names Zod request-body schemas as `{operationId}Body`. If the OpenAPI component schema has the same name, there's a value/interface collision in `lib/api-zod/src/index.ts`. Fix: name component schemas differently from the operationId pattern (e.g. `UploadUrlRequest` not `RequestUploadUrlBody`).

## Mobile upload flow (artifacts/north-neighbor/)
1. `requestUploadUrl({name, size, contentType})` → presigned GCS URL + objectPath
2. `fetch(presignedUrl, { method: 'PUT', body: blob })` — direct to GCS, no auth header needed
3. `createHomeImage({ storageKey: objectPath })` → DB record
4. `setCurrentRoomImage(localUri, storageKey)` — context stores both

## Serve URL construction
`buildStorageUrl(storageKey)` in `artifacts/north-neighbor/hooks/useStorageUrl.ts`:
```
${API_BASE}/api/storage${storageKey}
```
e.g. storageKey `/objects/uploads/uuid` → `https://.../api/storage/objects/uploads/uuid`

## AppContext change
`setCurrentRoomImage(uri, storageKey)` now takes two params. `Project` has `roomStorageKey: string | null` alongside `roomImageUri`. Storage key saved to AsyncStorage under `@nn_projects_v2`.

## Library screen
`artifacts/north-neighbor/app/library.tsx` — grid of uploaded photos, uses `useQuery` + `getListHomeImagesQueryOptions()` (not `useListHomeImages` hook directly, to avoid queryKey type constraint).

**Why:** `useListHomeImages` options type requires full `UseQueryOptions` including `queryKey`; using `getListHomeImagesQueryOptions()` spread into `useQuery` avoids this.
