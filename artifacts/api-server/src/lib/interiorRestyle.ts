import sharp from "sharp";
import fs from "fs";
import path from "path";

/**
 * Shared interior-restyle pipeline used by both the web app (imageGen routes)
 * and the mobile app (homeImageVariants restyle route):
 *
 *   FLUX Kontext Pro instruction-based photo edit (Photo-Lock Mode per Room_Rules.md)
 *
 * The FLUX output is returned as one cohesive render: the edit instruction keeps the
 * room's structure very close to the original while the whole image shares
 * consistent lighting.
 */

export const REPLICATE_BASE = "https://api.replicate.com/v1";

/**
 * A Replicate provider failure that has been mapped to a user-safe message.
 * Routes should catch this and respond with 502 + userMessage so no raw
 * provider text reaches the client.
 */
export class ProviderError extends Error {
  readonly userMessage: string;
  constructor(userMessage: string, internalDetail?: string) {
    super(internalDetail ?? userMessage);
    this.name = "ProviderError";
    this.userMessage = userMessage;
  }
}

/** Classify a raw Replicate failure message into a user-safe ProviderError. */
function classifyProviderFailure(raw: string): ProviderError {
  const lower = raw.toLowerCase();
  if (lower.includes("nsfw") || lower.includes("safety") || lower.includes("content policy") || lower.includes("inappropriate")) {
    return new ProviderError(
      "Your photo couldn't be processed — the AI flagged it for content safety. Try a different image.",
      raw,
    );
  }
  return new ProviderError(
    "The AI couldn't complete the redesign. Please try again.",
    raw,
  );
}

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
      const raw = prediction.error ?? "unknown error";
      throw classifyProviderFailure(raw);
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

  if (prediction.status !== "succeeded") {
    throw new ProviderError(
      "The AI took too long to respond. Please try again.",
      "Replicate prediction timed out",
    );
  }
  if (!prediction.output) {
    throw new ProviderError(
      "The AI couldn't complete the redesign. Please try again.",
      "Replicate returned no output",
    );
  }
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
// Photo-edit pipeline helpers
// ---------------------------------------------------------------------------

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

export type PipelineLogger = { info: (obj: unknown, msg: string) => void };

/** Pinned version of nightmareai/real-esrgan (community models require /predictions + version). */
const REAL_ESRGAN_VERSION =
  "b3ef194191d13140337468c916c2c5b96dd0cb06dffc032a022a31807f6a5ea8";

/**
 * Upscale the Kontext output 2x with Real-ESRGAN. Kontext returns ~1.2 MP
 * images that look soft next to a real photo; upscaling restores the crisp,
 * clear-photograph quality. Failure falls back to the original URL so an
 * upscaler outage never breaks restyles.
 */
