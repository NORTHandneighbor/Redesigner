import { Router, type IRouter, type Request, type Response } from "express";
import multer from "multer";
import sharp from "sharp";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { ProcessImageBody } from "@workspace/api-zod";

// ---------------------------------------------------------------------------
// Replicate helpers
// ---------------------------------------------------------------------------

const REPLICATE_BASE = "https://api.replicate.com/v1";

/**
 * Poll a Replicate prediction until it succeeds and return its complete output
 * (which may be a single URL or an array of URLs). Transient poll failures
 * (429/5xx/network) are retried a bounded number of times.
 */
async function pollReplicateOutput(predictionId: string, getUrl: string): Promise<string | string[]> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("REPLICATE_API_TOKEN is not set");

  const maxAttempts = 90; // up to ~3 minutes
  const maxTransientFailures = 5;
  let transientFailures = 0;
  type Prediction = { id: string; status: string; output?: string | string[]; error?: string; urls?: { get: string } };
  let prediction: Prediction = { id: predictionId, status: "starting", urls: { get: getUrl } };

  for (let i = 0; i < maxAttempts; i++) {
    if (prediction.status === "succeeded") break;
    if (prediction.status === "failed" || prediction.status === "canceled") {
      throw new Error(`Replicate prediction ${prediction.status}: ${prediction.error ?? "unknown error"}`);
    }
    await new Promise((r) => setTimeout(r, 2000));
    const pollUrl = prediction.urls?.get ?? `${REPLICATE_BASE}/predictions/${prediction.id}`;
    try {
      const pollRes = await fetch(pollUrl, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!pollRes.ok) {
        if ((pollRes.status === 429 || pollRes.status >= 500) && transientFailures < maxTransientFailures) {
          transientFailures++;
          continue;
        }
        throw new Error(`Replicate poll failed (${pollRes.status})`);
      }
      prediction = (await pollRes.json()) as Prediction;
    } catch (err) {
      const isAbortOrNetwork = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError" || err.message.includes("fetch failed"));
      if (isAbortOrNetwork && transientFailures < maxTransientFailures) {
        transientFailures++;
        continue;
      }
      throw err;
    }
  }

  if (prediction.status !== "succeeded") throw new Error("Replicate prediction timed out");
  if (!prediction.output) throw new Error("Replicate returned no output");
  return prediction.output;
}

/** Poll a Replicate prediction and return its first (or only) output URL. */
async function pollReplicate(predictionId: string, getUrl: string): Promise<string> {
  const output = await pollReplicateOutput(predictionId, getUrl);
  const url = Array.isArray(output) ? output[0] : output;
  if (!url) throw new Error("Replicate returned no output URL");
  return url;
}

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
// Inpainting pipeline helpers
// ---------------------------------------------------------------------------

/**
 * Text prompt for structural room elements that should NOT be repainted.
 * Grounded SAM masks everything matching this prompt in a single prediction.
 */
const STRUCTURAL_MASK_PROMPT = "wall,floor,ceiling,window,door,baseboard";

/** Pinned version of schananas/grounded_sam (community models require /predictions + version). */
const GROUNDED_SAM_VERSION =
  "ee871c19efb1941f55f66a3d7d960428c8a5afcb77449547fe8e5a3ab9ebc21c";

/**
 * Compute a wait time (ms) for a Replicate 429 response body.
 * Honors `retry_after` when it's a finite non-negative number, caps it at 60s,
 * and adds random jitter so concurrent retries don't collide.
 */
function rateLimitWaitMs(body: string): number {
  let waitSec = 12;
  try {
    const parsed = JSON.parse(body) as { retry_after?: number };
    if (
      typeof parsed.retry_after === "number" &&
      Number.isFinite(parsed.retry_after) &&
      parsed.retry_after >= 0
    ) {
      waitSec = Math.min(parsed.retry_after, 60) + 2;
    }
  } catch { /* use default wait */ }
  return waitSec * 1000 + Math.random() * 2000;
}

/**
 * Run a single Grounded SAM pass segmenting all structural room elements at once.
 * Returns the URL of the *inverted* mask image (white = non-structural = repaint).
 */
