import { Router, type IRouter, type Request, type Response } from "express";
import multer from "multer";
import { shopTokenFor, isValidShopToken, isShopTokenForKey, generateTokenFor, isValidGenerateToken } from "../lib/shopToken.js";
import { canAccessObject, ObjectPermission } from "../lib/objectAcl.js";
import { verifyToken } from "../lib/auth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { ProcessImageBody } from "@workspace/api-zod";
import {
  REPLICATE_BASE,
  pollReplicate,
  pollReplicateOutput,
  callInteriorDesign,
  selectReferenceImages,
  buildRestylePrompt,
  parseRoomDimensions,
  STYLE_ADDITIONS,
  ROOM_LABELS,
  designDirectionForStyle,
  ProviderError,
} from "../lib/interiorRestyle.js";
import { matchCatalogItems, CatalogUnavailableError } from "../lib/catalogMatch.js";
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

// Cache of shop-the-look results keyed by storageKey. Generated images are
// immutable, so the identified item list never changes for a given key — a
// cache hit avoids re-running the paid vision analysis.
type ShopItem = { name: string; description: string; searchQuery: string };
const SHOP_CACHE_MAX = 500;
const shopLookCache = new Map<string, ShopItem[]>();

function cacheShopLookResult(storageKey: string, items: ShopItem[]) {
  // Refresh insertion order so eviction is LRU-ish.
  shopLookCache.delete(storageKey);
  shopLookCache.set(storageKey, items);
  if (shopLookCache.size > SHOP_CACHE_MAX) {
    const oldest = shopLookCache.keys().next().value;
    if (oldest !== undefined) shopLookCache.delete(oldest);
  }
}

