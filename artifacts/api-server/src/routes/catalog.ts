import { Router, type IRouter, type Request, type Response } from "express";
import { db, catalogItems } from "@workspace/db";
import { eq, desc, and, sql, isNull } from "drizzle-orm";
import { STYLE_ADDITIONS } from "../lib/interiorRestyle.js";
import { inspectProductUrl, ProductImportError } from "../lib/catalogImport.js";
import {
  PreviewCatalogProductImportBody,
  PreviewCatalogProductImportResponse,
  PreviewBulkCatalogProductImportBody,
  PreviewBulkCatalogProductImportResponse,
  CreateCatalogItemBody,
} from "@workspace/api-zod";
// Shared admin allowlist (also gates render review) — see lib/adminAccess.ts.
import { requireAdmin as requireCatalogAdmin } from "../lib/adminAccess.js";
import { classifyProduct } from "@workspace/catalog-browser";
import { backfillCatalogVisualAttributes } from "../lib/catalogCasting.js";
import multer from "multer";
import { parseCatalogImageStrings } from "../lib/catalogImageMetadata.js";
import {
  CatalogImageError, CATALOG_IMAGE_MAX_BYTES, inspectCatalogImages,
  uploadCatalogImage, verifyUploadedCatalogImage, validateCatalogImageOwnership,
} from "../lib/catalogImageWorkflow.js";

const router: IRouter = Router();

export const DESIGN_DIRECTIONS = ["light-timeless", "warm-collected", "moody-cozy"] as const;
export const REFERENCE_IMAGE_PREFERENCES = ["auto", "primary", "three-quarter", "front", "side"] as const;

type CatalogRow = typeof catalogItems.$inferSelect;
type CatalogMetadata = Pick<
  CatalogRow,
  "designDirections" | "styles" | "styleTags" | "productSubcategory" | "referenceImagePreference" |
  "imageStorageKey" | "extraImageKeys" | "externalImageUrl" | "externalImageUrls" | "importMetadata"
