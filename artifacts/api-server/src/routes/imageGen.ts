import { Router, type IRouter, type Request, type Response } from "express";
import multer from "multer";
import { shopTokenFor, isValidShopToken, isShopTokenForKey, generateTokenFor, isValidGenerateToken, statusTokenFor, isValidStatusToken } from "../lib/shopToken.js";
import { canAccessObject, ObjectPermission } from "../lib/objectAcl.js";
import { verifyToken } from "../lib/auth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { ProcessImageBody } from "@workspace/api-zod";
import {
  REPLICATE_BASE,
  pollReplicate,
  pollReplicateOutput,
  callInteriorDesign,
  selectInsertionProducts,
  buildRestylePrompt,
  parseRoomDimensions,
  parseMoodId,
  STYLE_ADDITIONS,
  ROOM_LABELS,
  designDirectionForStyle,
  ProviderError,
} from "../lib/interiorRestyle.js";
import { matchCatalogItems, CatalogUnavailableError } from "../lib/catalogMatch.js";
import { db, homeImageVariantsTable, renderReviewsTable, REVIEW_STATUSES, type ReviewStatus } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAdmin } from "../lib/adminAccess.js";
import { recordGeneratedImageProducts, getShopTheLookItems } from "../lib/generatedImageProducts.js";
import { createRateLimiter, createRateLimitMiddleware, sendRateLimited } from "../lib/rateLimit.js";

async function callFlux(
  sourceUrl: string,
  prompt: string,
  strength: number,
  steps: number,
): Promise<string> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("REPLICATE_API_TOKEN is not set");

  const createRes = await fetch(`${REPLICATE_BASE}/models/black-forest-labs/flux-dev/predictions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "wait=30",
    },
    body: JSON.stringify({
      input: {
        image: sourceUrl,
        prompt,
        strength,
        num_inference_steps: steps,
        guidance: 3.5,
        output_format: "webp",
        output_quality: 90,
      },
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!createRes.ok) {
    const body = await createRes.text();
    throw new Error(`Replicate FLUX create failed (${createRes.status}): ${body}`);
  }

  const prediction = (await createRes.json()) as {
    id: string; status: string; output?: string | string[]; error?: string; urls?: { get: string };
  };

  if (prediction.status === "succeeded") {
    const output = prediction.output;
    const url = Array.isArray(output) ? output[0] : output;
    if (url) return url;
  }

  return pollReplicate(prediction.id, prediction.urls?.get ?? `${REPLICATE_BASE}/predictions/${prediction.id}`);
}

async function callControlNet(
  sourceUrl: string,
  prompt: string,
  negativePrompt: string,
  steps: number,
): Promise<string> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("REPLICATE_API_TOKEN is not set");

  const createRes = await fetch(`${REPLICATE_BASE}/models/jagilley/controlnet-canny/predictions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "wait=30",
    },
    body: JSON.stringify({
      input: {
        image: sourceUrl,
        prompt,
        a_prompt: "best quality, extremely detailed, sharp focus, professional",
        n_prompt: negativePrompt || "longbody, lowres, bad anatomy, bad hands, missing fingers, extra digit, fewer digits, cropped, worst quality, low quality, blurry, watermark",
        num_samples: "1",
        image_resolution: "512",
        ddim_steps: steps,
        scale: 9,
        low_threshold: 100,
        high_threshold: 200,
      },
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!createRes.ok) {
    const body = await createRes.text();
    throw new Error(`Replicate ControlNet create failed (${createRes.status}): ${body}`);
  }

  const prediction = (await createRes.json()) as {
    id: string; status: string; output?: string | string[]; error?: string; urls?: { get: string };
  };

  if (prediction.status === "succeeded") {
    const output = prediction.output;
    const url = Array.isArray(output) ? output[0] : output;
    if (url) return url;
  }

  return pollReplicate(prediction.id, prediction.urls?.get ?? `${REPLICATE_BASE}/predictions/${prediction.id}`);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

/** Best-effort bearer-token check — returns the user id or null (no 401). */
function getAuthenticatedUserId(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  try {
    return verifyToken(header.slice(7)).sub ?? null;
  } catch {
    return null;
  }
}


// Rate limits for the public endpoints, keyed by authenticated user id when
// present, otherwise client IP. Guards against anonymous callers running up
// storage (upload) and Replicate (restyle/process) costs.
const rateLimitKey = (req: Request) => getAuthenticatedUserId(req) ?? req.ip ?? "anonymous";

const uploadRateLimit = createRateLimitMiddleware({
  scope: "upload",
  limit: 10,
  windowMs: 10 * 60_000,
  message: "Upload limit reached — you can upload up to 10 images every 10 minutes. Please try again shortly.",
  keyFor: rateLimitKey,
});

// Generation limiting is checked *inside* the handlers, after validation and
// token authorization, so malformed or unauthorized requests cannot burn a
// victim NAT/IP's quota.
const generationLimiter = createRateLimiter({ scope: "generation", limit: 5, windowMs: 10 * 60_000 });
const GENERATION_LIMIT_MESSAGE =
  "Generation limit reached — you can create up to 5 AI designs every 10 minutes. Please try again shortly.";

/** Returns true when allowed; otherwise sends the 429 and returns false. */
async function checkGenerationLimit(req: Request, res: Response): Promise<boolean> {
  const result = await generationLimiter.check(rateLimitKey(req));
  if (!result.ok) {
    sendRateLimited(res, GENERATION_LIMIT_MESSAGE, result.retryAfterSec);
    return false;
  }
  return true;
}

// multer — keep files in memory, limit to 20 MB
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    cb(null, allowed.includes(file.mimetype));
  },
});