async function upscaleImage(imageUrl: string, log: PipelineLogger): Promise<string> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("REPLICATE_API_TOKEN is not set");
  try {
    const maxAttempts = 4;
    let createRes: globalThis.Response | undefined;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      createRes = await fetch(`${REPLICATE_BASE}/predictions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Prefer: "wait=30",
        },
        body: JSON.stringify({
          version: REAL_ESRGAN_VERSION,
          input: { image: imageUrl, scale: 2, face_enhance: false },
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (createRes.status !== 429) break;
      const body = await createRes.text();
      if (attempt === maxAttempts) throw new Error(`Real-ESRGAN create failed (429): ${body}`);
      await new Promise((r) => setTimeout(r, rateLimitWaitMs(body)));
    }
    if (!createRes || !createRes.ok) {
      throw new Error(`Real-ESRGAN create failed (${createRes?.status ?? "?"})`);
    }
    const prediction = (await createRes.json()) as {
      id: string; status: string; output?: string | string[]; urls?: { get: string };
    };
    if (prediction.status === "succeeded") {
      const url = Array.isArray(prediction.output) ? prediction.output[0] : prediction.output;
      if (url) return url;
    }
    return await pollReplicate(
      prediction.id,
      prediction.urls?.get ?? `${REPLICATE_BASE}/predictions/${prediction.id}`,
    );
  } catch (err) {
    log.info({ err: String(err) }, "Upscale failed; using original resolution");
    return imageUrl;
  }
}

/**
 * Call FLUX Kontext Pro — instruction-based photo editing that preserves
 * camera angle, walls, windows, and proportions while changing only what the
 * prompt asks for. This is the model Room_Rules.md Section 1 mandates for
 * editing a real room photo (Photo-Lock Mode); it produces one cohesive
 * photorealistic render with no mask seams.
 */
async function callFluxKontext(imageUrl: string, prompt: string): Promise<string> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("REPLICATE_API_TOKEN is not set");

  // 429 retry — protects against burst rate limits on the user's account.
  const maxAttempts = 6;
  let createRes: globalThis.Response | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    createRes = await fetch(
      `${REPLICATE_BASE}/models/black-forest-labs/flux-kontext-pro/predictions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Prefer: "wait=30",
        },
        body: JSON.stringify({
          input: {
            input_image: imageUrl,
            prompt,
            aspect_ratio: "match_input_image",
            output_format: "jpg",
            safety_tolerance: 2,
          },
        }),
        signal: AbortSignal.timeout(60_000),
      },
    );

    if (createRes.status !== 429) break;

    const body = await createRes.text();
    if (attempt === maxAttempts) {
      throw new ProviderError("The AI image service is busy right now. Please try again in a minute.", `FLUX Kontext create failed (429) after ${maxAttempts} attempts: ${body}`);
    }
    await new Promise((r) => setTimeout(r, rateLimitWaitMs(body)));
  }

  if (!createRes || !createRes.ok) {
    const status = createRes?.status ?? 0;
    const body = createRes ? await createRes.text() : "no response";
    if (status === 402) {
      throw new ProviderError(
        "The AI service is temporarily unavailable — quota limit reached. Please try again in a few minutes.",
        `FLUX Kontext 402: ${body}`,
      );
    }
    throw classifyProviderFailure(`FLUX Kontext create failed (${status}): ${body}`);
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
 * Pick the products that get a photo-guided insertion pass, in catalog-match
 * order, keeping only products that actually have a photo. Capped because
 * each product costs one model call.
 */
export function selectInsertionProducts(items: CatalogPromptItem[], cap = 6): CatalogPromptItem[] {
  return items.filter((i) => (i.imageUrls ?? []).length > 0).slice(0, cap);
}

/**
 * Multi-image photo edit via Google Nano Banana (Gemini image editing on
 * Replicate). Used when catalog products have reference photos: the room
 * photo goes first, followed by product photos (other angles / details) so
 * the model can render the actual pieces faithfully.
 */
async function callNanoBanana(imageUrls: string[], prompt: string): Promise<string> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("REPLICATE_API_TOKEN is not set");

  const maxAttempts = 6;
  let createRes: globalThis.Response | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    createRes = await fetch(`${REPLICATE_BASE}/models/google/nano-banana/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Prefer: "wait=30",
      },
      body: JSON.stringify({
        input: {
          prompt,
          image_input: imageUrls,
          output_format: "jpg",
          // Keep the output canvas identical to the room photo — any other
          // ratio forces the model to outpaint, i.e. invent walls, doors,
          // and wider windows to fill the new frame.
          aspect_ratio: "match_input_image",
        },
      }),
      signal: AbortSignal.timeout(60_000),
    });

    if (createRes.status !== 429) break;

    const body = await createRes.text();
    if (attempt === maxAttempts) {
      throw new ProviderError("The AI image service is busy right now. Please try again in a minute.", `Nano Banana create failed (429) after ${maxAttempts} attempts: ${body}`);
    }
    await new Promise((r) => setTimeout(r, rateLimitWaitMs(body)));
  }

  if (!createRes || !createRes.ok) {
    const status = createRes?.status ?? 0;
    const body = createRes ? await createRes.text() : "no response";
    if (status === 402) {
      throw new ProviderError(
        "The AI service is temporarily unavailable — quota limit reached. Please try again in a few minutes.",
        `Nano Banana 402: ${body}`,
      );
    }
    throw classifyProviderFailure(`Nano Banana create failed (${status}): ${body}`);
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

/** Per-category scores from Room_Rules.md §12 vision-grader response schema. */
export interface StructuralGradeScores {
  /** Camera, perspective, walls, windows, doors, openings — /30 */
  architecture_camera: number;
  /** Room function and required circulation — /15 */
  function_must_keep: number;
  /** Design style clearly recognizable — /20 */
  style_legibility: number;
  /** Distinct from generic neutral room — /10 */
  style_separation: number;
  /** Furniture scale and layout believable — /10 */
  scale_layout: number;
  /** Materials and construction realistic — /5 */
  buildability: number;
  /** Looks like a real photograph — /5 */
  photorealism: number;
  /** Warm, restrained, timeless quality — /5 */
  brand_quality: number;
}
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
 * the photo edit swaps in. Wall paint, flooring, and windows are excluded —
 * the architecture clause preserves those.
 *
 * Each style also carries an editorial layer (thesis, requiredSignals,
 * paletteMaterials, forms, avoid) adapted from the RoomLock design system.
 * Style IDs are unchanged — only the prompt content is richer.
 */
export interface StyleAddition {
  name: string;
  furnishings: string;
  thesis: string;
  requiredSignals: string[];
  paletteMaterials: string[];
  forms: string[];
  avoid: string[];
}

export const STYLE_ADDITIONS: Record<string, StyleAddition> = {
  classic: {
    name: "Collected Classic",
    furnishings:
      "tailored traditional furniture in warm walnut and aged oak with cream, tobacco, and deep-blue upholstery in wool, linen, and leather, one restrained pattern family, a collected mix of art and objects, brass and bronze accents, and classic casegoods with turned or tapered legs",
    thesis:
      "Timeless American tradition that feels gathered over time, tailored rather than ornate.",
    requiredSignals: [
      "traditional proportions",
      "tailored upholstery",
      "warm wood",
      "one restrained pattern family",
      "warm or aged metal",
      "collected art or objects",
    ],
    paletteMaterials: [
      "cream",
      "parchment",
      "putty",
      "tobacco",
      "deep blue",
      "muted green",
      "walnut",
      "aged oak",
      "wool",
      "linen",
      "leather",
      "marble",
      "brass",
      "bronze",
    ],
    forms: [
      "turned or tapered legs",
      "framed cabinetry",
      "classic casegoods",
      "graceful curves",
      "balanced symmetry with slight looseness",
    ],
    avoid: [
      "Victorian theatricality",
      "excessive tufting",
      "carved furniture overload",
      "heavy burgundy drapes",
      "matching furniture sets",
      "theme-room historicism",
    ],
  },
  coastal: {
    name: "Relaxed Coastal",
    furnishings:
      "slipcovered or softly tailored seating in relaxed linen, pale sun-washed oak and driftwood-toned furniture, cane and seagrass woven accents, soft fog-blue and sea-glass green textiles over chalk and sand neutrals, and light open silhouettes",
    thesis:
      "Airy, tailored ease shaped by light, natural fibers, and quiet coastal color, never beach themed.",
    requiredSignals: [
      "pale or sun-washed wood",
      "relaxed linen",
      "woven fiber",
      "soft blue-green or mineral accents",
      "light visual weight",
      "casual but tailored furniture",
    ],
    paletteMaterials: [
      "chalk",
      "oyster",
      "sand",
      "fog blue",
      "sea-glass green",
      "driftwood",
      "pale oak",
      "limestone",
      "linen",
      "cotton",
      "cane",
      "seagrass",
    ],
    forms: [
      "slipcovered or softly tailored seating",
      "simple cabinetry",
      "light frames",
      "woven accents",
      "open silhouettes",
    ],
    avoid: [
      "anchors",
      "shells",
      "coral displays",
      "navy-and-white stripe overload",
      "rope decor",
      "turquoise themes",
      "generic vacation-rental styling",
    ],
  },
  modern: {
    name: "Refined Modern",
    furnishings:
      "clean-lined low-profile seating in warm white, camel, and charcoal, walnut and oak casegoods with slab fronts, honed stone and glass surfaces, blackened-steel accents, strong negative space, and one or two sculptural focal points such as graphic lighting or art",
    thesis:
      "Clean architectural clarity softened by natural materials and a few sculptural moments.",
    requiredSignals: [
      "crisp geometry",
      "low visual clutter",
      "controlled contrast",
      "flat or minimal profiles",
      "one or two sculptural focal points",
      "graphic lighting or art",
    ],
    paletteMaterials: [
      "warm white",
      "camel",
      "espresso",
      "charcoal",
      "muted earth",
      "walnut",
      "oak",
      "honed stone",
      "glass",
      "plaster",
      "blackened steel",
    ],
    forms: [
      "clean-lined seating",
      "slab or flat-front cabinetry",
      "simple planes",
      "strong negative space",
      "precise proportions",
    ],
    avoid: [
      "cold glossy minimalism",
      "all-black rooms",
      "sterile white boxes",
      "chrome overload",
      "random curves",
      "ultra-trendy blob furniture",
      "generic luxury-hotel styling",
    ],
  },
  transitional: {
    name: "Warm Transitional",
    furnishings:
      "seating with clean-track or softly rolled arms in creamy neutral and warm taupe linen and wool, a balanced mix of clean and classic silhouettes in walnut and natural wood, restrained curves, quiet contrast, limited pattern, dusty blue or green accents, and warm metals",
    thesis:
      "Traditional comfort simplified with cleaner lines and a balanced mix of old and new.",
    requiredSignals: [
      "familiar proportions",
      "simplified millwork",
      "tailored comfort",
      "mixed clean and classic silhouettes",
      "quiet contrast",
      "limited pattern",
    ],
    paletteMaterials: [
      "creamy neutral",
      "mushroom",
      "warm taupe",
      "walnut",
      "soft charcoal",
      "dusty blue or green",
      "linen",
      "wool",
      "natural wood",
      "understated stone",
      "warm metals",
    ],
    forms: [
      "clean-track or softly rolled arms",
      "simple framed cabinetry",
      "restrained curves",
      "classic layout with edited details",
    ],
    avoid: [
      "builder-beige sameness",
      "catalog coordination",
      "gray-on-gray",
      "excessive farmhouse cues",
      "modern pieces unrelated to the architecture",
    ],
  },
  "warm-minimal": {
    name: "Quiet Minimal",
    furnishings:
      "low-profile furniture in pale and medium warm wood with simple volumes and subtle curves, bone, oat, and clay tonal layers in linen and wool, sparing boucle, travertine and plaster-like tactile surfaces, disciplined storage, and a low object count with generous breathing room",
    thesis:
      "Calm, warm restraint where every object earns its place and texture carries the room.",
    requiredSignals: [
      "generous visual breathing room",
      "low object count",
      "tonal depth",
      "soft light",
      "gentle geometry",
      "tactile surfaces",
      "concealed or disciplined storage",
    ],
    paletteMaterials: [
      "bone",
      "chalk",
      "oat",
      "clay",
      "mushroom",
      "pale or medium warm wood",
      "limewash or plaster-like surfaces",
      "linen",
      "boucle used sparingly",
      "wool",
      "travertine",
    ],
    forms: [
      "simple volumes",
      "subtle curves",
      "low-profile furniture",
      "quiet asymmetry",
      "uninterrupted surfaces",
    ],
    avoid: [
      "empty beige boxes",
      "monastic coldness",
      "tiny scattered decor",
      "stark black accents everywhere",
      "trend-driven arches",
      "boucle on every piece",
      "artlessness",
    ],
  },
  organic: {
    name: "Organic Modern",
    furnishings:
      "substantial but simple modern furniture in walnut and expressive oak, irregular sculptural tables and objects in stone and ceramics, clay, flax, and moss textiles in linen and wool, rounded edges balanced by clean lines, sculptural lighting, hand-forged metal, and living or handcrafted elements",
    thesis:
      "Grounded modern structure animated by tactile natural materials and sculptural irregularity.",
    requiredSignals: [
      "modern foundation",
      "pronounced material texture",
      "natural stone or wood grain",
      "sculptural forms",
      "earthy contrast",
      "asymmetry",
      "living or handcrafted elements",
    ],
    paletteMaterials: [
      "clay",
      "flax",
      "bark",
      "moss",
      "charcoal",
      "warm cream",
      "walnut",
      "expressive oak",
      "stone",
      "linen",
      "wool",
      "ceramics",
      "hand-forged metal",
    ],
    forms: [
      "substantial but simple furniture",
      "irregular tables or objects",
      "rounded edges balanced by clean architecture",
      "sculptural lighting",
    ],
    avoid: [
      "plants as the only organic cue",
      "boho clutter",
      "rattan overload",
      "beige-on-beige",
      "raw-edge wood on every surface",
      "spa-catalog sameness",
    ],
  },
};

/**
 * Lighting/atmosphere moods (RoomLock). Mood affects brightness and contrast
 * only and must never override the chosen style. `warm-collected` is the
 * default and matches the app's historical Room_Rules mood behavior.
 */
export const MOODS: Record<string, { label: string; direction: string }> = {
  "light-timeless": {
    label: "Light + Timeless",
    direction:
      "Brighter daylight, lighter values, soft contrast, airy but not washed out. Mood affects brightness and contrast only and must not override style.",
  },
  "warm-collected": {
    label: "Warm + Collected",
    direction:
      "Warm balanced exposure, layered tonal depth, gentle shadow, and inviting evening-ready warmth. Mood affects brightness and contrast only and must not override style.",
  },
  "moody-cozy": {
    label: "Moody + Cozy",
    direction:
      "Deeper values, richer contrast, focused pools of warm light, and intimate atmosphere. Moody does not mean every wall or cabinet is dark. Mood must not override style.",
  },
};

export const DEFAULT_MOOD_ID = "warm-collected";

/**
 * Validate an optional client-supplied moodId. Missing/empty ⇒ default mood
 * (historical behavior). Unknown values are rejected so a typo never silently
 * changes the render.
 */
export function parseMoodId(
  raw: unknown,
): { ok: true; moodId: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, moodId: DEFAULT_MOOD_ID };
  }
  if (typeof raw !== "string" || !MOODS[raw]) {
    return {
      ok: false,
      error: `moodId must be one of: ${Object.keys(MOODS).join(", ")}`,
    };
  }
  return { ok: true, moodId: raw };
}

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
export interface RoomRulesGuidance {
  architectureClause: string;
  designDirection: string;
  defaultMoodId: string;
  moodFragment: string;
  avoidList: string;
}

/**
 * Read Room_Rules.md fresh and extract the pieces the Section 6 master
 * template asks for:
 *  - the Section 2 architecture-preservation clause
 *  - the Section 5 default mood ("Mood 2 — Warm + Collected", the brand's
 *    stated home base when no mood is specified)
 *  - the Section 4 negative list (compact, phrased as avoid guidance)
 * Every field falls back to a sensible built-in so a missing/broken file
 * never breaks restyles.
 */
export function loadRoomRulesGuidance(): RoomRulesGuidance {
  const fallback: RoomRulesGuidance = {
    architectureClause:
      "Preserve the exact camera position, perspective, and crop. Do not move, add, or remove windows " +
      "or doors. Do not alter walls, ceiling height, room dimensions, flooring, trim, fireplaces, or " +
      "built-ins. Change only the furniture, soft furnishings, and decor. The result should look like " +
      "the same room after a designer made only that change — not a different room.",
    designDirection:
      "North + Neighbor is warm American traditional with organic texture, restrained modern simplicity, " +
      "and intentional mood. Create a timeless, warm, collected, cozy, elevated, approachable, layered, " +
      "livable, photorealistic, and physically buildable room using fewer, better choices instead of clutter.",
    defaultMoodId: DEFAULT_MOOD_ID,
    moodFragment:
      "Warm and collected mood: cream, mushroom, walnut, aged oak, olive and moss accents, " +
      "linen textiles, warm metals, layered warm lighting, a room that feels gathered over time.",
    avoidList:
      "Avoid: generic AI beige interior, warped or impossible furniture, duplicated accessories, " +
      "distorted architecture, cool gray tones, blown-out overhead lighting, unrealistic shadows, flat lighting.",
  };
  try {
    const file = findRoomRulesFile();
    if (!file) return fallback;
    const md = fs.readFileSync(file, "utf-8");

    // The guidance lives inside the "Production prompt template" code block
    // (Prompt assembly contract section). Pull the named template sections
    // rather than relying on section numbers, which have shifted before.
    const templateMatch = /###\s*Production prompt template\s*\n+```text\n([\s\S]*?)```/.exec(md);
    const template = templateMatch?.[1] ?? "";
    const templateSection = (name: string): string | null => {
      // Note: with the `m` flag a bare `$` would match every line end and
      // truncate the section to one line, so end-of-string is `(?![\s\S])`.
      const m = new RegExp(`^${name}[^\\n]*\\n([\\s\\S]*?)(?=\\n[A-Z][A-Z &+—-]+\\n|(?![\\s\\S]))`, "m").exec(template);
      if (!m) return null;
      const text = m[1].replace(/^[-*]\s*/gm, "").replace(/\s+/g, " ").trim();
      return text.length > 0 ? text : null;
    };

    const lock = templateSection("ARCHITECTURE LOCK");
    const architectureClause = lock
      ? `Preserve exactly: ${lock} Change only the furniture, soft furnishings, and decor — the result ` +
        `should look like the same room after a designer made only that change, not a different room.`
      : null;

    // The shared brand layer is the automatic design authority when a request
    // does not name a legacy style. Read it fresh rather than substituting a
    // hidden style in code.
    const sharedSection = /##\s+(?:\d+\.\s+)?Shared North \+ Neighbor design DNA\s*\n([\s\S]*?)(?=\n##\s|\s*$)/i.exec(md)?.[1];
    const designDirection = sharedSection
      ? sharedSection
          .replace(/###\s+Important anti-sameness rule[\s\S]*$/i, "")
          .replace(/^[-*]\s*/gm, "")
          .replace(/\s+/g, " ")
          .trim()
      : null;

    // Read the default mood from the rules table. Catalog matching uses the
    // same slug, so changing the rules file changes the rules-led direction.
    const defaultMoodRow = /\|\s*\d+\s*\|\s*([^|\n]+)\|\s*([^|\n]*\bDefault\b[^|\n]*)\|/i.exec(md);
    const defaultMoodId = defaultMoodRow
      ? defaultMoodRow[1].trim().toLowerCase().replace(/\s*\+\s*/g, "-").replace(/\s+/g, "-")
      : DEFAULT_MOOD_ID;
    const moodRow = defaultMoodRow ?? /\|\s*2\s*\|\s*Warm \+ Collected\s*\|\s*([^|\n]+)\|/.exec(md);
    const moodFragment = moodRow
      ? `${defaultMoodRow?.[1]?.trim() ?? "Warm + Collected"} mood: ${(defaultMoodRow?.[2] ?? moodRow[1]).replace(/\s+/g, " ").trim()}`
      : null;

    // The negative constraints are full imperative sentences; keep them
    // intact but cap the length so they can't crowd out the rest of the
    // prompt within the model's token budget.
    const negative = templateSection("NEGATIVE CONSTRAINTS");
    const avoidList = negative ? (negative.length > 700 ? `${negative.slice(0, 699).trimEnd()}…` : negative) : null;

    return {
      architectureClause: architectureClause ?? fallback.architectureClause,
      designDirection: designDirection ?? fallback.designDirection,
      defaultMoodId: MOODS[defaultMoodId] ? defaultMoodId : fallback.defaultMoodId,
      moodFragment: moodFragment ?? fallback.moodFragment,
      avoidList: avoidList ?? fallback.avoidList,
    };
  } catch {
    return fallback; // never let a broken rules file take down the pipeline
  }
}

/**
 * Map each studio style to the closest Room_Rules design direction so
 * catalog matching pulls products that actually suit the selected style.
 */
export const STYLE_DESIGN_DIRECTIONS: Record<string, string> = {
  classic: "moody-cozy",
  coastal: "light-timeless",
  modern: "light-timeless",
  transitional: "warm-collected",
  "warm-minimal": "warm-collected",
  organic: "warm-collected",
};

export function designDirectionForStyle(styleId?: string): string {
  return (styleId && STYLE_DESIGN_DIRECTIONS[styleId]) || loadRoomRulesGuidance().defaultMoodId;
}

/** A real catalog product to render into the room at true scale. */
export interface CatalogPromptItem {
  /** Catalog item UUID — used to record which products furnished a generated image. */
  id?: string;
  name: string;
  category: string;
  widthIn?: number | null;
  depthIn?: number | null;
  heightIn?: number | null;
  notes?: string | null;
  /** Signed URLs of product photos (primary + extra angles) fed to the model as visual reference. */
  imageUrls?: string[];
}

function describeItemSize(item: CatalogPromptItem): string {
  const dims: string[] = [];
  if (item.widthIn) dims.push(`${item.widthIn}"W`);
  if (item.depthIn) dims.push(`${item.depthIn}"D`);
  if (item.heightIn) dims.push(`${item.heightIn}"H`);
  return dims.length > 0 ? ` (${dims.join(" × ")})` : "";
}

/**
 * Describe real catalog products for the edit prompt so the model renders
 * them at true real-world scale relative to the room (Client Mode,
 * Room_Rules.md Section 7).
 */
export function describeCatalogItems(items: CatalogPromptItem[]): string {
  if (items.length === 0) return "";
  const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
  const lines = items
    .slice(0, 6) // keep the prompt within budget
    .map((i) => `${clip(i.name, 60)}${describeItemSize(i)}${i.notes ? ` — ${clip(i.notes, 80)}` : ""}`)
    .join("; ");
  return (
    `Furnish the room with these specific real products, each rendered accurately at its ` +
    `true dimensions and correct scale relative to the room: ${lines}. ` +
    `Reproduce each product exactly as it appears in its product photo — same design, color, material, ` +
    `and finish — adjusted only to match the room's camera angle, perspective, and lighting. ` +
    `Do not substitute look-alikes or variations. `
  );
}

/**
 * Build an instruction-style edit prompt for FLUX Kontext following the
 * Room_Rules.md Section 6 master template: edit instruction + architecture
 * clause, mood direction, requested changes, style notes, avoid list.
 * When catalog items are supplied (Client Mode), they take priority over the
 * generic style furnishings.
 */
export function buildRestylePrompt(
  styleId: string | undefined,
  roomType: string,
  dimensions?: RoomDimensions,
  catalogItems: CatalogPromptItem[] = [],
  moodId?: string,
): string {
  const room = ROOM_LABELS[roomType] ?? roomType.replace(/-/g, " ");
  const style = styleId ? STYLE_ADDITIONS[styleId] : undefined;
  const rules = loadRoomRulesGuidance();
  const name = style?.name ?? "North + Neighbor";
  const furnishings = style?.furnishings ?? "room-appropriate furniture, rugs, lighting, art, and decor";
  const catalogText = describeCatalogItems(catalogItems);
  // Editorial layer: thesis + required signals + style-specific avoid list.
  const styleEditorial = style
    ? `The ${name} direction: ${style.thesis} The result must clearly show: ${style.requiredSignals.join(", ")}. ` +
      `Strictly avoid: ${style.avoid.join(", ")}. `
    : `Follow the current North + Neighbor design rules rather than a customer-selected style: ${rules.designDirection} `;
  // Mood: default keeps the historical Room_Rules mood fragment untouched;
  // an explicit non-default mood swaps in its lighting direction instead.
  const mood = moodId && moodId !== rules.defaultMoodId ? MOODS[moodId] : undefined;
  const moodText = mood ? mood.direction : rules.moodFragment;
  const furnishingText = catalogText
    ? catalogText +
      `Use ONLY the products listed above — do not add, invent, or substitute any other furniture, ` +
      `rugs, lamps, art, plants, or decor pieces. If the room feels sparse, leave it sparse and ` +
      `let the ${name} design direction, existing architecture, and lighting carry the mood instead of extra objects. ` +
      `Remove existing furniture and decor that the listed products replace. `
    : `Replace the furniture, soft furnishings, and decor with ${furnishings} that follow the ${name} design direction. `;
  return (
    `Edit this photograph of a ${room}. ${rules.architectureClause} ` +
    furnishingText +
    styleEditorial +
    `Apply this direction: ${moodText} ` +
    describeDimensions(dimensions) +
    `Style notes: this must look like a clear, sharp, unedited photograph taken with a real camera — ` +
    `photorealistic materials, correct scale, believable natural shadows, crisp focus, high resolution, ` +
    `real-world lived-in warmth, not a catalog showroom and not a digital rendering. ` +
    rules.avoidList +
    ` Final rule, highest priority: the room's structure is locked — identical walls, windows, doors, ` +
    `flooring, ceiling, trim, built-ins, camera angle, and proportions as the original photo. ` +
    `If any instruction seems to conflict with preserving the structure, preserve the structure.`
  );
}

/** The instruction every sequential edit ends with — keeps the room fixed. */
const KEEP_EVERYTHING_ELSE =
  "Keep absolutely everything else in the first image unchanged: walls, windows, window treatments, doors, " +
  "artwork, flooring, ceiling, trim, built-ins, other furniture, plants, camera position, perspective, and crop. " +
  "Same room, same viewpoint. The result must look like a sharp, unedited real-camera photograph.";

/**
 * Run the restyle pipeline.
 *
 * With catalog products (photo-guided path), the redesign runs as a CHAIN of
 * small Nano Banana edits instead of one big multi-image call:
 *   1. empty the room of movable furnishings (architecture untouched), then
 *   2. insert each product one call at a time (current room + ONE product
 *      photo per call).
 * Tested empirically (Aug 2026): giving Nano Banana the room plus several
 * white-background product photos at once makes it discard the room and
 * invent a showroom around the products — regardless of prompt wording or
 * ordering. With at most one product photo per call, the room photograph
 * always dominates and the architecture survives every step.
 *
 * Without products, a single FLUX Kontext Pro instruction edit is used.
 *
 * After generation, a cheap vision grader (Room_Rules.md §11–12) checks the
 * output for structural drift. On architectural failure the pipeline retries
 * once with a narrowed FLUX Kontext prompt (§13 Architecture failure path).
 * Both attempts are logged so drift can be tracked over time.
 * Per §13, repeated failure throws a ProviderError.
 */
export async function callInteriorDesign(
  sourceUrl: string,
  prompt: string,
  log: PipelineLogger,
  options: { products?: CatalogPromptItem[]; styleId?: string; roomType?: string } = {},
): Promise<{ buffer: Buffer; graded: boolean }> {
  const products = selectInsertionProducts(options.products ?? []);

  // One transient model failure must not discard the whole (paid) chain —
  // retry each pass once before giving up.
  const editWithRetry = async (images: string[], editPrompt: string): Promise<string> => {
    try {
      return await callNanoBanana(images, editPrompt);
    } catch (err) {
      log.info({ err }, "Nano Banana pass failed — retrying once");
      return callNanoBanana(images, editPrompt);
    }
  };

  // -------------------------------------------------------------------------
  // First attempt
  // -------------------------------------------------------------------------
  let firstEditedUrl: string;
  if (products.length > 0) {
    const style = options.styleId ? STYLE_ADDITIONS[options.styleId] : undefined;
    const rules = loadRoomRulesGuidance();
    const styleName = style?.name ?? options.styleId?.replace(/-/g, " ") ?? "North + Neighbor rules-led";
    const rulesDirection = style ? "" : ` Follow this design direction from Room_Rules.md: ${rules.designDirection}`;
    const room = options.roomType ? (ROOM_LABELS[options.roomType] ?? options.roomType.replace(/-/g, " ")) : "room";
    const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

    log.info({ productCount: products.length }, "Running sequential Nano Banana redesign: clear room, then insert catalog products one at a time");

    // Pass 1 — empty the room so leftover furnishings never mix with the
    // catalog pieces (redesigns are catalog-only by product decision).
    firstEditedUrl = await editWithRetry(
      [sourceUrl],
      `Edit this photograph of a ${room}: remove all movable furniture, area rugs, floor and table lamps, wall art, ` +
        `plants, and decorative objects, leaving the room empty. ` +
        KEEP_EVERYTHING_ELSE,
    );

    // Passes 2..N — insert each product with its own photo as the only
    // reference image so the room photo stays authoritative.
    for (const item of products) {
      const photo = (item.imageUrls ?? [])[0];
      if (!photo) continue;
      log.info({ product: item.name }, "Inserting catalog product");
      firstEditedUrl = await editWithRetry(
        [firstEditedUrl, photo],
        `Edit the first image: add the exact ${item.category} shown in the second image — "${clip(item.name, 60)}"` +
          `${describeItemSize(item)} — copying its design, shape, color, material, fabric, and finish precisely from ` +
          `the product photo. Adjust only its viewing angle, scale, placement, and lighting so it sits naturally in ` +
          `the room, arranged as a designer would for a ${styleName} ${room}.${rulesDirection} Do not redesign, recolor, or ` +
          `reinterpret the product, and do not copy anything else from the product photo — no backgrounds, walls, ` +
          `windows, or flooring. ` +
          KEEP_EVERYTHING_ELSE,
      );
    }
  } else {
    log.info({}, "Running FLUX Kontext Pro photo edit");
    firstEditedUrl = await callFluxKontext(sourceUrl, prompt);
  }

  // -------------------------------------------------------------------------
  // Structural-fidelity grade + optional retry (Room_Rules.md §11–13)
  // Retry always uses FLUX Kontext (single image, no style references) per §13.
  // -------------------------------------------------------------------------
  const { url: editedUrl, graded } = await runWithGradeCheck(
    firstEditedUrl,
    sourceUrl,
    prompt,
    log,
    (narrowedPrompt) => callFluxKontext(sourceUrl, narrowedPrompt),
  );

  // -------------------------------------------------------------------------
  // Upscale → download → re-encode
  // -------------------------------------------------------------------------
  log.info({}, "Upscaling output for photo-level clarity");
  const outputUrl = await upscaleImage(editedUrl, log);

  const outputRes = await fetch(outputUrl, { signal: AbortSignal.timeout(60_000) });
  if (!outputRes.ok) throw new Error(`Failed to download Replicate output: ${outputRes.status}`);
  const outputBuffer = Buffer.from(await outputRes.arrayBuffer());

  // Re-encode so the stored image/jpeg content type is always accurate
  // regardless of what the model returns.
  const buffer = await sharp(outputBuffer).jpeg({ quality: 92 }).toBuffer();
  return { buffer, graded };
}

/**
 * Maximum allowed value for each score field (Room_Rules.md §11 rubric).
 * Used by normaliseGrade to validate bounds. Total is the sum of all maxes.
 * Exported for unit-testing.
 */
export const SCORE_BOUNDS: Readonly<Record<keyof StructuralGradeScores, number>> = {
  architecture_camera: 30,
  function_must_keep: 15,
  style_legibility: 20,
  style_separation: 10,
  scale_layout: 10,
  buildability: 5,
  photorealism: 5,
  brand_quality: 5,
};

/** Acceptance thresholds from Room_Rules.md §11. */
export const GRADE_TOTAL_PASS = 85;
export const GRADE_ARCH_PASS = 27; // out of 30

/** Grading result matching Room_Rules.md §12 vision-grader response schema. */
export interface StructuralGradeResult {
  hard_fail: boolean;
  hard_fail_reasons: string[];
  scores: StructuralGradeScores;
  total: number;
  detected_style: string;
  regeneration_instruction: string;
}

/**
 * Strict validator: every score field must be a finite number within its
 * stated bound.  Returns null if any field is missing, non-finite, negative,
 * or above its maximum — fail-closed so a malformed grader response never
 * triggers a spurious retry.
 *
 * `total` is accepted from the model when it is a finite number in [0, 100];
 * otherwise it is recomputed from the validated score fields.
 *
 * Exported for unit-testing.
 */
export function normaliseGrade(raw: unknown): StructuralGradeResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as Record<string, unknown>;

  const scoresRaw = g.scores;
  if (!scoresRaw || typeof scoresRaw !== "object" || Array.isArray(scoresRaw)) return null;
  const s = scoresRaw as Record<string, unknown>;

  // Validate every score field — any missing, non-finite, or out-of-range
  // value means the grader returned unusable output; fail closed to null.
  const parsedScores = {} as StructuralGradeScores;
  for (const [key, maxVal] of Object.entries(SCORE_BOUNDS) as [keyof StructuralGradeScores, number][]) {
    const v = s[key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > maxVal) return null;
    parsedScores[key] = v;
  }

  // Total: accept from model only when it is a finite number in [0, 100].
  const sumFromScores = (Object.values(parsedScores) as number[]).reduce((a, b) => a + b, 0);
  const rawTotal = g.total;
  const total =
    typeof rawTotal === "number" && Number.isFinite(rawTotal) && rawTotal >= 0 && rawTotal <= 100
      ? rawTotal
      : sumFromScores;

  return {
    hard_fail: typeof g.hard_fail === "boolean" ? g.hard_fail : false,
    hard_fail_reasons: Array.isArray(g.hard_fail_reasons)
      ? (g.hard_fail_reasons as unknown[]).filter((r): r is string => typeof r === "string")
      : [],
    scores: parsedScores,
    total,
    detected_style: typeof g.detected_style === "string" ? g.detected_style : "",
    regeneration_instruction:
      typeof g.regeneration_instruction === "string" ? g.regeneration_instruction : "",
  };
}