// Postgres-backed sliding-window rate limiter for the paid vision analysis,
// so the limit survives restarts and is shared across instances.
const shopLookLimiter = createRateLimiter({ scope: "shop-look", limit: 5, windowMs: 60_000 });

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
    const { storageKey, styleId, roomType, dimensions, sourceToken } = req.body as {
      storageKey?: string;
      styleId?: string;
      roomType?: string;
      dimensions?: { widthFt?: number; lengthFt?: number; ceilingHeightFt?: number };
      sourceToken?: string;
    };

    if (!storageKey || !styleId || !roomType) {
      res.status(400).json({ error: "storageKey, styleId, and roomType are required" });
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

    if (!STYLE_ADDITIONS[styleId]) {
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
    const prompt = buildRestylePrompt(styleId, roomType, parsedDims.dims, matchedItems);
    req.log.info({ count: matchedItems.length }, "Including catalog products in restyle prompt");

    try {
      const sourceUrl = await objectStorageService.getSignedDownloadUrl(storageKey);

      req.log.info({ styleId, storageKey }, "Starting Kontext-based interior-design restyle");

      const referenceImageUrls = selectReferenceImages(matchedItems);
      const imageBuffer = await callInteriorDesign(sourceUrl, prompt, req.log, referenceImageUrls);
      const contentType = "image/jpeg";

      const outputStorageKey = await objectStorageService.uploadBuffer(imageBuffer, contentType);
      const signedOutputUrl = await objectStorageService.getSignedDownloadUrl(outputStorageKey);

      req.log.info({ outputStorageKey, styleId }, "Kontext restyle complete");
      res.json({ outputUrl: signedOutputUrl, outputStorageKey, styleId, shopToken: shopTokenFor(outputStorageKey) });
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
 * Analyze a generated room image with a vision model and return the list of
 * furniture/decor items with shopping search queries.
 */
router.post(
  "/image-gen/shop-the-look",
  async (req: Request, res: Response) => {
    const { storageKey, token, refresh } = req.body as {
      storageKey?: string;
      token?: string;
      refresh?: boolean;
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

    // Serve a cached result when possible — the item list for a generated
    // image never changes, so there's no need to re-run the paid analysis.
    if (!refresh) {
      const cached = shopLookCache.get(storageKey);
      if (cached) {
        req.log.info({ storageKey }, "Shop-the-look cache hit");
        res.json({ items: cached });
        return;
      }
    }

    // Rate-limit the paid vision analysis per caller.
    const limiterKey = userId ?? req.ip ?? "anonymous";
    const shopLimit = await shopLookLimiter.check(limiterKey);
    if (!shopLimit.ok) {
      sendRateLimited(res, "Too many analysis requests — please wait a minute and try again", shopLimit.retryAfterSec);
      return;
    }

    const replicateToken = process.env.REPLICATE_API_TOKEN;
    if (!replicateToken) {
      res.status(500).json({ error: "REPLICATE_API_TOKEN is not configured" });
      return;
    }

    try {
      const imageUrl = await objectStorageService.getSignedDownloadUrl(storageKey);

      req.log.info({ storageKey }, "Analyzing generated image for shop-the-look");

      // Vision analysis via Replicate-hosted gpt-4o-mini (billed to the
      // user's Replicate account — no OpenAI key needed).
      const createRes = await fetch(`${REPLICATE_BASE}/models/openai/gpt-4o-mini/predictions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${replicateToken}`,
          "Content-Type": "application/json",
          Prefer: "wait=60",
        },
        body: JSON.stringify({
          input: {
            system_prompt:
              'You identify furniture and decor in interior design photos. Respond with ONLY valid JSON, no markdown fences: {"items": [{"name": string, "description": string, "searchQuery": string}]}. ' +
              "List each distinct furniture piece and notable decor item (rugs, lamps, plants, art, pillows, etc.). " +
              "name: short product-style name. description: one sentence describing the item as seen. " +
              "searchQuery: a concise shopping search phrase someone could use to buy a similar item (include color, material, style). " +
              "List 5-12 items. Skip structural elements (walls, floors, windows, doors).",
            prompt: "List the furniture and decor items in this room so I can shop for similar pieces.",
            image_input: [imageUrl],
            max_completion_tokens: 1500,
          },
        }),
        signal: AbortSignal.timeout(90_000),
      });

      if (!createRes.ok) {
        const body = await createRes.text();
        req.log.error({ status: createRes.status, body: body.slice(0, 500) }, "Replicate vision call failed");
        res.status(500).json({ error: `Item analysis failed (${createRes.status})` });
        return;
      }

      const prediction = (await createRes.json()) as {
        id: string; status: string; output?: string | string[]; error?: string; urls?: { get: string };
      };

      let output: string | string[] | undefined = prediction.output;
      if (prediction.status !== "succeeded") {
        output = await pollReplicateOutput(prediction.id, prediction.urls?.get ?? `${REPLICATE_BASE}/predictions/${prediction.id}`);
      }

      // Language models on Replicate stream output as an array of text chunks.
      let content = (Array.isArray(output) ? output.join("") : output ?? "").trim();
      if (!content) throw new Error("Empty response from vision model");

      // Strip markdown code fences if the model added them anyway.
      content = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");

      const parsed = JSON.parse(content) as { items?: unknown };
      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      const items = rawItems
        .filter((it): it is { name: string; description: string; searchQuery: string } =>
          typeof it === "object" && it !== null &&
          typeof (it as Record<string, unknown>).name === "string" &&
          typeof (it as Record<string, unknown>).description === "string" &&
          typeof (it as Record<string, unknown>).searchQuery === "string",
        )
        .slice(0, 20);

      if (items.length === 0) throw new Error("No items identified in the image");

      req.log.info({ count: items.length }, "Shop-the-look analysis complete");
      cacheShopLookResult(storageKey, items);
      res.json({ items });
    } catch (err) {
      req.log.error({ err }, "Error during shop-the-look analysis");
      res.status(500).json({ error: err instanceof Error ? err.message : "Analysis failed" });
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