/**
 * POST /image-gen/restyle
 * Redesign a room photo in one of the six supported interior design styles.
 * Uses a FLUX Kontext Pro instruction-based photo edit so that walls,
 * floors, and windows are pixel-identical to the source.
 */
router.post(
  "/image-gen/restyle",
  async (req: Request, res: Response) => {
    const { storageKey, styleId, roomType, dimensions, sourceToken, moodId } = req.body as {
      storageKey?: string;
      styleId?: string;
      roomType?: string;
      dimensions?: { widthFt?: number; lengthFt?: number; ceilingHeightFt?: number };
      sourceToken?: string;
      moodId?: unknown;
    };

    if (!storageKey || !roomType) {
      res.status(400).json({ error: "storageKey and roomType are required" });
      return;
    }

    // Authorization: paid generation requires the expiry-enforced generation
    // token issued by the upload endpoint for this exact uploaded object.
    // /rehydrate can never mint these, so a persisted or leaked token cannot
    // invoke paid generation indefinitely, and arbitrary /objects/ keys
    // (e.g. from presigned account uploads) are rejected outright.
    if (!storageKey.startsWith("/objects/uploads/") || !sourceToken || !isValidGenerateToken(storageKey, sourceToken)) {
      res.status(403).json({ error: "A valid, unexpired sourceToken from the upload endpoint is required. Please re-upload your photo." });
      return;
    }

    if (styleId !== undefined && !STYLE_ADDITIONS[styleId]) {
      res.status(400).json({ error: `Unknown styleId "${styleId}". Valid values: ${Object.keys(STYLE_ADDITIONS).join(", ")}` });
      return;
    }

    if (!ROOM_LABELS[roomType]) {
      res.status(400).json({ error: `Unknown roomType "${roomType}". Valid values: ${Object.keys(ROOM_LABELS).join(", ")}` });
      return;
    }

    // Validate optional dimensions with the shared parser so the mobile and
    // web restyle routes enforce identical bounds.
    const parsedDims = parseRoomDimensions(dimensions);
    if (!parsedDims.ok) {
      res.status(400).json({ error: parsedDims.error });
      return;
    }

    const parsedMood = parseMoodId(moodId);
    if (!parsedMood.ok) {
      res.status(400).json({ error: parsedMood.error });
      return;
    }

    // Rate-limit only valid, authorized requests so invalid ones can't
    // exhaust a shared IP's quota.
    if (!(await checkGenerationLimit(req, res))) return;

    // Redesigns furnish exclusively from the product catalog — fail closed
    // rather than let the model invent furniture.
    let matchedItems;
    try {
      matchedItems = await matchCatalogItems(roomType, designDirectionForStyle(styleId), styleId);
    } catch (err) {
      if (err instanceof CatalogUnavailableError) {
        res.status(503).json({ error: "The product catalog is temporarily unavailable. Please try again in a moment." });
        return;
      }
      throw err;
    }
    if (matchedItems.length === 0) {
      res.status(409).json({ error: "The product catalog is empty, so a redesign can't be generated. Please add products to the catalog first." });
      return;
    }
    const prompt = buildRestylePrompt(styleId, roomType, parsedDims.dims, matchedItems, parsedMood.moodId);
    req.log.info({ count: matchedItems.length }, "Including catalog products in restyle prompt");

    try {
      // Long TTL: the sequential product-insertion chain can run for several
      // minutes and Replicate fetches this URL on every pass.
      const sourceUrl = await objectStorageService.getSignedDownloadUrl(storageKey, 3600);

      req.log.info({ styleId, storageKey }, "Starting Kontext-based interior-design restyle");

      const { buffer: imageBuffer, graded } = await callInteriorDesign(sourceUrl, prompt, req.log, {
        products: matchedItems,
        styleId,
        roomType,
      });
      const contentType = "image/jpeg";

      const outputStorageKey = await objectStorageService.uploadBuffer(imageBuffer, contentType);
      const signedOutputUrl = await objectStorageService.getSignedDownloadUrl(outputStorageKey);

      // Record which catalog products furnished this image so Shop This Look
      // can link to the actual items. Best effort — a failed insert only
      // degrades the shop list, not the redesign itself.
      try {
        // On the photo-guided path only the photo-bearing products were
        // inserted; record exactly those so Shop This Look never lists a
        // product that is not in the image.
        const inserted = selectInsertionProducts(matchedItems);
        await recordGeneratedImageProducts(outputStorageKey, inserted.length > 0 ? inserted : matchedItems);
      } catch (err) {
        req.log.warn({ err, outputStorageKey }, "Could not record generated-image products");
      }

      // Human-review gate: every new AI render starts pending and cannot be
      // shopped or shared until an admin approves it. Guest web renders have
      // no variant row, so review state is keyed on the storage key itself.
      // Fail closed: if the review row can't be written, the render is not
      // returned at all rather than escaping the gate.
      // gradingStatus records whether the structural QC grader ran. 'ungraded'
      // renders are flagged for the human reviewer so they know automated QC
      // was skipped and must examine the render more carefully.
      await db
        .insert(renderReviewsTable)
        .values({
          storageKey: outputStorageKey,
          reviewStatus: "pending",
          gradingStatus: graded ? "graded" : "ungraded",
        });

      req.log.info({ outputStorageKey, styleId }, "Kontext restyle complete (pending review)");
      // No shopToken until approval — the client uses statusToken to poll
      // review status and receives the shopToken once approved.
      res.json({
        outputUrl: signedOutputUrl,
        outputStorageKey,
        ...(styleId ? { styleId } : {}),
        reviewStatus: "pending",
        statusToken: statusTokenFor(outputStorageKey),
      });
    } catch (err) {
      req.log.error({ err }, "Error during Kontext restyle");
      if (err instanceof ProviderError) {
        res.status(502).json({ error: err.userMessage });
        return;
      }
      res.status(500).json({ error: "Restyle failed — please try again." });
    }
  },
);

