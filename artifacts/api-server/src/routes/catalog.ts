import { Router, type IRouter, type Request, type Response } from "express";
import { db, catalogItems } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { STYLE_DESIGN_DIRECTIONS } from "../lib/interiorRestyle.js";
// Shared admin allowlist (also gates render review) — see lib/adminAccess.ts.
import { requireAdmin as requireCatalogAdmin } from "../lib/adminAccess.js";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

export const DESIGN_DIRECTIONS = ["light-timeless", "warm-collected", "moody-cozy"] as const;

type CatalogRow = typeof catalogItems.$inferSelect;
type CatalogMetadata = Pick<CatalogRow, "designDirections" | "styles">;

/** Resolve the display image URL: signed uploaded object or external URL. */
async function resolveImageUrl(row: CatalogRow): Promise<string | null> {
  if (row.imageStorageKey) {
    try {
      return await objectStorageService.getSignedDownloadUrl(row.imageStorageKey);
    } catch {
      return null;
    }
  }
  return row.externalImageUrl ?? null;
}

/** Parse a JSON text column into a string array; malformed/legacy values become []. */
function parseStringArray(raw: string | null | undefined): string[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function toApi(row: CatalogRow) {
  return {
    id: row.id,
    name: row.name,
    shopUrl: row.shopUrl,
    imageStorageKey: row.imageStorageKey,
    imageUrl: await resolveImageUrl(row),
    category: row.category,
    designDirections: parseStringArray(row.designDirections),
    roomTypes: parseStringArray(row.roomTypes),
    styles: parseStringArray(row.styles),
    // Keys and URLs must stay positionally paired (the web UI zips them by
    // index), so a photo whose signing fails is dropped from BOTH arrays.
    ...(await (async () => {
      const pairs = (
        await Promise.all(
          parseStringArray(row.extraImageKeys).map(async (key) => {
            try {
              return { key, url: await objectStorageService.getSignedDownloadUrl(key) };
            } catch {
              return null;
            }
          }),
        )
      ).filter((p): p is { key: string; url: string } => p !== null);
      return {
        extraImageStorageKeys: pairs.map((p) => p.key),
        extraImageUrls: pairs.map((p) => p.url),
      };
    })()),
    price: row.price,
    widthIn: row.widthIn,
    depthIn: row.depthIn,
    heightIn: row.heightIn,
    packagedWidthIn: row.packagedWidthIn,
    packagedDepthIn: row.packagedDepthIn,
    packagedHeightIn: row.packagedHeightIn,
    requiredFrontClearanceIn: row.requiredFrontClearanceIn,
    requiredSideClearanceIn: row.requiredSideClearanceIn,
    requiredBackClearanceIn: row.requiredBackClearanceIn,
    measurementSource: row.measurementSource,
    dimensionsVerifiedAt: row.dimensionsVerifiedAt?.toISOString() ?? null,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
  };
}

function parseBody(
  body: unknown,
  existingMetadata?: CatalogMetadata,
): { ok: true; values: Record<string, unknown> } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!b.name || typeof b.name !== "string" || b.name.trim().length === 0) {
    return { ok: false, error: "name is required" };
  }
  if (!b.shopUrl || typeof b.shopUrl !== "string" || !/^https?:\/\//i.test(b.shopUrl)) {
    return { ok: false, error: "shopUrl must be a valid http(s) URL" };
  }
  if (!b.category || typeof b.category !== "string") {
    return { ok: false, error: "category is required" };
  }
  let designDirections: string[];
  if (b.designDirections === undefined) {
    designDirections = existingMetadata
      ? parseStringArray(existingMetadata.designDirections)
      : [...DESIGN_DIRECTIONS];
  } else {
    if (
      !Array.isArray(b.designDirections) ||
      b.designDirections.length === 0 ||
      b.designDirections.some((d) => typeof d !== "string" || !DESIGN_DIRECTIONS.includes(d as never))
    ) {
      return { ok: false, error: `designDirections must be a non-empty array of: ${DESIGN_DIRECTIONS.join(", ")}` };
    }
    designDirections = [...new Set(b.designDirections as string[])];
  }

  let roomTypes: string[] = [];
  if (b.roomTypes !== undefined) {
    if (!Array.isArray(b.roomTypes) || b.roomTypes.some((r) => typeof r !== "string")) {
      return { ok: false, error: "roomTypes must be an array of strings" };
    }
    roomTypes = b.roomTypes as string[];
  }
  let styles = existingMetadata ? parseStringArray(existingMetadata.styles) : [];
  if (b.styles !== undefined) {
    if (!Array.isArray(b.styles) || b.styles.some((s) => typeof s !== "string")) {
      return { ok: false, error: "styles must be an array of strings" };
    }
    styles = b.styles as string[];
  }

  // Existing metadata can be preserved as-is. Validate style alignment only
  // when this request explicitly changes styles or directions.
  if (b.styles !== undefined || b.designDirections !== undefined) {
    const unknown = styles.filter((s) => !STYLE_DESIGN_DIRECTIONS[s]);
    if (unknown.length > 0) {
      return { ok: false, error: `Unknown styles: ${unknown.join(", ")}. Valid styles: ${Object.keys(STYLE_DESIGN_DIRECTIONS).join(", ")}` };
    }
    const misaligned = styles.filter((s) => !designDirections.includes(STYLE_DESIGN_DIRECTIONS[s]));
    if (misaligned.length > 0) {
      return { ok: false, error: `Styles must belong to one of the selected design directions (${designDirections.join(", ")}); these don't: ${misaligned.join(", ")}` };
    }
  }
  const numbers: Record<string, number | null> = {};
  for (const key of [
    "price",
    "widthIn",
    "depthIn",
    "heightIn",
    "packagedWidthIn",
    "packagedDepthIn",
    "packagedHeightIn",
    "requiredFrontClearanceIn",
    "requiredSideClearanceIn",
    "requiredBackClearanceIn",
  ] as const) {
    const v = b[key];
    if (v === undefined || v === null) { numbers[key] = null; continue; }
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100000) {
      return { ok: false, error: `${key} must be a positive number` };
    }
    numbers[key] = v;
  }
  if (b.imageStorageKey !== undefined && b.imageStorageKey !== null && typeof b.imageStorageKey !== "string") {
    return { ok: false, error: "imageStorageKey must be a string" };
  }
  let extraImageKeys: string[] = [];
  if (b.extraImageStorageKeys !== undefined) {
    if (!Array.isArray(b.extraImageStorageKeys) || b.extraImageStorageKeys.some((k) => typeof k !== "string")) {
      return { ok: false, error: "extraImageStorageKeys must be an array of strings" };
    }
    if (b.extraImageStorageKeys.length > 6) {
      return { ok: false, error: "At most 6 additional images per product" };
    }
    extraImageKeys = b.extraImageStorageKeys as string[];
  }
  return {
    ok: true,
    values: {
      name: (b.name as string).trim(),
      shopUrl: b.shopUrl,
      category: b.category,
      designDirections: JSON.stringify(designDirections),
      roomTypes: JSON.stringify(roomTypes),
      styles: JSON.stringify(styles),
      imageStorageKey: (b.imageStorageKey as string | null | undefined) ?? null,
      extraImageKeys: JSON.stringify(extraImageKeys),
      price: numbers.price,
      widthIn: numbers.widthIn,
      depthIn: numbers.depthIn,
      heightIn: numbers.heightIn,
      packagedWidthIn: numbers.packagedWidthIn,
      packagedDepthIn: numbers.packagedDepthIn,
      packagedHeightIn: numbers.packagedHeightIn,
      requiredFrontClearanceIn: numbers.requiredFrontClearanceIn,
      requiredSideClearanceIn: numbers.requiredSideClearanceIn,
      requiredBackClearanceIn: numbers.requiredBackClearanceIn,
      measurementSource: typeof b.measurementSource === "string" && b.measurementSource.trim()
        ? b.measurementSource.trim()
        : null,
      dimensionsVerifiedAt: typeof b.dimensionsVerifiedAt === "string" && !Number.isNaN(Date.parse(b.dimensionsVerifiedAt))
        ? new Date(b.dimensionsVerifiedAt)
        : null,
      notes: typeof b.notes === "string" ? b.notes : null,
    },
  };
}

