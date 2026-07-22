import { Router, type IRouter, type Request, type Response } from "express";
import multer from "multer";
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
// Style-based restyle helpers (adirik/interior-design model)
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

// Per-style additions: only paint colour, curtains/blinds, and rugs — nothing structural.
const STYLE_ADDITIONS: Record<string, string> = {
  classic:
    "repaint the walls in warm cream or antique ivory; add floor-length velvet drapes in burgundy or gold; layer a richly patterned Persian or floral area rug on the floor",
  coastal:
    "repaint the walls in soft coastal blue or crisp whitewash; add breezy sheer linen curtains in white or sky blue; place a natural jute or sisal area rug on the floor",
  modern:
    "repaint the walls in crisp white or warm light grey; hang clean roller shades or slim roman blinds in off-white; lay a low-pile geometric area rug in neutral tones",
  transitional:
    "repaint the walls in warm greige or soft off-white; add layered soft fabric window panels; place a transitional patterned area rug in warm neutral tones",
  "warm-minimal":
    "repaint the walls in warm white or warm sand; hang simple linen Roman shades in natural ecru; lay a chunky natural-fiber or boucle area rug",
  organic:
    "repaint the walls in earthy sage green or soft terracotta; hang woven bamboo or rattan blinds; lay an organic textured wool or jute area rug; add one or two potted plants",
};

function buildRestylePrompt(styleId: string, roomType: string): string {
  const room = ROOM_LABELS[roomType] ?? roomType.replace(/-/g, " ");
  const additions = STYLE_ADDITIONS[styleId] ?? `apply ${styleId} style accent additions`;
  return (
    `Photorealistic interior photo of a ${room}. ` +
    `Preserve exactly: walls structure, window frames and glass, floor material, ceiling, all furniture pieces, room layout, and lighting. ` +
    `Make only these specific additions: ${additions}. ` +
    `Do not move or replace any furniture. Do not change flooring, ceiling, or windows.`
  );
}

const INTERIOR_NEGATIVE_PROMPT =
  "lowres, watermark, banner, logo, text, deformed, blurry, out of focus, surreal, ugly, muddy colors, multiple rooms, people, person";

async function callInteriorDesign(
  sourceUrl: string,
  prompt: string,
): Promise<string> {
  // Strength 0.25 keeps the source image as the dominant anchor — FLUX only adds the
  // specific paint/curtain/rug accents described in the prompt without rebuilding the scene.
  return callFlux(sourceUrl, prompt, 0.25, 28);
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
 * Uses the adirik/interior-design Replicate model with style-specific prompts.
 * No JWT auth required — this is a standalone developer tool.
 */
router.post(
  "/image-gen/restyle",
  async (req: Request, res: Response) => {
    const { storageKey, styleId, roomType } = req.body as { storageKey?: string; styleId?: string; roomType?: string };

    if (!storageKey || !styleId || !roomType) {
      res.status(400).json({ error: "storageKey, styleId, and roomType are required" });
      return;
    }

    if (!STYLE_DESCRIPTORS[styleId]) {
      res.status(400).json({ error: `Unknown styleId "${styleId}". Valid values: ${Object.keys(STYLE_DESCRIPTORS).join(", ")}` });
      return;
    }

    const prompt = buildRestylePrompt(styleId, roomType);

    try {
      const sourceUrl = await objectStorageService.getSignedDownloadUrl(storageKey);

      req.log.info({ styleId, storageKey }, "Starting interior-design restyle");

      const outputUrl = await callInteriorDesign(sourceUrl, prompt);

      // Download from Replicate's CDN and store in App Storage
      const imageRes = await fetch(outputUrl, { signal: AbortSignal.timeout(60_000) });
      if (!imageRes.ok) throw new Error(`Failed to download Replicate output: ${imageRes.status}`);
      const imageBuffer = Buffer.from(await imageRes.arrayBuffer());
      const contentType = imageRes.headers.get("content-type") ?? "image/webp";

      const outputStorageKey = await objectStorageService.uploadBuffer(imageBuffer, contentType);
      const signedOutputUrl = await objectStorageService.getSignedDownloadUrl(outputStorageKey);

      req.log.info({ outputStorageKey, styleId }, "Interior-design restyle complete");
      res.json({ outputUrl: signedOutputUrl, outputStorageKey, styleId });
    } catch (err) {
      req.log.error({ err }, "Error during interior-design restyle");
      res.status(500).json({ error: err instanceof Error ? err.message : "Restyle failed" });
    }
  },
);

/**
 * POST /image-gen/upload
 * Accept a multipart image upload, store it in App Storage, return the
 * storageKey and a short-lived signed URL for preview.
 * No JWT auth required — this is a standalone developer tool.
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
 * Accepts a storageKey (from /image-gen/upload), model choice, prompt, and
 * optional parameters. Returns a signed URL for the generated output.
 * Long-running — can take 30–90 s.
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
      // Give Replicate a signed download URL for the source image
      const sourceUrl = await objectStorageService.getSignedDownloadUrl(storageKey);

      req.log.info({ model, prompt, storageKey }, "Starting Replicate generation");

      let outputUrl: string;
      if (model === "flux") {
        outputUrl = await callFlux(sourceUrl, prompt, strength, steps);
      } else {
        outputUrl = await callControlNet(sourceUrl, prompt, negativePrompt, steps);
      }

      // Download the result from Replicate's CDN
      const imageRes = await fetch(outputUrl, { signal: AbortSignal.timeout(60_000) });
      if (!imageRes.ok) throw new Error(`Failed to download Replicate output: ${imageRes.status}`);
      const imageBuffer = Buffer.from(await imageRes.arrayBuffer());
      const contentType = imageRes.headers.get("content-type") ?? "image/webp";

      // Upload to App Storage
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