async function runGroundedSam(imageUrl: string): Promise<string> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("REPLICATE_API_TOKEN is not set");

  // Retry on 429 honoring Replicate's retry_after hint.
  const maxAttempts = 6;
  let createRes: globalThis.Response | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    createRes = await fetch(`${REPLICATE_BASE}/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Prefer: "wait=60",
      },
      body: JSON.stringify({
        version: GROUNDED_SAM_VERSION,
        input: {
          image: imageUrl,
          mask_prompt: STRUCTURAL_MASK_PROMPT,
          negative_mask_prompt: "",
          adjustment_factor: 0,
        },
      }),
      signal: AbortSignal.timeout(90_000),
    });

    if (createRes.status !== 429) break;

    const body = await createRes.text();
    if (attempt === maxAttempts) {
      throw new Error(`Grounded SAM create failed (429) after ${maxAttempts} attempts: ${body}`);
    }
    await new Promise((r) => setTimeout(r, rateLimitWaitMs(body)));
  }

  if (!createRes || !createRes.ok) {
    const body = createRes ? await createRes.text() : "no response";
    throw new Error(`Grounded SAM create failed (${createRes?.status ?? "?"}): ${body}`);
  }

  const prediction = (await createRes.json()) as {
    id: string; status: string; output?: string | string[]; error?: string; urls?: { get: string };
  };

  let output: string | string[] | undefined = prediction.output;
  if (prediction.status !== "succeeded" || !output) {
    output = await pollReplicateOutput(
      prediction.id,
      prediction.urls?.get ?? `${REPLICATE_BASE}/predictions/${prediction.id}`,
    );
  }

  // Output order: [annotated_mask, neg_annotated_mask, mask, inverted_mask].
  // inverted_mask has white = NOT matching the prompt = furniture/decor to repaint.
  const outputs = (Array.isArray(output) ? output : [output]).filter(
    (u): u is string => typeof u === "string",
  );
  const invertedMask =
    outputs.find((u) => u.includes("inverted_mask")) ??
    (outputs.length === 4 ? outputs[3] : undefined);
  if (!invertedMask) {
    throw new Error(`Grounded SAM output missing inverted_mask: ${JSON.stringify(outputs)}`);
  }
  return invertedMask;
}

/**
 * Build a binary inpaint mask from the source image using Grounded SAM segmentation.
 *
 * The mask uses the FLUX Fill Dev convention:
 *   - White (255) = repaint this area  (furniture, soft furnishings, decor)
 *   - Black (0)   = keep this area     (walls, floor, ceiling, windows)
 *
 * Returns the mask as a base64 data-URI PNG ready to pass to FLUX Fill Dev,
 * plus the raw source image buffer and dimensions for final compositing.
 */
async function generateInpaintMask(imageUrl: string, log: { info: (obj: unknown, msg: string) => void }): Promise<{
  maskDataUri: string;
  maskPng: Buffer;
  sourceBuffer: Buffer;
  width: number;
  height: number;
}> {
  // --- 1. Fetch source image to learn its dimensions ---
  const sourceRes = await fetch(imageUrl, { signal: AbortSignal.timeout(30_000) });
  if (!sourceRes.ok) throw new Error(`Failed to fetch source image (${sourceRes.status})`);
  let sourceBuffer = Buffer.from(await sourceRes.arrayBuffer());
  let { width, height } = await sharp(sourceBuffer).metadata();
  if (!width || !height) throw new Error("Could not determine source image dimensions");

  // Cap the working resolution — FLUX Fill generates at ~1MP anyway, so huge
  // photos (e.g. 4284px phone shots) only add blur when stretched back up.
  const MAX_EDGE = 1600;
  if (width > MAX_EDGE || height > MAX_EDGE) {
    const scale = MAX_EDGE / Math.max(width, height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
    sourceBuffer = await sharp(sourceBuffer).resize(width, height, { fit: "fill" }).jpeg({ quality: 95 }).toBuffer();
  }

  log.info({ width, height, maskPrompt: STRUCTURAL_MASK_PROMPT }, "Running Grounded SAM segmentation");

  // --- 2. One Grounded SAM call segments all structural elements at once ---
  const maskUrl = await runGroundedSam(imageUrl);

  // --- 3. Download the inverted mask (white = repaint) ---
  const maskRes = await fetch(maskUrl, { signal: AbortSignal.timeout(30_000) });
  if (!maskRes.ok) throw new Error(`Failed to fetch Grounded SAM mask (${maskRes.status})`);
  const maskBuffer = Buffer.from(await maskRes.arrayBuffer());

  // --- 4. Resize to source dimensions, binarise, and smooth edges ---
  const maskPng = await sharp(maskBuffer)
    .grayscale()
    .resize(width, height, { fit: "fill" })
    .blur(5)          // soft Gaussian blur to avoid hard artefact borders
    .threshold(128)   // re-binarise after blur
    .png()
    .toBuffer();

  return {
    maskDataUri: `data:image/png;base64,${maskPng.toString("base64")}`,
    maskPng,
    sourceBuffer,
    width,
    height,
  };
}

/**
 * Composite the AI-generated output back onto the untouched source photo.
 * Only the white (repaint) mask regions take pixels from the AI output;
 * everything else — walls, floors, ceilings, windows — is the original photo,
 * pixel-for-pixel. A slight feather on the mask avoids hard seams.
 */
async function compositeOntoSource(
  sourceBuffer: Buffer,
  outputBuffer: Buffer,
  maskPng: Buffer,
  width: number,
  height: number,
): Promise<Buffer> {
  // Feathered alpha: blur the binary mask slightly so seams blend.
  const featheredMask = await sharp(maskPng)
    .grayscale()
    .resize(width, height, { fit: "fill" })
    .blur(2)
    .raw()
    .toBuffer();

  // AI output resized to source dims, with the feathered mask as its alpha channel.
  const outputRgb = await sharp(outputBuffer)
    .resize(width, height, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    rgba[p] = outputRgb[i * 3] ?? 0;
    rgba[p + 1] = outputRgb[i * 3 + 1] ?? 0;
    rgba[p + 2] = outputRgb[i * 3 + 2] ?? 0;
    rgba[p + 3] = featheredMask[i] ?? 0;
  }

  return sharp(sourceBuffer)
    .resize(width, height, { fit: "fill" })
    .composite([{ input: rgba, raw: { width, height, channels: 4 } }])
    .jpeg({ quality: 92 })
    .toBuffer();
}

/**
 * Call FLUX Fill Dev (inpainting) with the source image and pre-built mask.
 *
 * Mask convention (FLUX Fill Dev):
 *   - White pixels (255) are regenerated using the prompt.
 *   - Black pixels (0) are copied pixel-for-pixel from the source image.
 */
async function callFluxFillDev(
  imageUrl: string,
  maskDataUri: string,
  prompt: string,
): Promise<string> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("REPLICATE_API_TOKEN is not set");

  // Same 429 retry as Grounded SAM — protects against burst rate limits.
  const maxAttempts = 6;
  let createRes: globalThis.Response | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    createRes = await fetch(
      `${REPLICATE_BASE}/models/black-forest-labs/flux-fill-dev/predictions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Prefer: "wait=30",
        },
        body: JSON.stringify({
          input: {
            image: imageUrl,
            mask: maskDataUri,
            prompt,
            guidance: 30,
            num_inference_steps: 28,
            output_format: "webp",
            output_quality: 90,
          },
        }),
        signal: AbortSignal.timeout(60_000),
      },
    );

    if (createRes.status !== 429) break;

    const body = await createRes.text();
    if (attempt === maxAttempts) {
      throw new Error(`FLUX Fill Dev create failed (429) after ${maxAttempts} attempts: ${body}`);
    }
    await new Promise((r) => setTimeout(r, rateLimitWaitMs(body)));
  }

  if (!createRes || !createRes.ok) {
    const body = createRes ? await createRes.text() : "no response";
    throw new Error(`FLUX Fill Dev create failed (${createRes?.status ?? "?"}): ${body}`);
  }

  const prediction = (await createRes.json()) as {
    id: string; status: string; output?: string | string[]; error?: string; urls?: { get: string };
  };

  if (prediction.status === "succeeded") {
    const output = prediction.output;
    const url = Array.isArray(output) ? output[0] : output;
    if (url) return url as string;
  }

  return pollReplicate(
    prediction.id,
    prediction.urls?.get ?? `${REPLICATE_BASE}/predictions/${prediction.id}`,
  );
}