/**
 * POST /image-gen/shop-the-look
 * Return the actual catalog products that furnished a generated room image,
 * with their real shop links. Redesigns are catalog-only, so the product list
 * is recorded at generation time — no vision analysis or guessing.
 */
router.post(
  "/image-gen/shop-the-look",
  async (req: Request, res: Response) => {
    const { storageKey, token } = req.body as {
      storageKey?: string;
      token?: string;
    };
    if (!storageKey || typeof storageKey !== "string") {
      res.status(400).json({ error: "storageKey is required" });
      return;
    }

    // Two authorization paths:
    // 1. Authenticated user (mobile app) — verify the object's ACL says this
    //    user owns the image.
    // 2. Short-lived HMAC shop token (web studio, which has no accounts) —
    //    issued only alongside images this server generated; expires so it
    //    cannot be replayed indefinitely.
    let authorized = false;
    const userId = getAuthenticatedUserId(req);
    if (userId && storageKey.startsWith("/objects/")) {
      try {
        const objectFile = await objectStorageService.getObjectEntityFile(storageKey);
        authorized = await canAccessObject({
          userId,
          objectFile,
          requestedPermission: ObjectPermission.READ,
        });
      } catch {
        authorized = false;
      }
    }
    if (!authorized) {
      if (!token || typeof token !== "string" || !isValidShopToken(storageKey, token)) {
        res.status(403).json({ error: "Invalid or expired token for this image" });
        return;
      }
      authorized = true;
    }

    // Review gate: Shop the Look stays locked until an admin approves the
    // render. Account renders are tracked on home_image_variants; guest web
    // renders on render_reviews (keyed by storage key). Fail closed: if ANY
    // record for this storage key is non-approved, block — duplicate rows
    // must not bypass review. Images with no record in either table predate
    // the gate and stay available (historical behavior).
    try {
      const [variantRows, renderRows] = await Promise.all([
        db
          .select({ reviewStatus: homeImageVariantsTable.reviewStatus })
          .from(homeImageVariantsTable)
          .where(eq(homeImageVariantsTable.storageKey, storageKey)),
        db
          .select({ reviewStatus: renderReviewsTable.reviewStatus })
          .from(renderReviewsTable)
          .where(eq(renderReviewsTable.storageKey, storageKey)),
      ]);
      const statuses = [...variantRows, ...renderRows];
      if (statuses.some((row) => row.reviewStatus !== "approved")) {
        res.status(403).json({ error: "This design is awaiting review and can't be shopped yet." });
        return;
      }
    } catch (err) {
      req.log.error({ err, storageKey }, "Error checking review status for shop-the-look");
      res.status(500).json({ error: "Could not load the product list — please try again." });
      return;
    }

    try {
      const items = await getShopTheLookItems(storageKey);
      if (items === null) {
        // Generated before product tracking existed — we can't know which
        // products it used, and we won't guess.
        res.status(404).json({ error: "No product list is available for this design. Generate a new redesign to shop its products." });
        return;
      }
      req.log.info({ storageKey, count: items.length }, "Shop-the-look catalog lookup complete");
      res.json({ items });
    } catch (err) {
      req.log.error({ err }, "Error during shop-the-look lookup");
      res.status(500).json({ error: "Could not load the product list — please try again." });
    }
  },
);

