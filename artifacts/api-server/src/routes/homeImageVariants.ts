import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { db, homeImagesTable, homeImageVariantsTable } from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { CreateHomeImageVariantBody, RenameHomeImageVariantBody, SetHomeImageVariantOrderBody } from "@workspace/api-zod";
import {
  callInteriorDesign,
  selectInsertionProducts,
  buildRestylePrompt,
  parseRoomDimensions,
  ROOM_LABELS,
  STYLE_ADDITIONS,
  type RoomDimensions,
  type CatalogPromptItem,
  designDirectionForStyle,
  ProviderError,
} from "../lib/interiorRestyle.js";
import { shopTokenFor } from "../lib/shopToken.js";
import { matchCatalogItems, CatalogUnavailableError } from "../lib/catalogMatch.js";
import { recordGeneratedImageProducts } from "../lib/generatedImageProducts.js";

/**
 * Attach a shop-the-look token to a variant record when its storage key is a
 * real generated object (mock/placeholder keys can't be analyzed).
 */
function withShopToken<T extends { storageKey: string }>(variant: T): T & { shopToken?: string } {
  if (variant.storageKey.startsWith("mock/")) return variant;
  try {
    return { ...variant, shopToken: shopTokenFor(variant.storageKey) };
  } catch {
    return variant;
  }
}

// ---------------------------------------------------------------------------
// Prompt helpers
// ---------------------------------------------------------------------------

/** Map a human-readable style label (e.g. "Warm Minimal") to a STYLE_ADDITIONS id. */
function styleIdFromLabel(styleLabel?: string): string | undefined {
  if (!styleLabel) return undefined;
  const slug = styleLabel.trim().toLowerCase().replace(/\s+/g, "-");
  return STYLE_ADDITIONS[slug] ? slug : undefined;
}

/**
 * Build the photo-edit prompt for a mobile restyle.
 * Uses the same style vocabulary as the web pipeline, adds the per-concept
 * variation flavor, and reflects the actual room type when provided
 * (falling back to a neutral "room" instead of hardcoding "living room").
 */
async function buildMobileRestylePrompt(
  imageKey: string,
  styleLabel?: string,
  styleId?: string,
  roomType?: string,
  dimensions?: RoomDimensions,
): Promise<{ prompt: string; resolvedStyleId: string; matchedItems: CatalogPromptItem[] }> {
  const resolvedStyleId = (styleId && STYLE_ADDITIONS[styleId] ? styleId : undefined)
    ?? styleIdFromLabel(styleLabel);

  // Redesigns furnish exclusively from the product catalog, and catalog
  // matching needs a recognized style — reject unknown styles rather than
  // fall back to a generic invented-furniture prompt.
  if (!resolvedStyleId) {
    throw new UnknownStyleError(styleId ?? styleLabel);
  }

  const variation =
    imageKey === "concept2"
      ? " Emphasize organic materials, natural textures, an earthy palette, and biophilic touches."
      : " Emphasize clean lines, warm neutrals, a cozy atmosphere, linen and wood.";

  const matchedItems = await matchCatalogItems(roomType ?? "room", designDirectionForStyle(resolvedStyleId), resolvedStyleId);
  if (matchedItems.length === 0) {
    throw new EmptyCatalogError();
  }
  return {
    prompt: buildRestylePrompt(resolvedStyleId, roomType ?? "room", dimensions, matchedItems) + variation,
    resolvedStyleId,
    matchedItems,
  };
}

class UnknownStyleError extends Error {
  constructor(style?: string) {
    super(`Unknown style${style ? ` "${style}"` : ""}. Valid styles: ${Object.keys(STYLE_ADDITIONS).join(", ")}`);
    this.name = "UnknownStyleError";
  }
}

class EmptyCatalogError extends Error {
  constructor() {
    super("The product catalog is empty, so a redesign can't be generated. Please add products to the catalog first.");
    this.name = "EmptyCatalogError";
  }
}

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

/**
 * Shared helper: verify the parent home image exists and belongs to the caller.
 * Returns the image or null if not found/forbidden.
 */
async function getOwnedParent(
  rawId: string | string[],
  userId: string,
  res: Response
) {
  const parentId = Array.isArray(rawId) ? rawId[0] : rawId;
  const [image] = await db
    .select()
    .from(homeImagesTable)
    .where(eq(homeImagesTable.id, parentId))
    .limit(1);

  if (!image) {
    res.status(404).json({ error: "Parent image not found" });
    return null;
  }
  if (image.ownerId !== userId) {
    res.status(403).json({ error: "Forbidden" });
    return null;
  }
  return image;
}