// ---------------------------------------------------------------------------
// Style-based restyle helpers
// ---------------------------------------------------------------------------

const ROOM_LABELS: Record<string, string> = {
  "living-room": "living room",
  kitchen: "kitchen",
  "dining-room": "dining room",
  bedroom: "bedroom",
  bathroom: "bathroom",
  "play-room": "children's play room",
  "home-office": "home office",
};

/**
 * Style-specific additions describing only the SOFT FURNISHINGS and DECOR
 * that will be repainted in the non-structural (white) mask regions.
 * Wall paint, flooring, and windows are excluded — the mask preserves those.
 */
const STYLE_ADDITIONS: Record<string, { name: string; furnishings: string }> = {
  classic: {
    name: "classic traditional",
    furnishings:
      "ornate dark mahogany furniture with deep button-tufted upholstery in burgundy and gold velvet, a richly patterned red-and-gold Persian area rug, gilded mirrors, antique brass table lamps, and floor-length burgundy velvet drapes",
  },
  coastal: {
    name: "coastal beach house",
    furnishings:
      "white slipcovered sofas, light wicker and rattan furniture, a chunky natural jute area rug, sky-blue and sandy-beige throw pillows, driftwood decor, white sheer linen curtains, and nautical accents",
  },
  modern: {
    name: "sleek contemporary modern",
    furnishings:
      "low-profile minimalist furniture in charcoal grey and black leather with polished chrome legs, a bold geometric black-and-white area rug, glass and matte-black side tables, and abstract sculptural decor",
  },
  transitional: {
    name: "transitional",
    furnishings:
      "furniture blending classic silhouettes with crisp contemporary greige upholstery, a subtly patterned area rug in warm taupe, mixed-metal accents in brushed nickel and brass, and layered taupe fabric window panels",
  },
  "warm-minimal": {
    name: "warm minimalist japandi",
    furnishings:
      "low warm-oak furniture with clean organic lines, cream boucle upholstery, a chunky ivory wool area rug, unglazed ceramic vases, pale linen Roman shades, and very few carefully chosen objects with generous empty space",
  },
  organic: {
    name: "organic natural",
    furnishings:
      "curved natural wood furniture, cane and rattan pieces, an earthy textured wool rug in terracotta and moss tones, several large lush potted plants, woven bamboo blinds, and handmade clay and stone decor",
  },
};