/** GET /catalog — all items, newest first. */
router.get("/catalog", async (_req: Request, res: Response) => {
  const rows = await db.select().from(catalogItems).orderBy(desc(catalogItems.createdAt));
  res.status(200).json(await Promise.all(rows.map(toApi)));
});

/** POST /catalog — add a product. */
router.post("/catalog", requireCatalogAdmin, async (req: Request, res: Response) => {
  const parsed = parseBody(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const [row] = await db.insert(catalogItems).values(parsed.values as typeof catalogItems.$inferInsert).returning();
  res.status(200).json(await toApi(row));
});

/** DELETE storage objects for a catalog item; failures are logged but not fatal. */
async function deleteCatalogStorageObjects(keys: string[]): Promise<void> {
  await Promise.all(
    keys.map(async (key) => {
      try {
        await objectStorageService.deleteObjectEntity(key);
      } catch (err) {
        console.error(`[catalog] Failed to delete storage object ${key}:`, err);
      }
    }),
  );
}

/** PUT /catalog/:id — update a product. */
router.put("/catalog/:id", requireCatalogAdmin, async (req: Request, res: Response) => {
  // Fetch the existing row so we can identify photos being removed.
  const [existing] = await db
    .select()
    .from(catalogItems)
    .where(eq(catalogItems.id, String(req.params.id)))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: "Catalog item not found" });
    return;
  }

  const parsed = parseBody(req.body, existing);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const [row] = await db
    .update(catalogItems)
    .set(parsed.values as Partial<typeof catalogItems.$inferInsert>)
    .where(eq(catalogItems.id, String(req.params.id)))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Catalog item not found" });
    return;
  }

  // Delete storage objects that are no longer referenced by the updated item.
  // Use a set-difference over ALL old keys vs ALL new keys so that a key
  // moving between the primary and extra-image roles is not mistakenly deleted.
  const oldAllKeys = new Set<string>();
  if (existing.imageStorageKey) oldAllKeys.add(existing.imageStorageKey);
  for (const key of parseStringArray(existing.extraImageKeys)) oldAllKeys.add(key);

  const newAllKeys = new Set<string>();
  const newImageKey = (parsed.values.imageStorageKey as string | null) ?? null;
  if (newImageKey) newAllKeys.add(newImageKey);
  for (const key of parseStringArray(parsed.values.extraImageKeys as string)) newAllKeys.add(key);

  const keysToDelete = [...oldAllKeys].filter((k) => !newAllKeys.has(k));
  if (keysToDelete.length > 0) {
    await deleteCatalogStorageObjects(keysToDelete);
  }

  res.status(200).json(await toApi(row));
});

/** DELETE /catalog/:id — remove a product. */
router.delete("/catalog/:id", requireCatalogAdmin, async (req: Request, res: Response) => {
  const [row] = await db.delete(catalogItems).where(eq(catalogItems.id, String(req.params.id))).returning();
  if (!row) {
    res.status(404).json({ error: "Catalog item not found" });
    return;
  }

  // Clean up all storage objects associated with this item (best effort).
  const keysToDelete: string[] = [];
  if (row.imageStorageKey) keysToDelete.push(row.imageStorageKey);
  keysToDelete.push(...parseStringArray(row.extraImageKeys));
  if (keysToDelete.length > 0) {
    await deleteCatalogStorageObjects(keysToDelete);
  }

  res.status(200).json({ ok: true });
});

export default router;
