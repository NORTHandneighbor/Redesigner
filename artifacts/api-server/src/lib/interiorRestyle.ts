import sharp from "sharp";
import fs from "fs";
import path from "path";

/**
 * Shared interior-restyle pipeline used by both the web app (imageGen routes)
 * and the mobile app (homeImageVariants restyle route):
 *
 *   1. Grounded SAM → structural mask (walls/floor/ceiling/windows/doors)
 *   2. FLUX Fill Dev → inpaint only the non-structural regions
 *
 * The FLUX output is returned as one cohesive render: the mask keeps the
 * room's structure very close to the original while the whole image shares
 * consistent lighting.
 */

export const REPLICATE_BASE = "https://api.replicate.com/v1";

/**
 * Poll a Replicate prediction until it succeeds and return its complete output
 * (which may be a single URL or an array of URLs). Transient poll failures
 * (429/5xx/network) are retried a bounded number of times.
 */
export async function pollReplicateOutput(predictionId: string, getUrl: string): Promise<string | string[]> {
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
export async function pollReplicate(predictionId: string, getUrl: string): Promise<string> {
  const output = await pollReplicateOutput(predictionId, getUrl);
  const url = Array.isArray(output) ? output[0] : output;
  if (!url) throw new Error("Replicate returned no output URL");
  return url;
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

export type PipelineLogger = { info: (obj: unknown, msg: string) => void };

/**
 * Build a binary inpaint mask from the source image using Grounded SAM segmentation.
 *
 * The mask uses the FLUX Fill Dev convention:
 *   - White (255) = repaint this area  (furniture, soft furnishings, decor)
 *   - Black (0)   = keep this area     (walls, floor, ceiling, windows)
 *
 * Returns the mask as a base64 data-URI PNG ready to pass to FLUX Fill Dev.
 */
async function generateInpaintMask(imageUrl: string, log: PipelineLogger): Promise<{
  maskDataUri: string;
}> {
  // --- 1. Fetch source image to learn its dimensions ---
  const sourceRes = await fetch(imageUrl, { signal: AbortSignal.timeout(30_000) });
  if (!sourceRes.ok) throw new Error(`Failed to fetch source image (${sourceRes.status})`);
  const sourceBuffer = Buffer.from(await sourceRes.arrayBuffer());
  const { width, height } = await sharp(sourceBuffer).metadata();
  if (!width || !height) throw new Error("Could not determine source image dimensions");

  // The mask MUST match the source image pixel-for-pixel: FLUX Fill Dev is
  // given the original image URL, so the mask is resized to the source's
  // exact dimensions (no cap) to keep the two inputs aligned.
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
  };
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
// Style-based restyle prompt helpers
// ---------------------------------------------------------------------------

export const ROOM_LABELS: Record<string, string> = {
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
export const STYLE_ADDITIONS: Record<string, { name: string; furnishings: string }> = {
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

export interface RoomDimensions {
  widthFt?: number;
  lengthFt?: number;
  ceilingHeightFt?: number;
}

/**
 * Validate and normalize a client-supplied `dimensions` object.
 * Each field is optional but, when present, must be a finite positive number
 * within sensible bounds (width/length 1–200 ft, ceiling 4–50 ft).
 * Returns { ok: true, dims } (undefined when nothing usable was supplied)
 * or { ok: false, error } describing the first invalid field.
 */
export function parseRoomDimensions(
  raw: unknown,
): { ok: true; dims?: RoomDimensions } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "dimensions must be an object" };
  }
  const input = raw as Record<string, unknown>;
  const bounds: Record<keyof RoomDimensions, { min: number; max: number; label: string }> = {
    widthFt: { min: 1, max: 200, label: "widthFt" },
    lengthFt: { min: 1, max: 200, label: "lengthFt" },
    ceilingHeightFt: { min: 4, max: 50, label: "ceilingHeightFt" },
  };
  const dims: RoomDimensions = {};
  for (const key of Object.keys(bounds) as (keyof RoomDimensions)[]) {
    const value = input[key];
    if (value === undefined || value === null) continue;
    const { min, max, label } = bounds[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      return { ok: false, error: `${label} must be a number between ${min} and ${max}` };
    }
    dims[key] = Math.round(value * 10) / 10;
  }
  return { ok: true, dims: Object.keys(dims).length > 0 ? dims : undefined };
}

export function describeDimensions(dims?: RoomDimensions): string {
  if (!dims) return "";
  const parts: string[] = [];
  if (dims.widthFt && dims.lengthFt) {
    parts.push(`approximately ${dims.widthFt} by ${dims.lengthFt} feet`);
  } else if (dims.widthFt || dims.lengthFt) {
    parts.push(`approximately ${dims.widthFt ?? dims.lengthFt} feet across`);
  }
  if (dims.ceilingHeightFt) {
    parts.push(`with ${dims.ceilingHeightFt}-foot ceilings`);
  }
  if (parts.length === 0) return "";
  return `The room measures ${parts.join(" ")}; all furniture is realistically sized and proportioned for a room of these dimensions. `;
}

// ---------------------------------------------------------------------------
// Room_Rules.md — brand guidelines loaded fresh on every redesign request
// ---------------------------------------------------------------------------

/** Find Room_Rules.md by climbing from cwd (works in dev and deployment). */
function findRoomRulesFile(): string | null {
  let dir = process.cwd();
  for (let i = 0; i < 5; i++) {
    const candidate = path.join(dir, "Room_Rules.md");
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** Extract the fenced code block that follows a given markdown heading. */
function extractCodeBlockAfter(markdown: string, headingPattern: RegExp): string | null {
  const headingMatch = headingPattern.exec(markdown);
  if (!headingMatch) return null;
  const rest = markdown.slice(headingMatch.index + headingMatch[0].length);
  const blockMatch = /```\n?([\s\S]*?)```/.exec(rest);
  if (!blockMatch) return null;
  return blockMatch[1].replace(/\s+/g, " ").trim();
}

/**
 * Read Room_Rules.md and distill it into prompt guidance:
 *  - the Section 2 architecture-preservation clause
 *  - the brand style summary
 *  - the Section 4 negative list, phrased as "avoid" guidance (FLUX Fill has
 *    no separate negative-prompt input)
 * Returns "" when the file is missing so restyles never break because of it.
 */
export function loadRoomRulesGuidance(): string {
  try {
    const file = findRoomRulesFile();
    if (!file) return "";
    const md = fs.readFileSync(file, "utf-8");

    const parts: string[] = [];

    const architectureClause = extractCodeBlockAfter(md, /##\s*2\.[^\n]*\n/);
    if (architectureClause) {
      parts.push(
        architectureClause.replace(
          "Change only: [the specific requested elements].",
          "Change only the furniture, soft furnishings, and decor.",
        ),
      );
    }

    parts.push(
      "Brand style: warm American traditional, organic texture, restrained modern simplicity, " +
        "collected-over-time character, layered warm lighting (lamps and sconces, never blasted overhead light), " +
        "intentional sparing greenery, negative space. " +
        "Echo: something old-looking + something natural + something soft + something living + negative space.",
    );

    const negative = extractCodeBlockAfter(md, /##\s*4\.[^\n]*\n/);
    if (negative) {
      // Keep the avoid-list compact so it cannot crowd out the style content
      // within FLUX Fill's ~512-token prompt budget.
      const negItems = negative.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12);
      parts.push(`Strictly avoid: ${negItems.join(", ")}.`);
    }

    // Hard cap the total guidance so the style/room/dimensions text always fits.
    const guidance = parts.join(" ");
    const MAX_GUIDANCE_CHARS = 1100;
    return (guidance.length > MAX_GUIDANCE_CHARS ? guidance.slice(0, MAX_GUIDANCE_CHARS) : guidance) + " ";
  } catch {
    return ""; // never let missing/broken rules take down the pipeline
  }
}

export function buildRestylePrompt(styleId: string, roomType: string, dimensions?: RoomDimensions): string {
  const room = ROOM_LABELS[roomType] ?? roomType.replace(/-/g, " ");
  const style = STYLE_ADDITIONS[styleId];
  const name = style?.name ?? styleId.replace(/-/g, " ");
  const furnishings = style?.furnishings ?? `${name} style furniture, rug, and decor`;
  // Style/room/dimensions first so the task-specific content is never the part
  // that gets truncated; brand guidance from Room_Rules.md follows.
  return (
    `A ${room} fully furnished in ${name} interior design style: ${furnishings}. ` +
    `All furniture and decor strictly follow the ${name} aesthetic. ` +
    describeDimensions(dimensions) +
    `Photorealistic professional interior photography, natural lighting, sharp focus. ` +
    loadRoomRulesGuidance()
  );
}

/**
 * Run the full inpainting pipeline:
 * 1. Grounded SAM → structural mask
 * 2. FLUX Fill Dev → inpaint only the non-structural regions
 *
 * The FLUX Fill output is returned directly (no cut-and-paste compositing) so
 * the result is one cohesive render: the mask keeps the room's structure very
 * close to the original while the whole image shares consistent lighting.
 */
export async function callInteriorDesign(
  sourceUrl: string,
  prompt: string,
  log: PipelineLogger,
): Promise<Buffer> {
  log.info({}, "Generating structural mask via Grounded SAM");
  const { maskDataUri } = await generateInpaintMask(sourceUrl, log);

  log.info({}, "Running FLUX Fill Dev inpainting");
  const outputUrl = await callFluxFillDev(sourceUrl, maskDataUri, prompt);

  const outputRes = await fetch(outputUrl, { signal: AbortSignal.timeout(60_000) });
  if (!outputRes.ok) throw new Error(`Failed to download Replicate output: ${outputRes.status}`);
  const outputBuffer = Buffer.from(await outputRes.arrayBuffer());

  // FLUX returns webp; callers upload the result as image/jpeg, so transcode
  // to keep the stored content type accurate.
  return sharp(outputBuffer).jpeg({ quality: 92 }).toBuffer();
}