/**
 * POST /home-images/:id/restyle
 * Generate an AI-restyled image via Replicate, upload to object storage,
 * create a variant record, and return it. Long-running (~30–90 s).
 */
router.post(
  "/home-images/:id/restyle",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

    const { imageKey, styleLabel, styleId, roomType, label, dimensions } = req.body as {
      imageKey?: string;
      styleLabel?: string;
      styleId?: string;
      roomType?: string;
      label?: string;
      dimensions?: unknown;
    };

    if (!imageKey) {
      res.status(400).json({ error: "imageKey is required" });
      return;
    }

    const parsedDims = parseRoomDimensions(dimensions);
    if (!parsedDims.ok) {
      res.status(400).json({ error: parsedDims.error });
      return;
    }

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      if (!parent.storageKey || parent.storageKey.startsWith("mock/")) {
        res.status(422).json({ error: "Parent image has not been uploaded yet" });
        return;
      }

      // Get a signed download URL so Replicate can fetch the source image
      // Long TTL: the sequential product-insertion chain can run for several minutes.
      const sourceUrl = await objectStorageService.getSignedDownloadUrl(parent.storageKey, 3600);

      // Validate optional roomType against the known room list; reject typos
      // rather than silently generating against a generic "room".
      if (roomType !== undefined && !ROOM_LABELS[roomType]) {
        res.status(400).json({ error: `Unknown roomType "${roomType}". Valid values: ${Object.keys(ROOM_LABELS).join(", ")}` });
        return;
      }

      let prompt;
      let resolvedStyleId: string;
      let matchedItems: CatalogPromptItem[];
      try {
        ({ prompt, resolvedStyleId, matchedItems } = await buildMobileRestylePrompt(imageKey, styleLabel, styleId, roomType, parsedDims.dims));
      } catch (err) {
        if (err instanceof UnknownStyleError) {
          res.status(400).json({ error: err.message });
          return;
        }
        if (err instanceof EmptyCatalogError) {
          res.status(409).json({ error: err.message });
          return;
        }
        if (err instanceof CatalogUnavailableError) {
          res.status(503).json({ error: "The product catalog is temporarily unavailable. Please try again in a moment." });
          return;
        }
        throw err;
      }

      req.log.info(
        { parentId, imageKey, styleLabel, styleId, roomType, dimensions: parsedDims.dims },
        "Starting Kontext-based restyle",
      );

      // Run the shared Kontext photo-edit pipeline. Walls, floors,
      // ceilings, and windows keep the original photo's pixels.
      const imageBuffer = await callInteriorDesign(sourceUrl, prompt, req.log, { products: matchedItems, styleId: resolvedStyleId, roomType });
      const contentType = "image/jpeg";

      // Upload to our object storage
      const storageKey = await objectStorageService.uploadBuffer(imageBuffer, contentType);

      // Set ACL so the owner can access it
      try {
        await objectStorageService.trySetObjectEntityAclPolicy(storageKey, {
          owner: userId,
          visibility: "private",
        });
      } catch (err) {
        req.log.warn({ err }, "Could not set ACL on restyle object");
      }

      // Record which catalog products furnished this image so Shop This Look
      // can link to the actual items. Best effort.
      try {
        // Record only the products actually inserted on the photo-guided path.
        const inserted = selectInsertionProducts(matchedItems);
        await recordGeneratedImageProducts(storageKey, inserted.length > 0 ? inserted : matchedItems);
      } catch (err) {
        req.log.warn({ err, storageKey }, "Could not record generated-image products");
      }

      // Persist variant record
      const [variant] = await db
        .insert(homeImageVariantsTable)
        .values({
          parentId,
          storageKey,
          kind: "restyle",
          label: label ?? null,
        })
        .returning();

      req.log.info({ variantId: variant.id, storageKey }, "Restyle variant created");
      res.status(201).json(withShopToken(variant));
    } catch (error) {
      req.log.error({ err: error }, "Error generating restyle variant");
      if (error instanceof ProviderError) {
        res.status(502).json({ error: error.userMessage });
        return;
      }
      res.status(500).json({ error: "Failed to generate restyle — please try again." });
    }
  }
);

/**
 * POST /home-images/:id/variants
 * Save a modified version of a home image as a new variant.
 * The original image is never modified.
 */
