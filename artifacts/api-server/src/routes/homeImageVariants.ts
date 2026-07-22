import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { db, homeImagesTable, homeImageVariantsTable } from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { CreateHomeImageVariantBody, RenameHomeImageVariantBody, SetHomeImageVariantOrderBody } from "@workspace/api-zod";

// ---------------------------------------------------------------------------
// Replicate helpers
// ---------------------------------------------------------------------------

const REPLICATE_BASE = "https://api.replicate.com/v1";

function buildStylePrompt(imageKey: string, styleLabel?: string): string {
  const base = styleLabel
    ? `${styleLabel} interior design style`
    : "modern interior design";
  const variation =
    imageKey === "concept2"
      ? ", organic materials, natural textures, earthy palette, biophilic touches"
      : ", clean lines, warm neutrals, cozy atmosphere, linen and wood";
  return `a beautifully styled living room in ${base}${variation}, professional interior photography, high quality`;
}

const NEGATIVE_PROMPT =
  "lowres, watermark, banner, logo, text, deformed, blurry, out of focus, surreal, ugly, muddy colors, multiple rooms, people, person";

async function callReplicate(
  sourceUrl: string,
  imageKey: string,
  styleLabel?: string,
): Promise<string> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("REPLICATE_API_TOKEN is not set");

  const prompt = buildStylePrompt(imageKey, styleLabel);

  // adirik/interior-design uses ControlNet — preserves walls/floors/windows structurally.
  // Must use /v1/predictions + version ID; /v1/models/{owner}/{name}/predictions returns
  // 404 for community (non-official) models.
  const INTERIOR_DESIGN_VERSION =
    "76604baddc85b1b4616e1c6475eca080da339c8875bd4996705440484a6eac38";

  const createRes = await fetch(`${REPLICATE_BASE}/predictions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "wait=30",
    },
    body: JSON.stringify({
      version: INTERIOR_DESIGN_VERSION,
      input: {
        image: sourceUrl,
        prompt,
        negative_prompt: NEGATIVE_PROMPT,
        guidance_scale: 15,
        num_inference_steps: 50,
        strength: 0.8,
        scheduler: "DDIM",
      },
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!createRes.ok) {
    const body = await createRes.text();
    throw new Error(`Replicate create failed (${createRes.status}): ${body}`);
  }

  let prediction = await createRes.json() as {
    id: string;
    status: string;
    output?: string | string[];
    error?: string;
    urls?: { get: string };
  };

  // Poll if not immediately completed (max ~2 minutes)
  const maxAttempts = 60;
  for (let i = 0; i < maxAttempts; i++) {
    if (prediction.status === "succeeded") break;
    if (prediction.status === "failed" || prediction.status === "canceled") {
      throw new Error(`Replicate prediction ${prediction.status}: ${prediction.error ?? "unknown error"}`);
    }
    await new Promise((r) => setTimeout(r, 2000));
    const pollUrl = prediction.urls?.get ?? `${REPLICATE_BASE}/predictions/${prediction.id}`;
    const pollRes = await fetch(pollUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!pollRes.ok) throw new Error(`Replicate poll failed (${pollRes.status})`);
    prediction = await pollRes.json() as typeof prediction;
  }

  if (prediction.status !== "succeeded") {
    throw new Error("Replicate prediction timed out");
  }

  const output = prediction.output;
  const outputUrl = Array.isArray(output) ? output[0] : output;
  if (!outputUrl) throw new Error("Replicate returned no output URL");
  return outputUrl;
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

    const { imageKey, styleLabel, label } = req.body as {
      imageKey?: string;
      styleLabel?: string;
      label?: string;
    };

    if (!imageKey) {
      res.status(400).json({ error: "imageKey is required" });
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
      const sourceUrl = await objectStorageService.getSignedDownloadUrl(parent.storageKey);

      req.log.info({ parentId, imageKey, styleLabel }, "Starting Replicate restyle");

      // Call Replicate — may take 30–90 s
      const outputUrl = await callReplicate(sourceUrl, imageKey, styleLabel);

      // Download the generated image from Replicate's CDN
      const imageRes = await fetch(outputUrl, { signal: AbortSignal.timeout(60_000) });
      if (!imageRes.ok) throw new Error(`Failed to download Replicate output: ${imageRes.status}`);
      const imageBuffer = Buffer.from(await imageRes.arrayBuffer());
      const contentType = imageRes.headers.get("content-type") ?? "image/webp";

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
      res.status(201).json(variant);
    } catch (error) {
      req.log.error({ err: error }, "Error generating restyle variant");
      res.status(500).json({ error: "Failed to generate restyle" });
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

      res.json(variants);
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
