import { Router, type IRouter, type Request, type Response } from "express";
import multer from "multer";
import sharp from "sharp";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { ProcessImageBody } from "@workspace/api-zod";

// ---------------------------------------------------------------------------
// Replicate helpers
// ---------------------------------------------------------------------------

const REPLICATE_BASE = "https://api.replicate.com/v1";

async function pollReplicate(predictionId: string, getUrl: string): Promise<string> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("REPLICATE_API_TOKEN is not set");

  const maxAttempts = 90; // up to ~3 minutes
  type Prediction = { id: string; status: string; output?: string | string[]; error?: string; urls?: { get: string } };
  let prediction: Prediction = { id: predictionId, status: "starting", urls: { get: getUrl } };

  for (let i = 0; i < maxAttempts; i++) {
    if (prediction.status === "succeeded") break;
    if (prediction.status === "failed" || prediction.status === "canceled") {
      throw new Error(`Replicate prediction ${prediction.status}: ${prediction.error ?? "unknown error"}`);
    }
    await new Promise((r) => setTimeout(r, 2000));
    const pollUrl = prediction.urls?.get ?? `${REPLICATE_BASE}/predictions/${prediction.id}`;
    const pollRes = await fetch(pollUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!pollRes.ok) throw new Error(`Replicate poll failed (${pollRes.status})`);
    prediction = (await pollRes.json()) as Prediction;
  }

  if (prediction.status !== "succeeded") throw new Error("Replicate prediction timed out");

  const output = prediction.output;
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
 * Text prompts for structural room elements that should NOT be repainted.
 * CLIPSeg returns a high-value (bright) heatmap wherever the image matches.
 */
const STRUCTURAL_PROMPTS = [
  "wall",
  "floor",
  "ceiling",
  "window",
  "door",
  "baseboard",
];

/** Pixel brightness threshold (0-255) to classify a CLIPSeg hit as "structural". */
const CLIPSEG_THRESHOLD = 70;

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
 * Run a single CLIPSeg pass on the image for a given text query.
 * Returns the URL of the grayscale probability-map PNG produced by Replicate.
 */