/**
 * POST /image-gen/render-status
 * Let the guest web studio check the human-review status of a render it
 * generated. Authorized by the statusToken issued alongside the render.
 * Once the render is approved, this endpoint issues the shopToken that
 * unlocks Shop the Look — never before.
 */
router.post(
  "/image-gen/render-status",
  async (req: Request, res: Response) => {
    const { storageKey, statusToken } = req.body as { storageKey?: string; statusToken?: string };
    if (!storageKey || typeof storageKey !== "string") {
      res.status(400).json({ error: "storageKey is required" });
      return;
    }
    if (!statusToken || typeof statusToken !== "string" || !isValidStatusToken(storageKey, statusToken)) {
      res.status(403).json({ error: "Invalid or expired status token for this image" });
      return;
    }
    try {
      const [row] = await db
        .select({ reviewStatus: renderReviewsTable.reviewStatus })
        .from(renderReviewsTable)
        .where(eq(renderReviewsTable.storageKey, storageKey))
        .limit(1);
      // No row = generated before the review gate existed = approved.
      const reviewStatus = row?.reviewStatus ?? "approved";
      // Fresh signed URL so pending renders stay visible to their creator
      // across page reloads (the statusToken proves this client generated it).
      let outputUrl: string | undefined;
      try {
        outputUrl = await objectStorageService.getSignedDownloadUrl(storageKey);
      } catch {
        outputUrl = undefined;
      }
      res.json({
        reviewStatus,
        ...(outputUrl ? { outputUrl } : {}),
        ...(reviewStatus === "approved" ? { shopToken: shopTokenFor(storageKey) } : {}),
      });
    } catch (err) {
      req.log.error({ err, storageKey }, "Error checking render review status");
      res.status(500).json({ error: "Could not check review status — please try again." });
    }
  },
);

/**
 * PATCH /image-gen/render-reviews
 * Admin-only: approve or reject a guest web render (keyed by storage key).
 * Account renders are reviewed via PATCH /variants/:variantId/review.
 */
router.patch(
  "/image-gen/render-reviews",
  requireAdmin,
  async (req: Request, res: Response) => {
    const { storageKey, status } = req.body as { storageKey?: string; status?: string };
    if (!storageKey || typeof storageKey !== "string") {
      res.status(400).json({ error: "storageKey is required" });
      return;
    }
    if (!status || !REVIEW_STATUSES.includes(status as ReviewStatus)) {
      res.status(400).json({ error: `status must be one of: ${REVIEW_STATUSES.join(", ")}` });
      return;
    }
    try {
      const [updated] = await db
        .update(renderReviewsTable)
        .set({ reviewStatus: status })
        .where(eq(renderReviewsTable.storageKey, storageKey))
        .returning();
      if (!updated) {
        res.status(404).json({ error: "No review record exists for this render" });
        return;
      }
      req.log.info({ storageKey, status }, "Guest render review status updated");
      res.json(updated);
    } catch (err) {
      req.log.error({ err, storageKey }, "Error updating render review status");
      res.status(500).json({ error: "Could not update review status — please try again." });
    }
  },
);

/**
 * POST /image-gen/upload
 * Accept a multipart image upload, store it in App Storage, return the
 * storageKey and a short-lived signed URL for preview.
 */