/**
 * Returns true when the overall quality is acceptable (no hard fail, total
 * score ≥ 85, architecture score ≥ 27). Distinct from isGradeFailing so
 * callers can report partial-pass outcomes separately.
 */
export function isGradePassing(grade: StructuralGradeResult): boolean {
  return (
    !grade.hard_fail &&
    grade.total >= GRADE_TOTAL_PASS &&
    grade.scores.architecture_camera >= GRADE_ARCH_PASS
  );
}

/**
 * Returns true when the grade indicates structural drift that warrants a retry:
 * any hard-fail trigger OR architecture/camera score below the passing threshold.
 */
export function isGradeFailing(grade: StructuralGradeResult): boolean {
  return grade.hard_fail || grade.scores.architecture_camera < GRADE_ARCH_PASS;
}

/**
 * Build a narrowed re-generation prompt for the architecture-failure retry path.
 *
 * Per Room_Rules.md §13 Architecture failure: remove style references, resend
 * the original, repeat the architecture lock, narrow the authorized-change list,
 * and incorporate the grader's specific regeneration_instruction.
 *
 * The function extracts the furnishing intent from the original prompt
 * (everything from "Replace…" or "Furnish…" onward) so the retry keeps the
 * same catalog/style intent while adding a harder structural constraint.
 */
