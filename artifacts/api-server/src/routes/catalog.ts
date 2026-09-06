import { Router, type IRouter, type Request, type Response } from "express";
import { db, catalogItems } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { STYLE_ADDITIONS } from "../lib/interiorRestyle.js";
import { inspectProductUrl, ProductImportError } from "../lib/catalogImport.js";
import {
  PreviewCatalogProductImportBody,
  PreviewCatalogProductImportResponse,
  PreviewBulkCatalogProductImportBody,
  PreviewBulkCatalogProductImportResponse,
} from "@workspace/api-zod";
// Shared admin allowlist (also gates render review) — see lib/adminAccess.ts.
import { requireAdmin as requireCatalogAdmin } from "../lib/adminAccess.js";
import { backfillCatalogVisualAttributes } from "../lib/catalogCasting.js";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

export const DESIGN_DIRECTIONS = ["light-timeless", "warm-collected", "moody-cozy"] as const;
export const REFERENCE_IMAGE_PREFERENCES = ["auto", "primary", "three-quarter", "front", "side"] as const;

type CatalogRow = typeof catalogItems.$inferSelect;
type CatalogMetadata = Pick<
  CatalogRow,
  "designDirections" | "styles" | "styleTags" | "productSubcategory" | "referenceImagePreference"
>;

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
    retailer: row.retailer,
    brand: row.brand,
    shopUrl: row.shopUrl,
    imageStorageKey: row.imageStorageKey,
    imageUrl: await resolveImageUrl(row),
    externalImageUrls: parseStringArray(row.externalImageUrls),
    category: row.category,
    productSubcategory: row.productSubcategory,
    styleTags: parseStringArray(row.styleTags),
    referenceImagePreference: row.referenceImagePreference,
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
    diameterIn: row.diameterIn,
    dimensionsNote: row.dimensionsNote,
    availableVariants: parseStringArray(row.availableVariants),
    packagedWidthIn: row.packagedWidthIn,
    packagedDepthIn: row.packagedDepthIn,
    packagedHeightIn: row.packagedHeightIn,
    requiredFrontClearanceIn: row.requiredFrontClearanceIn,
    requiredSideClearanceIn: row.requiredSideClearanceIn,
    requiredBackClearanceIn: row.requiredBackClearanceIn,
    measurementSource: row.measurementSource,
    dimensionsVerifiedAt: row.dimensionsVerifiedAt?.toISOString() ?? null,
    notes: row.notes,
    visualAttributes: row.visualAttributes,
    createdAt: row.createdAt.toISOString(),
  };
}

