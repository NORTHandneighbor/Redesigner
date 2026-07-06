import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { db, homeImagesTable, homeImageVariantsTable } from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { CreateHomeImageVariantBody, RenameHomeImageVariantBody } from "@workspace/api-zod";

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

      res.json(variants);
    } catch (error) {
      req.log.error({ err: error }, "Error listing home image variants");
      res.status(500).json({ error: "Failed to list variants" });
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
