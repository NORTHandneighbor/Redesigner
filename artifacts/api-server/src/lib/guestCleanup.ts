import { catalogReferenceStorageKeys } from "./catalogImageMetadata.js";
import { db, usersTable, homeImagesTable, homeImageVariantsTable, catalogItems, restyleJobsTable } from "@workspace/db";
import { eq, isNotNull } from "drizzle-orm";
import { ObjectStorageService } from "./objectStorage";
import { logger } from "./logger";

/**
 * Lifecycle cleanup for anonymous guest images.
 *
 * Anonymous uploads and restyle outputs live under the private object dir as
 * /objects/uploads/<uuid> with no DB row. Objects referenced by an account
 * (home images, variants, profile photos, catalog items) must be kept;
 * everything else older than the TTL is deleted to stop unbounded storage
 * growth from the public web-studio and mobile guest flows.
 */

/** Objects not attached to an account are deleted after this long. */
export const GUEST_OBJECT_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours
/** How often the sweep runs. */
export const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // hourly

const storage = new ObjectStorageService();

/**
 * Collect every storage key that must be preserved:
 * - home images and variants, joined through to a live owning user account
 *   (FKs cascade on delete, but the joins make the ownership requirement
 *   explicit and robust against future schema/FK changes);
 * - profile photos (live on the users row itself);
 * - catalog item images — app-level product data managed by the store
 *   catalog, not guest uploads, so they are never TTL-deleted.
 */
async function collectReferencedKeys(): Promise<Set<string>> {
  const [images, variants, profiles, catalog, savedSources, savedOutputs, savedThumbnails] = await Promise.all([
    db
      .select({ key: homeImagesTable.storageKey })
      .from(homeImagesTable)
      .innerJoin(usersTable, eq(homeImagesTable.ownerId, usersTable.id)),
    db
      .select({ key: homeImageVariantsTable.storageKey })
      .from(homeImageVariantsTable)
      .innerJoin(homeImagesTable, eq(homeImageVariantsTable.parentId, homeImagesTable.id))
      .innerJoin(usersTable, eq(homeImagesTable.ownerId, usersTable.id)),
    db
      .select({ key: usersTable.profilePhotoKey })
      .from(usersTable)
      .where(isNotNull(usersTable.profilePhotoKey)),
    db
      .select({ imageStorageKey: catalogItems.imageStorageKey, extraImageKeys: catalogItems.extraImageKeys })
      .from(catalogItems),
    db
      .select({ key: restyleJobsTable.sourceStorageKey })
      .from(restyleJobsTable)
      .where(isNotNull(restyleJobsTable.libraryToken)),
    db
      .select({ key: restyleJobsTable.outputStorageKey })
      .from(restyleJobsTable)
      .where(isNotNull(restyleJobsTable.libraryToken)),
    db
      .select({ key: restyleJobsTable.outputThumbnailStorageKey })
      .from(restyleJobsTable)
      .where(isNotNull(restyleJobsTable.libraryToken)),
  ]);

  const keys = new Set<string>();
  for (const rows of [images, variants, profiles, savedSources, savedOutputs, savedThumbnails]) {
    for (const row of rows) {
      if (row.key) keys.add(row.key);
    }
  }
  for (const row of catalog) {
    for (const key of catalogReferenceStorageKeys(row)) keys.add(key);
  }
  return keys;
}

/**
 * Run one cleanup sweep. Returns counts for logging/testing.
 * Exported separately from the scheduler so it can be invoked manually.
 */
export async function sweepGuestObjects(now = Date.now()): Promise<{
  scanned: number;
  deleted: number;
  kept: number;
  errors: number;
}> {
  const referenced = await collectReferencedKeys();
  const objects = await storage.listUploadObjects();

  let deleted = 0;
  let errors = 0;

  for (const obj of objects) {
    const age = now - obj.createdAt.getTime();
    if (age < GUEST_OBJECT_TTL_MS) continue;
    if (referenced.has(obj.storageKey)) continue;

    try {
      await obj.file.delete();
      deleted++;
    } catch (err) {
      errors++;
      logger.warn({ err, storageKey: obj.storageKey }, "Failed to delete expired guest object");
    }
  }

  return {
    scanned: objects.length,
    deleted,
    kept: objects.length - deleted - errors,
    errors,
  };
}

let cleanupTimer: NodeJS.Timeout | null = null;

/** Start the periodic sweep. Safe to call once at server startup. */
export function startGuestObjectCleanup(): void {
  if (cleanupTimer) return;

  const run = async () => {
    try {
      const result = await sweepGuestObjects();
      if (result.deleted > 0 || result.errors > 0) {
        logger.info(result, "Guest object cleanup sweep complete");
      }
    } catch (err) {
      logger.error({ err }, "Guest object cleanup sweep failed");
    }
  };

  // First sweep shortly after boot, then hourly.
  setTimeout(run, 60_000).unref();
  cleanupTimer = setInterval(run, CLEANUP_INTERVAL_MS);
  cleanupTimer.unref();
}