function parseBody(
  body: unknown,
  existingMetadata?: CatalogMetadata,
): { ok: true; values: Record<string, unknown> } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const normalizeTag = (value: string) =>
    value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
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
  let styleTags = existingMetadata ? parseStringArray(existingMetadata.styleTags) : [];
  if (b.styleTags !== undefined) {
    if (!Array.isArray(b.styleTags) || b.styleTags.length > 20 ||
        b.styleTags.some((tag) => typeof tag !== "string")) {
      return { ok: false, error: "styleTags must contain at most 20 text values" };
    }
    styleTags = [...new Set((b.styleTags as string[]).map(normalizeTag).filter(Boolean))];
  }
  const normalizedSubcategory = normalizeTag(
    typeof b.productSubcategory === "string" && b.productSubcategory.trim()
      ? b.productSubcategory
      : existingMetadata?.productSubcategory ?? b.category as string,
  ) || "uncategorized";
  const referenceImagePreference = b.referenceImagePreference === undefined
    ? existingMetadata?.referenceImagePreference ?? "auto"
    : b.referenceImagePreference;
  if (
    typeof referenceImagePreference !== "string" ||
    !REFERENCE_IMAGE_PREFERENCES.includes(referenceImagePreference as never)
  ) {
    return {
      ok: false,
      error: `referenceImagePreference must be one of: ${REFERENCE_IMAGE_PREFERENCES.join(", ")}`,
    };
  }

  // Style and mood/design direction are independent axes. Validate only that
  // explicit style IDs exist; do not force styles into a mood bucket.
  if (b.styles !== undefined || b.designDirections !== undefined) {
    const unknown = styles.filter((s) => !STYLE_ADDITIONS[s]);
    if (unknown.length > 0) {
      return { ok: false, error: `Unknown styles: ${unknown.join(", ")}. Valid styles: ${Object.keys(STYLE_ADDITIONS).join(", ")}` };
    }
  }
  const numbers: Record<string, number | null> = {};
  for (const key of [
    "price",
    "widthIn",
    "depthIn",
    "heightIn",
    "diameterIn",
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
  for (const key of ["externalImageUrl"] as const) {
    const value = b[key];
    if (value !== undefined && value !== null && (typeof value !== "string" || !/^https?:\/\//i.test(value))) {
      return { ok: false, error: `${key} must be a valid http(s) URL` };
    }
  }
  let externalImageUrls: string[] = [];
  if (b.externalImageUrls !== undefined) {
    if (!Array.isArray(b.externalImageUrls) || b.externalImageUrls.length > 6 ||
        b.externalImageUrls.some((url) => typeof url !== "string" || !/^https?:\/\//i.test(url))) {
      return { ok: false, error: "externalImageUrls must contain at most 6 http(s) URLs" };
    }
    externalImageUrls = [...new Set(b.externalImageUrls as string[])];
  }
  let availableVariants: string[] = [];
  if (b.availableVariants !== undefined) {
    if (!Array.isArray(b.availableVariants) || b.availableVariants.length > 40 ||
        b.availableVariants.some((variant) => typeof variant !== "string")) {
      return { ok: false, error: "availableVariants must contain at most 40 text values" };
    }
    availableVariants = (b.availableVariants as string[]).map((variant) => variant.trim()).filter(Boolean);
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
      retailer: typeof b.retailer === "string" && b.retailer.trim() ? b.retailer.trim() : null,
      brand: typeof b.brand === "string" && b.brand.trim() ? b.brand.trim() : null,
      shopUrl: b.shopUrl,
      category: b.category,
      productSubcategory: normalizedSubcategory,
      styleTags: JSON.stringify(styleTags),
      referenceImagePreference,
      designDirections: JSON.stringify(designDirections),
      roomTypes: JSON.stringify(roomTypes),
      styles: JSON.stringify(styles),
      imageStorageKey: (b.imageStorageKey as string | null | undefined) ?? null,
      externalImageUrl: (b.externalImageUrl as string | null | undefined) ?? null,
      externalImageUrls: JSON.stringify(externalImageUrls),
      extraImageKeys: JSON.stringify(extraImageKeys),
      price: numbers.price,
      widthIn: numbers.widthIn,
      depthIn: numbers.depthIn,
      heightIn: numbers.heightIn,
      diameterIn: numbers.diameterIn,
      dimensionsNote: typeof b.dimensionsNote === "string" && b.dimensionsNote.trim()
        ? b.dimensionsNote.trim()
        : null,
      availableVariants: JSON.stringify(availableVariants),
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

/** POST /catalog/import-preview — inspect one URL without saving a catalog row. */
router.post("/catalog/import-preview", requireCatalogAdmin, async (req: Request, res: Response): Promise<void> => {
  const parsed = PreviewCatalogProductImportBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid public product URL." });
    return;
  }
  try {
    const draft = await inspectProductUrl(parsed.data.url);
    res.status(200).json(PreviewCatalogProductImportResponse.parse(draft));
  } catch (error) {
    if (error instanceof ProductImportError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    req.log.error({ err: error }, "Catalog product import preview failed");
    res.status(502).json({ error: "The retailer page could not be inspected." });
  }
});

/** POST /catalog/import-preview-bulk — inspect each URL into an independent review draft. */
router.post("/catalog/import-preview-bulk", requireCatalogAdmin, async (req: Request, res: Response): Promise<void> => {
  const parsed = PreviewBulkCatalogProductImportBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Paste between 1 and 20 valid product URLs." });
    return;
  }
  const urls = [...new Set(parsed.data.urls.map((url) => url.trim()))];
  const results: Array<{
    url: string;
    draft: Awaited<ReturnType<typeof inspectProductUrl>> | null;
    error: string | null;
  }> = new Array(urls.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < urls.length) {
      const index = nextIndex;
      nextIndex += 1;
      const url = urls[index];
      try {
        results[index] = { url, draft: await inspectProductUrl(url), error: null };
      } catch (error) {
        const message = error instanceof ProductImportError
          ? error.message
          : "The retailer page could not be inspected.";
        results[index] = { url, draft: null, error: message };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, urls.length) }, () => worker()));
  res.status(200).json(PreviewBulkCatalogProductImportResponse.parse(results));
});

/** Enrich uncached product photos before customer casting needs them. */
router.post(
  "/catalog/backfill-visual-attributes",
  requireCatalogAdmin,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await backfillCatalogVisualAttributes(req.log);
      res.status(200).json(result);
    } catch (error) {
      req.log.error({ err: error }, "Catalog visual-attribute backfill failed");
      res.status(503).json({ error: "Catalog visual enrichment is temporarily unavailable." });
    }
  },
);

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