export function buildNarrowedArchitecturePrompt(
  originalPrompt: string,
  regenerationInstruction: string,
): string {
  const rules = loadRoomRulesGuidance();

  // Identify where the furnishing/catalog intent begins in the original prompt
  // so we can preserve it while prefixing a stronger architecture clause.
  const replaceIdx = originalPrompt.indexOf("Replace");
  const furnishIdx = originalPrompt.indexOf("Furnish");
  const intentStart =
    replaceIdx === -1 && furnishIdx === -1
      ? -1
      : replaceIdx === -1
      ? furnishIdx
      : furnishIdx === -1
      ? replaceIdx
      : Math.min(replaceIdx, furnishIdx);

  const furnishingIntent =
    intentStart !== -1 ? originalPrompt.slice(intentStart) : originalPrompt;

  const correctionPrefix = regenerationInstruction
    ? `ARCHITECTURE CORRECTION RETRY — previous attempt failed: ${regenerationInstruction} `
    : "ARCHITECTURE CORRECTION RETRY. ";

  return (
    correctionPrefix +
    `CRITICAL REQUIREMENT: ${rules.architectureClause} ` +
    "Every window, door, wall, ceiling, fireplace, and permanent fixture MUST appear in exactly " +
    "the same position, size, shape, and proportion as the original photograph — no exceptions. " +
    "Do not change the camera angle, crop logic, or perspective under any circumstances. " +
    "Do not include style reference images; rely on the original photograph alone. " +
    furnishingIntent
  );
}