router.post(
  "/image-gen/upload",
  uploadRateLimit,
  upload.single("file"),
  async (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: "No image file provided (field name must be 'file')" });
      return;
    }

    try {
      const storageKey = await objectStorageService.uploadBuffer(
        req.file.buffer,
        req.file.mimetype,
      );
      const previewUrl = await objectStorageService.getSignedDownloadUrl(storageKey);
      // `token` lets the web studio (no accounts) persist this upload in local
      // history and later re-request a fresh signed URL via /rehydrate.
      // `generateToken` is the separate, expiry-enforced capability required
      // for paid generation (restyle/process); /rehydrate never re-issues it.
      res.json({
        storageKey,
        previewUrl,
        token: shopTokenFor(storageKey),
        generateToken: generateTokenFor(storageKey),
      });
    } catch (err) {
      req.log.error({ err }, "Error uploading source image");
      res.status(500).json({ error: "Failed to upload image" });
    }
  },
);

/**
 * POST /image-gen/rehydrate
 * Re-issue fresh signed download URLs and shop tokens for storage keys the
 * web studio persisted in localStorage. Signed URLs and shop tokens are
 * short-lived, so a page refresh would otherwise strand past designs.
 * Authorization: each key must come with a token whose HMAC signature (expiry
 * ignored) proves this server issued it for that exact key — arbitrary keys
 * are rejected.
 */
router.post(
  "/image-gen/rehydrate",
  async (req: Request, res: Response) => {
    const { entries } = req.body as { entries?: { storageKey?: string; token?: string }[] };
    if (!Array.isArray(entries) || entries.length === 0 || entries.length > 100) {
      res.status(400).json({ error: "entries must be a non-empty array (max 100)" });
      return;
    }

    const results: Record<string, { url: string; token: string }> = {};
    for (const entry of entries) {
      const { storageKey, token } = entry ?? {};
      if (
        typeof storageKey !== "string" ||
        typeof token !== "string" ||
        !isShopTokenForKey(storageKey, token)
      ) {
        continue; // silently drop invalid/tampered entries
      }
      try {
        const url = await objectStorageService.getSignedDownloadUrl(storageKey);
        results[storageKey] = { url, token: shopTokenFor(storageKey) };
      } catch (err) {
        req.log.warn({ err, storageKey }, "Failed to rehydrate storage key");
      }
    }

    res.json({ results });
  },
);

/**
 * POST /image-gen/process
 * Run AI image-to-image generation via Replicate.
 */
router.post(
  "/image-gen/process",
  async (req: Request, res: Response) => {
    const parsed = ProcessImageBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request body", details: parsed.error.flatten() });
      return;
    }

    // Authorization: same rule as /restyle — an unexpired, upload-issued
    // generation token bound to this exact uploaded object.
    if (
      !parsed.data.storageKey.startsWith("/objects/uploads/") ||
      !isValidGenerateToken(parsed.data.storageKey, parsed.data.sourceToken)
    ) {
      res.status(403).json({ error: "A valid, unexpired sourceToken from the upload endpoint is required. Please re-upload your photo." });
      return;
    }

    // Rate-limit only valid, authorized requests (see restyle above).
    if (!(await checkGenerationLimit(req, res))) return;

    const {
      storageKey,
      model,
      prompt,
      strength = 0.75,
      negativePrompt = "",
      steps = model === "flux" ? 28 : 20,
    } = parsed.data;

    try {
      const sourceUrl = await objectStorageService.getSignedDownloadUrl(storageKey);

      req.log.info({ model, prompt, storageKey }, "Starting Replicate generation");

      let outputUrl: string;
      if (model === "flux") {
        outputUrl = await callFlux(sourceUrl, prompt, strength, steps);
      } else {
        outputUrl = await callControlNet(sourceUrl, prompt, negativePrompt, steps);
      }

      const imageRes = await fetch(outputUrl, { signal: AbortSignal.timeout(60_000) });
      if (!imageRes.ok) throw new Error(`Failed to download Replicate output: ${imageRes.status}`);
      const imageBuffer = Buffer.from(await imageRes.arrayBuffer());
      const contentType = imageRes.headers.get("content-type") ?? "image/webp";

      const outputStorageKey = await objectStorageService.uploadBuffer(imageBuffer, contentType);
      const signedOutputUrl = await objectStorageService.getSignedDownloadUrl(outputStorageKey);

      req.log.info({ outputStorageKey, model }, "Replicate generation complete");
      res.json({ outputUrl: signedOutputUrl, outputStorageKey, model, prompt });
    } catch (err) {
      req.log.error({ err }, "Error during Replicate generation");
      res.status(500).json({
        error: err instanceof Error ? err.message : "Generation failed",
      });
    }
  },
);

export default router;
