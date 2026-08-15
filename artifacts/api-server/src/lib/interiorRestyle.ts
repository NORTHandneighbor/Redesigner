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
 * the photo edit swaps in. Wall paint, flooring, and windows are excluded —
 * the architecture clause preserves those.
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
export interface RoomRulesGuidance {
  architectureClause: string;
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

    // Default mood is "Warm + Collected" — read its direction from the mood
    // scale table.
    const moodRow = /\|\s*2\s*\|\s*Warm \+ Collected\s*\|\s*([^|\n]+)\|/.exec(md);
    const moodFragment = moodRow
      ? `Warm and collected mood: ${moodRow[1].replace(/\s+/g, " ").trim()}`
      : null;

    // The negative constraints are full imperative sentences; keep them
    // intact but cap the length so they can't crowd out the rest of the
    // prompt within the model's token budget.
    const negative = templateSection("NEGATIVE CONSTRAINTS");
    const avoidList = negative ? (negative.length > 700 ? `${negative.slice(0, 699).trimEnd()}…` : negative) : null;

    return {
      architectureClause: architectureClause ?? fallback.architectureClause,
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
  return (styleId && STYLE_DESIGN_DIRECTIONS[styleId]) || "warm-collected";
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
  styleId: string,
  roomType: string,
  dimensions?: RoomDimensions,
  catalogItems: CatalogPromptItem[] = [],
): string {
  const room = ROOM_LABELS[roomType] ?? roomType.replace(/-/g, " ");
  const style = STYLE_ADDITIONS[styleId];
  const name = style?.name ?? styleId.replace(/-/g, " ");
  const furnishings = style?.furnishings ?? `${name} style furniture, rug, and decor`;
  const rules = loadRoomRulesGuidance();
  const catalogText = describeCatalogItems(catalogItems);
  const furnishingText = catalogText
    ? catalogText +
      `Use ONLY the products listed above — do not add, invent, or substitute any other furniture, ` +
      `rugs, lamps, art, plants, or decor pieces. If the room feels sparse, leave it sparse and ` +
      `let the ${name} palette, wall treatment, and lighting carry the mood instead of extra objects. ` +
      `Remove existing furniture and decor that the listed products replace. `
    : `Replace the furniture, soft furnishings, and decor with ${name} interior design style pieces: ${furnishings}. `;
  return (
    `Edit this photograph of a ${room}. ${rules.architectureClause} ` +
    furnishingText +
    `Apply this direction: ${rules.moodFragment} ` +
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
 */
export async function callInteriorDesign(
  sourceUrl: string,
  prompt: string,
  log: PipelineLogger,
  options: { products?: CatalogPromptItem[]; styleId?: string; roomType?: string } = {},
): Promise<Buffer> {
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
  let editedUrl: string;
  if (products.length > 0) {
    const style = options.styleId ? STYLE_ADDITIONS[options.styleId] : undefined;
    const styleName = style?.name ?? options.styleId?.replace(/-/g, " ") ?? "the chosen";
    const room = options.roomType ? (ROOM_LABELS[options.roomType] ?? options.roomType.replace(/-/g, " ")) : "room";
    const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

    log.info({ productCount: products.length }, "Running sequential Nano Banana redesign: clear room, then insert catalog products one at a time");

    // Pass 1 — empty the room so leftover furnishings never mix with the
    // catalog pieces (redesigns are catalog-only by product decision).
    editedUrl = await editWithRetry(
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
      editedUrl = await editWithRetry(
        [editedUrl, photo],
        `Edit the first image: add the exact ${item.category} shown in the second image — "${clip(item.name, 60)}"` +
          `${describeItemSize(item)} — copying its design, shape, color, material, fabric, and finish precisely from ` +
          `the product photo. Adjust only its viewing angle, scale, placement, and lighting so it sits naturally in ` +
          `the room, arranged as a designer would for a ${styleName} ${room}. Do not redesign, recolor, or ` +
          `reinterpret the product, and do not copy anything else from the product photo — no backgrounds, walls, ` +
          `windows, or flooring. ` +
          KEEP_EVERYTHING_ELSE,
      );
    }
  } else {
    log.info({}, "Running FLUX Kontext Pro photo edit");
    editedUrl = await callFluxKontext(sourceUrl, prompt);
  }

  log.info({}, "Upscaling output for photo-level clarity");
  const outputUrl = await upscaleImage(editedUrl, log);

  const outputRes = await fetch(outputUrl, { signal: AbortSignal.timeout(60_000) });
  if (!outputRes.ok) throw new Error(`Failed to download Replicate output: ${outputRes.status}`);
  const outputBuffer = Buffer.from(await outputRes.arrayBuffer());

  // Re-encode so the stored image/jpeg content type is always accurate
  // regardless of what the model returns.
  return sharp(outputBuffer).jpeg({ quality: 92 }).toBuffer();
}