function buildRestylePrompt(styleId: string, roomType: string): string {
  const room = ROOM_LABELS[roomType] ?? roomType.replace(/-/g, " ");
  const style = STYLE_ADDITIONS[styleId];
  const name = style?.name ?? styleId.replace(/-/g, " ");
  const furnishings = style?.furnishings ?? `${name} style furniture, rug, and decor`;
  return (
    `A ${room} fully furnished in ${name} interior design style: ${furnishings}. ` +
    `All furniture and decor strictly follow the ${name} aesthetic. ` +
    `Photorealistic professional interior photography, natural lighting, sharp focus.`
  );
}

/**
 * Run the full inpainting pipeline:
 * 1. Grounded SAM → structural mask
 * 2. FLUX Fill Dev → inpaint only the non-structural regions
 */
async function callInteriorDesign(
  sourceUrl: string,
  prompt: string,
  log: { info: (obj: unknown, msg: string) => void },
): Promise<Buffer> {
  log.info({}, "Generating structural mask via Grounded SAM");
  const { maskDataUri, maskPng, sourceBuffer, width, height } =
    await generateInpaintMask(sourceUrl, log);

  log.info({}, "Running FLUX Fill Dev inpainting");
  const outputUrl = await callFluxFillDev(sourceUrl, maskDataUri, prompt);

  const outputRes = await fetch(outputUrl, { signal: AbortSignal.timeout(60_000) });
  if (!outputRes.ok) throw new Error(`Failed to download Replicate output: ${outputRes.status}`);
  const outputBuffer = Buffer.from(await outputRes.arrayBuffer());

  // Paste only the repainted regions onto the untouched source photo so the
  // room's structure keeps the original pixels at full sharpness.
  log.info({}, "Compositing generated regions onto original photo");
  return compositeOntoSource(sourceBuffer, outputBuffer, maskPng, width, height);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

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
 * Uses an inpainting pipeline (Grounded SAM mask + FLUX Fill Dev) so that walls,
 * floors, and windows are pixel-identical to the source.
 */
router.post(
  "/image-gen/restyle",
  async (req: Request, res: Response) => {
    const { storageKey, styleId, roomType } = req.body as { storageKey?: string; styleId?: string; roomType?: string };

    if (!storageKey || !styleId || !roomType) {
      res.status(400).json({ error: "storageKey, styleId, and roomType are required" });
      return;
    }

    if (!STYLE_ADDITIONS[styleId]) {
      res.status(400).json({ error: `Unknown styleId "${styleId}". Valid values: ${Object.keys(STYLE_ADDITIONS).join(", ")}` });
      return;
    }

    const prompt = buildRestylePrompt(styleId, roomType);

    try {
      const sourceUrl = await objectStorageService.getSignedDownloadUrl(storageKey);

      req.log.info({ styleId, storageKey }, "Starting inpainting-based interior-design restyle");

      const imageBuffer = await callInteriorDesign(sourceUrl, prompt, req.log);
      const contentType = "image/jpeg";

      const outputStorageKey = await objectStorageService.uploadBuffer(imageBuffer, contentType);
      const signedOutputUrl = await objectStorageService.getSignedDownloadUrl(outputStorageKey);

      req.log.info({ outputStorageKey, styleId }, "Inpainting restyle complete");
      res.json({ outputUrl: signedOutputUrl, outputStorageKey, styleId });
    } catch (err) {
      req.log.error({ err }, "Error during inpainting restyle");
      res.status(500).json({ error: err instanceof Error ? err.message : "Restyle failed" });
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
      res.json({ storageKey, previewUrl });
    } catch (err) {
      req.log.error({ err }, "Error uploading source image");
      res.status(500).json({ error: "Failed to upload image" });
    }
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