router.post(
  "/home-images/:id/variants",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

    const parsed = CreateHomeImageVariantBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Missing or invalid fields" });
      return;
    }

    const { storageKey, kind = "restyle", label } = parsed.data;

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      // Set ACL on the variant object — scoped to the same owner as the parent
      try {
        await objectStorageService.trySetObjectEntityAclPolicy(storageKey, {
          owner: userId,
          visibility: "private",
        });
      } catch (err) {
        req.log.warn({ err }, "Could not set ACL on variant object");
      }

      const [variant] = await db
        .insert(homeImageVariantsTable)
        .values({ parentId, storageKey, kind, label: label ?? null })
        .returning();

      res.status(201).json(variant);
    } catch (error) {
      req.log.error({ err: error }, "Error creating home image variant");
      res.status(500).json({ error: "Failed to save variant" });
    }
  }
);

/**
 * PATCH /home-images/:id/variants/:variantId
 * Rename a single variant. Only the owner of the parent image may do this.
 */
router.patch(
  "/home-images/:id/variants/:variantId",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const variantId = Array.isArray(req.params.variantId)
      ? req.params.variantId[0]
      : req.params.variantId;

    const parsed = RenameHomeImageVariantBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Missing or invalid fields" });
      return;
    }

    const { label } = parsed.data;

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      const [existing] = await db
        .select()
        .from(homeImageVariantsTable)
        .where(eq(homeImageVariantsTable.id, variantId))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: "Variant not found" });
        return;
      }
      if (existing.parentId !== parentId) {
        res.status(403).json({ error: "Forbidden" });
        return;
      }

      const [updated] = await db
        .update(homeImageVariantsTable)
        .set({ label })
        .where(eq(homeImageVariantsTable.id, variantId))
        .returning();

      res.json(updated);
    } catch (error) {
      req.log.error({ err: error }, "Error renaming home image variant");
      res.status(500).json({ error: "Failed to rename variant" });
    }
  }
);

/**
 * GET /home-images/:id/variants
 * List all variants of a home image (caller must own the parent).
 */
router.get(
  "/home-images/:id/variants",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      const variants = await db
        .select()
        .from(homeImageVariantsTable)
        .where(eq(homeImageVariantsTable.parentId, parentId))
        .orderBy(homeImageVariantsTable.createdAt);

      res.json(variants.map(withShopToken));
    } catch (error) {
      req.log.error({ err: error }, "Error listing home image variants");
      res.status(500).json({ error: "Failed to list variants" });
    }
  }
);

/**
 * PUT /home-images/:id/variant-order
 * Persist the display order for a home image's variants.
 * Body: { variantIds: string[] } — ordered array of variant UUIDs.
 */
router.put(
  "/home-images/:id/variant-order",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

    const parsed = SetHomeImageVariantOrderBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "variantIds must be an array of UUIDs" });
      return;
    }

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      await db
        .update(homeImagesTable)
        .set({ variantOrder: JSON.stringify(parsed.data.variantIds) })
        .where(eq(homeImagesTable.id, parentId));

      res.status(204).send();
    } catch (error) {
      req.log.error({ err: error }, "Error saving variant order");
      res.status(500).json({ error: "Failed to save variant order" });
    }
  }
);

/**
 * GET /home-images/:id/variant-order
 * Retrieve the saved display order for a home image's variants.
 * Returns { variantIds: string[] } — empty array if no order has been saved.
 */
router.get(
  "/home-images/:id/variant-order",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      let variantIds: string[] = [];
      if (parent.variantOrder) {
        try {
          variantIds = JSON.parse(parent.variantOrder) as string[];
        } catch {
          variantIds = [];
        }
      }

      res.json({ variantIds });
    } catch (error) {
      req.log.error({ err: error }, "Error fetching variant order");
      res.status(500).json({ error: "Failed to fetch variant order" });
    }
  }
);

/**
 * DELETE /home-images/:id/variants/:variantId
 * Delete a single variant. Only the owner of the parent image may do this.
 */
router.delete(
  "/home-images/:id/variants/:variantId",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const variantId = Array.isArray(req.params.variantId)
      ? req.params.variantId[0]
      : req.params.variantId;

    try {
      // Confirm the parent exists and belongs to the caller
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      // Fetch the variant to make sure it belongs to this parent
      const [variant] = await db
        .select()
        .from(homeImageVariantsTable)
        .where(eq(homeImageVariantsTable.id, variantId))
        .limit(1);

      if (!variant) {
        res.status(404).json({ error: "Variant not found" });
        return;
      }
      if (variant.parentId !== parentId) {
        res.status(403).json({ error: "Forbidden" });
        return;
      }

      await db
        .delete(homeImageVariantsTable)
        .where(eq(homeImageVariantsTable.id, variantId));

      res.status(204).send();
    } catch (error) {
      req.log.error({ err: error }, "Error deleting home image variant");
      res.status(500).json({ error: "Failed to delete variant" });
    }
  }
);

export default router;