async function runClipSeg(imageUrl: string, text: string): Promise<string> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("REPLICATE_API_TOKEN is not set");

  // Accounts without a payment method are throttled to 6 predictions/min with a
  // burst of 1, so retry on 429 honoring Replicate's retry_after hint.
  const maxAttempts = 6;
  let createRes: globalThis.Response | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    createRes = await fetch(`${REPLICATE_BASE}/models/lucataco/clipseg/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Prefer: "wait=30",
      },
      body: JSON.stringify({
        input: { image: imageUrl, text },
      }),
      signal: AbortSignal.timeout(60_000),
    });

    if (createRes.status !== 429) break;

    const body = await createRes.text();
    if (attempt === maxAttempts) {
      throw new Error(`CLIPSeg create failed (429) after ${maxAttempts} attempts: ${body}`);
    }
    await new Promise((r) => setTimeout(r, rateLimitWaitMs(body)));
  }

  if (!createRes || !createRes.ok) {
    const body = createRes ? await createRes.text() : "no response";
    throw new Error(`CLIPSeg create failed (${createRes?.status ?? "?"}): ${body}`);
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

/**
 * Build a binary inpaint mask from the source image using CLIPSeg segmentation.
 *
 * The mask uses the FLUX Fill Dev convention:
 *   - White (255) = repaint this area  (furniture, soft furnishings, decor)
 *   - Black (0)   = keep this area     (walls, floor, ceiling, windows)
 *
 * Returns the mask as a base64 data-URI PNG ready to pass to FLUX Fill Dev.
 */
async function generateInpaintMask(imageUrl: string, log: { info: (obj: unknown, msg: string) => void }): Promise<string> {
  // --- 1. Fetch source image to learn its dimensions ---
  const sourceRes = await fetch(imageUrl, { signal: AbortSignal.timeout(30_000) });
  if (!sourceRes.ok) throw new Error(`Failed to fetch source image (${sourceRes.status})`);
  const sourceBuffer = Buffer.from(await sourceRes.arrayBuffer());
  const { width, height } = await sharp(sourceBuffer).metadata();
  if (!width || !height) throw new Error("Could not determine source image dimensions");

  log.info({ width, height, prompts: STRUCTURAL_PROMPTS }, "Running CLIPSeg segmentation passes");

  // --- 2. Run CLIPSeg passes sequentially — parallel fan-out instantly trips the
  // 6-requests/min (burst 1) rate limit on Replicate accounts without a payment method ---
  const mapUrls: string[] = [];
  for (const text of STRUCTURAL_PROMPTS) {
    mapUrls.push(await runClipSeg(imageUrl, text));
  }

  // --- 3. Download each probability map and extract raw grayscale pixels ---
  const rawMaps = await Promise.all(
    mapUrls.map(async (url) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`Failed to fetch CLIPSeg output (${res.status})`);
      const buf = Buffer.from(await res.arrayBuffer());
      return sharp(buf)
        .grayscale()
        .resize(width, height, { fit: "fill" })
        .raw()
        .toBuffer();
    }),
  );

  // --- 4. Union all structural maps ---
  // A pixel is "structural" (black in final mask) if ANY map exceeds the threshold.
  const totalPixels = width * height;
  const structuralPixels = new Uint8Array(totalPixels); // 0 = non-structural, 255 = structural

  for (const mapBuf of rawMaps) {
    for (let i = 0; i < totalPixels; i++) {
      if ((mapBuf[i] ?? 0) > CLIPSEG_THRESHOLD) {
        structuralPixels[i] = 255;
      }
    }
  }

  // --- 5. Invert: structural → black (preserve), non-structural → white (repaint) ---
  const maskPixels = Buffer.alloc(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    maskPixels[i] = structuralPixels[i] > 0 ? 0 : 255;
  }

  // --- 6. Smooth edges to avoid hard artefact borders ---
  const maskPng = await sharp(maskPixels, {
    raw: { width, height, channels: 1 },
  })
    .blur(5)          // soft Gaussian blur
    .threshold(128)   // re-binarise after blur
    .png()
    .toBuffer();

  return `data:image/png;base64,${maskPng.toString("base64")}`;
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

  // Same 429 retry as CLIPSeg — this is the 7th request in the same rate-limit window.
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
const STYLE_ADDITIONS: Record<string, string> = {
  classic:
    "floor-length velvet drapes in burgundy or deep gold; a richly patterned Persian or floral area rug; ornate furniture with dark mahogany finishes and tufted upholstery; decorative vases, gilded mirrors, and classic table lamps",
  coastal:
    "breezy sheer linen curtains in white or sky blue; a natural jute or sisal area rug; light wicker and rattan furniture; coastal decorative accessories including driftwood pieces and soft blue accents",
  modern:
    "clean roller shades or slim roman blinds in off-white; a low-pile geometric area rug in neutral tones; sleek minimalist furniture with clean metal or concrete-effect finishes; simple sculptural accessories",
  transitional:
    "layered soft fabric window panels in warm taupe; a transitional patterned area rug in warm neutral tones; furniture blending classic silhouettes and contemporary upholstery; subtle decorative accessories in mixed metals",
  "warm-minimal":
    "simple linen Roman shades in natural ecru; a chunky natural-fiber or boucle area rug; warm-toned minimal furniture with clean organic forms; a few carefully chosen ceramic and wooden accessories",
  organic:
    "woven bamboo or rattan window blinds; an organic textured wool or jute area rug; natural wood furniture with organic curved forms; one or two large potted plants and earth-toned decorative elements",
};

function buildRestylePrompt(styleId: string, roomType: string): string {
  const room = ROOM_LABELS[roomType] ?? roomType.replace(/-/g, " ");
  const additions = STYLE_ADDITIONS[styleId] ?? `${styleId} style soft furnishings and decor`;
  return (
    `Photorealistic interior design photo of a ${room}. ` +
    `Redesigned with ${additions}. ` +
    `High quality professional interior photography, natural lighting, sharp focus.`
  );
}

/**
 * Run the full inpainting pipeline:
 * 1. CLIPSeg → structural mask
 * 2. FLUX Fill Dev → inpaint only the non-structural regions
 */
async function callInteriorDesign(
  sourceUrl: string,
  prompt: string,
  log: { info: (obj: unknown, msg: string) => void },
): Promise<string> {
  log.info({}, "Generating structural mask via CLIPSeg");
  const maskDataUri = await generateInpaintMask(sourceUrl, log);

  log.info({}, "Running FLUX Fill Dev inpainting");
  return callFluxFillDev(sourceUrl, maskDataUri, prompt);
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
 * Uses an inpainting pipeline (CLIPSeg mask + FLUX Fill Dev) so that walls,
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

      const outputUrl = await callInteriorDesign(sourceUrl, prompt, req.log);

      // Download from Replicate's CDN and store in App Storage
      const imageRes = await fetch(outputUrl, { signal: AbortSignal.timeout(60_000) });
      if (!imageRes.ok) throw new Error(`Failed to download Replicate output: ${imageRes.status}`);
      const imageBuffer = Buffer.from(await imageRes.arrayBuffer());
      const contentType = imageRes.headers.get("content-type") ?? "image/webp";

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