/**
 * Probe the structural grader model at server startup.
 *
 * Sends a lightweight GET request to confirm that the Replicate
 * `meta/llama-4-scout-instruct` model endpoint is accessible and that the
 * API token is valid.  Logs a WARN-level message when the probe fails so that
 * a silent grader outage is visible in log queries before any restyle request
 * arrives.
 *
 * Designed to be called once after the HTTP server begins listening.
 * Never throws — grading is best-effort and a startup probe failure must not
 * prevent the server from accepting requests.
 */
export async function probeGraderHealth(log: PipelineLogger): Promise<void> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) {
    log.info(
      { grader_event: "startup_probe_skipped", reason: "no_token" },
      "Structural grader startup probe skipped — REPLICATE_API_TOKEN not set",
    );
    return;
  }
  try {
    const res = await fetch(
      `${REPLICATE_BASE}/models/meta/llama-4-scout-instruct`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (res.ok) {
      log.info(
        { grader_event: "startup_probe_ok", status: res.status },
        "Structural grader startup probe passed — meta/llama-4-scout-instruct is reachable",
      );
    } else {
      log.info(
        { grader_event: "startup_probe_failed", status: res.status },
        `WARN: Structural grader startup probe failed (HTTP ${res.status}) — grading will be silently skipped until model is reachable`,
      );
    }
  } catch (err) {
    log.info(
      { grader_event: "startup_probe_error", err: String(err) },
      "WARN: Structural grader startup probe error — grading will be silently skipped until model is reachable",
    );
  }
}