>;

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
  const images = await inspectCatalogImages(row);
  return {
    id: row.id,
    name: row.name,
    retailer: row.retailer,
    brand: row.brand,
    shopUrl: row.shopUrl,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    importMetadata: row.importMetadata ?? null,
    imageStorageKey: row.imageStorageKey,
    externalImageUrl: row.externalImageUrl,
    ...images,
    externalImageUrls: parseStringArray(row.externalImageUrls),
    category: row.category,
    productSubcategory: row.productSubcategory,
    ...classifyProduct(row),
    styleTags: parseStringArray(row.styleTags),
    referenceImagePreference: row.referenceImagePreference,
    designDirections: parseStringArray(row.designDirections),
    roomTypes: parseStringArray(row.roomTypes),
    styles: parseStringArray(row.styles),
    // Keep missing reference identities visible, with aligned null preview URLs.
    extraImageStorageKeys: parseCatalogImageStrings(row.extraImageKeys),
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
  const metadataResult = CreateCatalogItemBody.shape.importMetadata.safeParse(b.importMetadata);
  if (!metadataResult.success) return { ok: false, error: "Check the imported variant details and source URLs." };
  const importMetadata = b.importMetadata === undefined ? existingMetadata?.importMetadata ?? null : metadataResult.data ?? null;
  const oldOriginal = existingMetadata?.importMetadata && typeof existingMetadata.importMetadata === "object"
    ? (existingMetadata.importMetadata as Record<string, unknown>).originalUrl : undefined;
  if (typeof oldOriginal === "string" &&
      (!importMetadata || (importMetadata as Record<string, unknown>).originalUrl !== oldOriginal)) {
    return { ok: false, error: "The original affiliate import URL cannot be changed or removed." };
  }
  return {
    ok: true,
    values: {
      importMetadata,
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
      imageStorageKey: b.imageStorageKey === undefined ? existingMetadata?.imageStorageKey ?? null : b.imageStorageKey as string | null,
      externalImageUrl: b.externalImageUrl === undefined ? existingMetadata?.externalImageUrl ?? null : b.externalImageUrl as string | null,
      externalImageUrls: b.externalImageUrls === undefined ? existingMetadata?.externalImageUrls ?? "[]" : JSON.stringify(externalImageUrls),
      extraImageKeys: b.extraImageStorageKeys === undefined ? existingMetadata?.extraImageKeys ?? "[]" : JSON.stringify(extraImageKeys),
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

/** GET /catalog — active customer products, newest first. */
router.get("/catalog", async (_req: Request, res: Response) => {
  const rows = await db.select().from(catalogItems).where(isNull(catalogItems.archivedAt)).orderBy(desc(catalogItems.createdAt));
  res.status(200).json(await Promise.all(rows.map(toApi)));
});

/** Internal listing includes archived products, and never trusts client-side roles. */
router.get("/catalog/admin", requireCatalogAdmin, async (_req: Request, res: Response) => {
  const rows = await db.select().from(catalogItems).orderBy(desc(catalogItems.createdAt));
  res.status(200).json(await Promise.all(rows.map(toApi)));
});

router.post("/catalog/:id/archive", requireCatalogAdmin, async (req: Request, res: Response) => {
  if (typeof req.body?.archived !== "boolean") {
    res.status(400).json({ error: "Specify whether to archive or restore this product." });
    return;
  }
  const [row] = await db.update(catalogItems)
    .set({ archivedAt: req.body.archived ? new Date() : null })
    .where(eq(catalogItems.id, String(req.params.id))).returning();
  if (!row) {
    res.status(404).json({ error: "Catalog item not found" });
    return;
  }
  res.status(200).json(await toApi(row));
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
const catalogUpload = multer({
  storage: multer.memoryStorage(), limits: { fileSize: CATALOG_IMAGE_MAX_BYTES, files: 1, fields: 1 },
}).single("file");
router.post("/catalog/images/upload", requireCatalogAdmin, (req: Request, res: Response) => {
  catalogUpload(req, res, async error => {
    if (error) {
      res.status(413).json({ error: "Catalog upload must contain one image of at most 12 MB." });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: "No image file provided (field name must be 'file')." });
      return;
    }
    const productId = req.body.productId;
    if (productId !== undefined && (typeof productId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId))) {
      res.status(400).json({ error: "Invalid product identity." });
      return;
    }
    try {
      await verifyUploadedCatalogImage(req.file.buffer);
      res.json(await uploadCatalogImage(req.file.buffer, productId));
    } catch (error) {
      imageErrorResponse(res, error);
    }
  });
});

function imageErrorResponse(res: Response, error: unknown) {
  if (error instanceof CatalogImageError) {
    res.status(error.status).json({ error: error.message, imageErrors: error.imageErrors });
  } else {
    res.status(422).json({ error: "Catalog image could not be verified. Upload the original image again." });
  }
}

async function verifyForSave(row: Parameters<typeof inspectCatalogImages>[0]) {
  const result = await inspectCatalogImages(row);
  if (result.imageVerification.status === "failed") {
    throw new CatalogImageError(422, "Product photos could not be verified; this product was not saved.",
      result.imageVerification.errors);
  }
}

router.post("/catalog", requireCatalogAdmin, async (req: Request, res: Response) => {
  const parsed = parseBody(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  try {
    const values = parsed.values as typeof catalogItems.$inferInsert;
    const owner = validateCatalogImageOwnership(values);
    await verifyForSave(values);
    if (owner) {
      const [existing] = await db.select().from(catalogItems).where(eq(catalogItems.id, owner)).limit(1);
      if (existing) {
        res.status(409).json({ error: "This image belongs to an existing product. Edit that product instead." });
        return;
      }
    }
    const [row] = await db.insert(catalogItems).values({ ...values, ...(owner ? { id: owner } : {}) }).returning();
    res.status(200).json(await toApi(row));
  } catch (error) {
    if (error instanceof CatalogImageError) imageErrorResponse(res, error);
    else {
      req.log.error({ err: error }, "Catalog product save failed");
      res.status(503).json({ error: "Product could not be saved. Uploaded photos remain available; please try saving again." });
    }
  }
});

/** Reject reference changes from a stale concurrent editor atomically. */
export function catalogImageVersionCondition(
  existing: Pick<CatalogRow, "id" | "imageStorageKey" | "extraImageKeys" | "externalImageUrl" | "externalImageUrls">,
) {
  return and(
    eq(catalogItems.id, existing.id),
    sql`${catalogItems.imageStorageKey} IS NOT DISTINCT FROM ${existing.imageStorageKey}`,
    sql`${catalogItems.extraImageKeys} IS NOT DISTINCT FROM ${existing.extraImageKeys}`,
    sql`${catalogItems.externalImageUrl} IS NOT DISTINCT FROM ${existing.externalImageUrl}`,
    sql`${catalogItems.externalImageUrls} IS NOT DISTINCT FROM ${existing.externalImageUrls}`,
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

  try {
    const values = parsed.values as Partial<typeof catalogItems.$inferInsert>;
    validateCatalogImageOwnership(values, String(req.params.id), existing);
    await verifyForSave(values);
  } catch (error) {
    imageErrorResponse(res, error);
    return;
  }

  let row: CatalogRow | undefined;
  try {
    [row] = await db.update(catalogItems)
      .set(parsed.values as Partial<typeof catalogItems.$inferInsert>)
      .where(catalogImageVersionCondition(existing)).returning();
  } catch (error) {
    req.log.error({ err: error }, "Catalog product update failed");
    res.status(503).json({ error: "Product could not be saved. Its previous photos are unchanged; please try saving again." });
    return;
  }
  if (!row) {
    res.status(409).json({ error: "Product photos changed while you were saving. Reopen the product and review its current photos." });
    return;
  }

  // Keep physical originals: another product/owning record or in-flight reader
  // may still use them. Catalog files need separate reference-aware retention,
  // not eager deletion inside a catalog mutation.

  res.status(200).json(await toApi(row));
});

/** DELETE /catalog/:id — remove a product. */
router.delete("/catalog/:id", requireCatalogAdmin, async (req: Request, res: Response) => {
  const [row] = await db.delete(catalogItems).where(eq(catalogItems.id, String(req.params.id))).returning();
  if (!row) {
    res.status(404).json({ error: "Catalog item not found" });
    return;
  }

  // Removing a product does not delete originals used by another owning record.

  res.status(200).json({ ok: true });
});

export default router;
