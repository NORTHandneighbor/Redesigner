import { Router, type IRouter, type Request, type Response } from "express";
import { eq, and } from "drizzle-orm";
import { db, homeImagesTable, homeImageVariantsTable } from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { CreateHomeImageBody } from "@workspace/api-zod";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

/**
 * POST /home-images
 * Record an uploaded home image for the current user and set ACL ownership.
 */
router.post("/home-images", requireAuth, async (req: Request, res: Response) => {
  const parsed = CreateHomeImageBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Missing or invalid fields" });
    return;
  }

  const { storageKey, label } = parsed.data;
  const userId = req.user!.sub;

  // Set the ACL so only this owner can read it
  try {
    await objectStorageService.trySetObjectEntityAclPolicy(storageKey, {
      owner: userId,
      visibility: "private",
    });
  } catch (err) {
    req.log.warn({ err }, "Could not set ACL on uploaded object");
    // Non-fatal — still record the image
  }

  try {
    const [image] = await db
      .insert(homeImagesTable)
      .values({ ownerId: userId, storageKey, label: label ?? null })
      .returning();

    res.status(201).json(image);
  } catch (error) {
    req.log.error({ err: error }, "Error inserting home image");
    res.status(500).json({ error: "Failed to save image record" });
  }
});

/**
 * GET /home-images
 * List the current user's home images, newest first.
 */
router.get("/home-images", requireAuth, async (req: Request, res: Response) => {
  const userId = req.user!.sub;
  try {
    const images = await db
      .select()
      .from(homeImagesTable)
      .where(eq(homeImagesTable.ownerId, userId))
      .orderBy(homeImagesTable.createdAt);

    res.json(images.reverse());
  } catch (error) {
    req.log.error({ err: error }, "Error listing home images");
    res.status(500).json({ error: "Failed to list images" });
  }
});

/**
 * DELETE /home-images/:id
 * Delete a home image record and its object from storage (must belong to the current user).
 */
router.delete("/home-images/:id", requireAuth, async (req: Request, res: Response) => {
  const userId = req.user!.sub;
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

  try {
    const [image] = await db
      .select()
      .from(homeImagesTable)
      .where(and(eq(homeImagesTable.id, id), eq(homeImagesTable.ownerId, userId)))
      .limit(1);

    if (!image) {
      res.status(404).json({ error: "Not found" });
      return;
    }

    // Fetch all variants so we can delete their storage objects too
    const variants = await db
      .select()
      .from(homeImageVariantsTable)
      .where(eq(homeImageVariantsTable.parentId, id));

    // Delete variant storage objects (best-effort)
    for (const variant of variants) {
      try {
        await objectStorageService.deleteObjectEntity(variant.storageKey);
      } catch (err) {
        req.log.warn({ err, variantId: variant.id }, "Could not delete variant object from storage");
      }
    }

    // Delete from object storage (best-effort — proceed even if it fails)
    try {
      await objectStorageService.deleteObjectEntity(image.storageKey);
    } catch (err) {
      req.log.warn({ err }, "Could not delete object from storage");
    }

    // Cascade in the DB handles variant rows automatically
    await db
      .delete(homeImagesTable)
      .where(eq(homeImagesTable.id, id));

    res.status(204).end();
  } catch (error) {
    req.log.error({ err: error }, "Error deleting home image");
    res.status(500).json({ error: "Failed to delete image" });
  }
});

/**
 * GET /home-images/:id
 * Get a single home image (must belong to the current user).
 */
router.get("/home-images/:id", requireAuth, async (req: Request, res: Response) => {
  const userId = req.user!.sub;
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

  try {
    const [image] = await db
      .select()
      .from(homeImagesTable)
      .where(eq(homeImagesTable.id, id))
      .limit(1);

    if (!image) {
      res.status(404).json({ error: "Not found" });
      return;
    }

    if (image.ownerId !== userId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    res.json(image);
  } catch (error) {
    req.log.error({ err: error }, "Error fetching home image");
    res.status(500).json({ error: "Failed to fetch image" });
  }
});

export default router;