/**
 * Call a cheap vision-capable model on Replicate to compare the generated
 * image against the original room photograph and score structural fidelity
 * per the Room_Rules.md §11–12 rubric.
 *
 * Returns null on any failure — grading is best-effort and must never block
 * the pipeline or surface an error to the caller.
 *
 * All log events include a `grader_outcome` field so log queries can
 * distinguish "grader skipped (unavailable)" from "grader ran and scored":
 *   - "skipped_no_token"    — REPLICATE_API_TOKEN absent
 *   - "skipped_unavailable" — model returned non-2xx HTTP
 *   - "skipped_non_json"    — model output contained no parseable JSON object
 *   - "skipped_error"       — unexpected exception
 *   - "ran"                 — grader completed and returned a valid score
 */
/**
 * Invoke the grader model once and return the raw text output, or null if the
 * HTTP request failed (model unavailable). Non-JSON or invalid schema replies
 * return the raw text so the caller can decide whether to retry.
 *
 * HTTP errors return null immediately — retrying a model-level outage won't
 * help and wastes time. Non-JSON / schema-invalid replies are worth retrying
 * because they are usually transient model hallucinations (like the
 * "My name is Meta AI" incident in Aug 2026).
 */
async function invokeGraderOnce(
  originalUrl: string,
  generatedUrl: string,
  token: string,
  systemPrompt: string,
  attempt: number,
  log: PipelineLogger,
): Promise<{ grade: StructuralGradeResult } | { unusable: string } | null> {
  try {
    const createRes = await fetch(
      `${REPLICATE_BASE}/models/meta/llama-4-scout-instruct/predictions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Prefer: "wait=30",
        },
        body: JSON.stringify({
          input: {
            messages: [
              { role: "system", content: systemPrompt },
              {
                role: "user",
                content: [
                  { type: "image_url", image_url: { url: originalUrl } },
                  { type: "image_url", image_url: { url: generatedUrl } },
                  {
                    type: "text",
                    text:
                      "Image 1 (first above) is the original room photograph. " +
                      "Image 2 (second above) is the AI redesigned output.\n\n" +
                      "Evaluate Image 2 against Image 1. Architecture, camera, and permanent " +
                      "structure must be identical. Only furniture, soft furnishings, and decor " +
                      "should have changed. Return strict JSON only.",
                  },
                ],
              },
            ],
            max_tokens: 600,
          },
        }),
        signal: AbortSignal.timeout(45_000),
      },
    );

    if (!createRes.ok) {
      log.info(
        { grader_outcome: "skipped_unavailable", status: createRes.status, attempt },
        "Structural grader model unavailable — skipping grade check",
      );
      return null; // HTTP error → bail immediately, no retry
    }

    const prediction = (await createRes.json()) as {
      id: string;
      status: string;
      output?: string | string[];
      urls?: { get: string };
    };

    let rawText: string;
    if (prediction.status === "succeeded") {
      const o = prediction.output;
      rawText = Array.isArray(o) ? o.join("") : (o ?? "");
    } else {
      const polled = await pollReplicateOutput(
        prediction.id,
        prediction.urls?.get ?? `${REPLICATE_BASE}/predictions/${prediction.id}`,
      );
      rawText = Array.isArray(polled) ? polled.join("") : polled;
    }

    // Extract JSON object from the response (model may prepend/append prose)
    const jsonMatch = /\{[\s\S]*\}/.exec(rawText);
    if (!jsonMatch) {
      log.info(
        { grader_outcome: "bad_reply_non_json", rawPreview: rawText.slice(0, 300), attempt },
        `Structural grader attempt ${attempt}: non-JSON reply`,
      );
      return { unusable: `non_json:${rawText.slice(0, 60)}` };
    }

    const parsed = JSON.parse(jsonMatch[0]) as unknown;
    const grade = normaliseGrade(parsed);
    if (grade === null) {
      log.info(
        { grader_outcome: "bad_reply_invalid_schema", rawPreview: rawText.slice(0, 300), attempt },
        `Structural grader attempt ${attempt}: valid JSON but invalid schema`,
      );
      return { unusable: "invalid_schema" };
    }

    return { grade };
  } catch (err) {
    log.info(
      { grader_outcome: "bad_reply_error", err: String(err), attempt },
      `Structural grader attempt ${attempt}: request error`,
    );
    return { unusable: `error:${String(err).slice(0, 60)}` };
  }
}

/**
 * Maximum number of times to ask the grader for a usable scorecard. One
 * additional attempt beyond this is not made — the render proceeds ungraded
 * (fail-open) rather than blocking generation when the model is misbehaving.
 */
const GRADER_MAX_ATTEMPTS = 3;

export async function gradeStructuralFidelity(
  originalUrl: string,
  generatedUrl: string,
  log: PipelineLogger,
): Promise<StructuralGradeResult | null> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) {
    log.info(
      { grader_outcome: "skipped_no_token" },
      "Structural grader skipped — REPLICATE_API_TOKEN not set",
    );
    return null;
  }

  const systemPrompt =
    "You are a professional interior-design quality-control grader. " +
    "Compare the original room photograph (Image 1) to the AI-redesigned output (Image 2) " +
    "and return ONLY valid JSON matching this exact schema — no markdown fence, no preamble:\n" +
    '{"hard_fail":bool,"hard_fail_reasons":[str],"scores":{"architecture_camera":int,"function_must_keep":int,' +
    '"style_legibility":int,"style_separation":int,"scale_layout":int,"buildability":int,' +
    '"photorealism":int,"brand_quality":int},"total":int,"detected_style":str,"regeneration_instruction":str}\n\n' +
    "Score ranges: architecture_camera 0-30, function_must_keep 0-15, style_legibility 0-20, " +
    "style_separation 0-10, scale_layout 0-10, buildability 0-5, photorealism 0-5, brand_quality 0-5.\n\n" +
    "Hard-fail triggers (set hard_fail:true and list reasons):\n" +
    "- Any window, door, wall, opening, or fireplace moved, added, removed, or duplicated\n" +
    "- Camera angle, crop logic, or perspective materially changed\n" +
    "- Room became a different type or lost required function\n" +
    "- Image is a collage, split image, watermarked, or contains labels/text\n" +
    "- Room proportions or ceiling height materially changed\n\n" +
    "Acceptance thresholds: total>=85, architecture_camera>=27.\n" +
    "If the image passes, set regeneration_instruction to empty string.\n" +
    "If it fails, regeneration_instruction must be a single short directive for the retry prompt.";

  // ---------------------------------------------------------------------------
  // Bounded re-ask loop: retry on unusable replies (non-JSON, invalid schema,
  // or transient errors). HTTP-level failures bail immediately — retrying a
  // genuine model outage wastes time and still won't produce a scorecard.
  // ---------------------------------------------------------------------------
  for (let attempt = 1; attempt <= GRADER_MAX_ATTEMPTS; attempt++) {
    const result = await invokeGraderOnce(originalUrl, generatedUrl, token, systemPrompt, attempt, log);

    if (result === null) {
      // HTTP-level failure — model is unavailable, stop immediately.
      return null;
    }

    if ("grade" in result) {
      // Got a valid scorecard.
      const { grade } = result;
      log.info(
        {
          grader_outcome: "ran",
          attempt,
          total: grade.total,
          architecture_camera: grade.scores.architecture_camera,
        },
        attempt === 1
          ? "Structural grader ran successfully"
          : `Structural grader ran successfully on attempt ${attempt} (after ${attempt - 1} bad reply(s))`,
      );
      return grade;
    }

    // Unusable reply — retry if attempts remain.
    if (attempt < GRADER_MAX_ATTEMPTS) {
      log.info(
        { grader_outcome: "retrying", attempt, nextAttempt: attempt + 1, reason: result.unusable },
        `Structural grader attempt ${attempt} unusable — retrying (attempt ${attempt + 1}/${GRADER_MAX_ATTEMPTS})`,
      );
    }
  }

  log.info(
    { grader_outcome: "skipped_all_unusable", attempts: GRADER_MAX_ATTEMPTS },
    `Structural grader returned unusable output on all ${GRADER_MAX_ATTEMPTS} attempts — skipping grade check`,
  );
  return null;
}

/**
 * Grade-check and optional single retry, extracted from callInteriorDesign for
 * testability.  Returns the URL that should be upscaled and served.
 *
 * On architectural failure (hard_fail or architecture_camera < 27/30) the function
 * calls `regenFn` once with a narrowed prompt (§13 Architecture failure path),
 * then re-grades the retry.  If the retry grade is also failing the function
 * throws a ProviderError — per Room_Rules.md §13 "return a clear retry message
 * instead of silently serving an unrelated room."
 *
 * @param firstUrl  URL returned by the first generation attempt
 * @param sourceUrl Original room photo URL (Image 1 for the grader)
 * @param prompt    Original restyle prompt (used to build the narrowed retry prompt)
 * @param log       Pipeline logger
 * @param regenFn   Called once on architectural failure; returns a URL for the
 *                  retry image given the narrowed prompt
 * @returns         Object with the URL to serve AND whether QC grading ran.
 *                  `graded: false` means all grader attempts were unusable —
 *                  callers should flag the render as ungraded for human review.
 */
export async function runWithGradeCheck(
  firstUrl: string,
  sourceUrl: string,
  prompt: string,
  log: PipelineLogger,
  regenFn: (narrowedPrompt: string) => Promise<string>,
): Promise<{ url: string; graded: boolean }> {
  const grade = await gradeStructuralFidelity(sourceUrl, firstUrl, log);

  if (grade === null) {
    log.info({}, "Structural grader unavailable — serving first-attempt result without grade check");
    return { url: firstUrl, graded: false };
  }

  log.info(
    {
      hard_fail: grade.hard_fail,
      hard_fail_reasons: grade.hard_fail_reasons,
      scores: grade.scores,
      total: grade.total,
      detected_style: grade.detected_style,
      structural_drift: isGradeFailing(grade),
      attempt: 1,
    },
    isGradePassing(grade)
      ? "Structural grade passed"
      : `Structural grade failed (arch=${grade.scores.architecture_camera}/30, total=${grade.total}/100, hard_fail=${grade.hard_fail})`,
  );

  if (!isGradeFailing(grade)) {
    return { url: firstUrl, graded: true };
  }

  // -------------------------------------------------------------------------
  // Retry once on architectural failure (Room_Rules.md §13):
  // remove style references, resend the original, repeat the architecture
  // lock, narrow the authorized-change list.
  // -------------------------------------------------------------------------
  const narrowedPrompt = buildNarrowedArchitecturePrompt(prompt, grade.regeneration_instruction);
  log.info(
    { regeneration_instruction: grade.regeneration_instruction },
    "Architectural drift detected — retrying with narrowed architecture-lock prompt (no style references)",
  );

  const retryUrl = await regenFn(narrowedPrompt);
  const retryGrade = await gradeStructuralFidelity(sourceUrl, retryUrl, log);

  if (retryGrade !== null) {
    log.info(
      {
        hard_fail: retryGrade.hard_fail,
        hard_fail_reasons: retryGrade.hard_fail_reasons,
        scores: retryGrade.scores,
        total: retryGrade.total,
        detected_style: retryGrade.detected_style,
        structural_drift: isGradeFailing(retryGrade),
        attempt: 2,
      },
      isGradePassing(retryGrade)
        ? "Retry structural grade passed"
        : `Retry structural grade still failing (arch=${retryGrade.scores.architecture_camera}/30, total=${retryGrade.total}/100)`,
    );

    // Per Room_Rules.md §13: "After repeated failure, return a clear retry
    // message instead of silently serving an unrelated room."
    if (isGradeFailing(retryGrade)) {
      throw new ProviderError(
        "The AI redesign could not preserve your room's structure after two attempts. Please try again.",
        `Repeated structural failure: attempt 1 arch=${grade.scores.architecture_camera}/30, ` +
        `attempt 2 arch=${retryGrade.scores.architecture_camera}/30`,
      );
    }
    // The retry URL has a usable, passing grade.
    return { url: retryUrl, graded: true };
  } else {
    // Grader unavailable on the retry — serve the retry result regardless.
    // The narrowed prompt applies correction even without grade confirmation,
    // but since we couldn't score the final URL, flag it as ungraded so
    // the human reviewer knows automated QC did not cover this render.
    log.info({ attempt: 2 }, "Retry structural grade unavailable — serving retry result (ungraded)");
    return { url: retryUrl, graded: false };
  }
}
