import sharp from "sharp";
import { validateGeneratedImage } from "./technicalImageQuality.js";
import fs from "fs";
import path from "path";
import {
  editRoomWithReferences,
  MAX_PRODUCT_REFERENCES,
  OpenAiImageError,
  outputSizeForSource,
  type GeneratedImage,
  type ImageEditSource,
  type SupportedOutputSize,
} from "./openaiImage.js";
import {
  describeRoomLayout,
  placementInstruction,
  RoomLayoutPlanningError,
  type RoomLayoutPlan,
} from "./roomLayoutPlan.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import type { RoomProgram } from "./roomProgram.js";
import type { RoomCompositionPlan } from "./roomCompositionPlan.js";
import {
  GRADE_ARCH_PASS,
  GRADE_BUILDABILITY_PASS,
  GRADE_CATALOG_PRODUCT_PASS,
  GRADE_PHOTOREALISM_PASS,
  GRADE_STYLE_PASS,
  GRADE_TOTAL_NEAR_PASS,
  GRADE_TOTAL_PASS,
  PROMINENT_PRODUCT_FIDELITY_MIN,
  PROMINENT_PRODUCT_IDENTITY_CONFIDENCE_MIN,
  SCORE_BOUNDS,
  STRUCTURAL_GRADE_JSON_SCHEMA,
  POST_RENDER_QUALITY_JSON_SCHEMA,
  postRenderQualityJsonSchema,
  buildDesignQualitySystemPrompt,
  buildPostRenderQualitySystemPrompt,
  hasCompleteRequiredVisibleInterventionResults,
  hasCompleteCatalogFidelityDetails,
  areProminentCatalogProductsPassing,
  isGradeFailing,
  isGradeNearThreshold,
  isGradePassing,
  normaliseGrade,
  normalisePostRenderQualityReport,
  type StructuralGradeResult,
  type CatalogGradeReference,
  type CatalogProductFidelityFinding,
  type PostRenderQualityReport,
  type RequiredVisibleInterventionExpectation,
} from "./designImageQuality.js";
export {
  GRADE_ARCH_PASS,
  GRADE_BUILDABILITY_PASS,
  GRADE_CATALOG_PRODUCT_PASS,
  GRADE_PHOTOREALISM_PASS,
  GRADE_STYLE_PASS,
  GRADE_TOTAL_NEAR_PASS,
  GRADE_TOTAL_PASS,
  PROMINENT_PRODUCT_FIDELITY_MIN,
  PROMINENT_PRODUCT_IDENTITY_CONFIDENCE_MIN,
  SCORE_BOUNDS,
  STRUCTURAL_GRADE_JSON_SCHEMA,
  POST_RENDER_QUALITY_JSON_SCHEMA,
  postRenderQualityJsonSchema,
  buildDesignQualitySystemPrompt,
  buildPostRenderQualitySystemPrompt,
  hasCompleteRequiredVisibleInterventionResults,
  hasCompleteCatalogFidelityDetails,
  areProminentCatalogProductsPassing,
  isGradeFailing,
  isGradeNearThreshold,
  isGradePassing,
  normaliseGrade,
  normalisePostRenderQualityReport,
  type StructuralGradeResult,
  type CatalogGradeReference,
  type CatalogProductFidelityFinding,
  type PostRenderQualityReport,
  type RequiredVisibleInterventionExpectation,
} from "./designImageQuality.js";
import {
  CATALOG_FRESH_CASTING_POLICY,
  rankCatalogCandidatesForRole,
  catalogCandidateRejectionReasons,
  catalogReadiness,
  requirementMatches,
  scoreCatalogCandidateBreakdown,
  type CatalogCastingPolicy,
  type ProductVisualAttributes,
} from "./catalogCasting.js";

/**
 * Shared interior-restyle pipeline used by both the web app (imageGen routes)
 * and the mobile app (homeImageVariants restyle route):
 *
 *   GPT Image 2 instruction-based photo edit (Photo-Lock Mode per Room_Rules.md)
 *
 * The GPT Image 2 output is returned as one cohesive render: the edit instruction keeps the
 * room's structure very close to the original while the whole image shares
 * consistent lighting.
 */

export const REPLICATE_BASE = "https://api.replicate.com/v1";

/**
 * An image provider failure that has been mapped to a user-safe message.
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

/** Classify a raw image-provider failure message into a user-safe ProviderError. */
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

export type PipelineLogger = { info: (obj: unknown, msg: string) => void };

/**
 * Legacy selector retained for callers that still model rendering as separate
 * product-insertion passes. New cohesive renders should use
 * selectPrimaryReferenceProducts().
 */
export function selectInsertionProducts(items: CatalogPromptItem[], cap = 10): CatalogPromptItem[] {
  return items
    .filter((i) => !i.isPlaceholder && (i.imageUrls ?? []).length > 0)
    .slice(0, cap);
}

/**
 * Select catalog products with a usable primary product-fidelity image.
 * Preserve accepted plan/catalog order: reference order must never assign
 * visual-composition importance to a product.
 */
export function selectPrimaryReferenceProducts(
  items: CatalogPromptItem[],
  cap = MAX_PRODUCT_REFERENCES,
): CatalogPromptItem[] {
  if (cap <= 0) return [];

  const eligible = items.filter((item) =>
    !item.isPlaceholder &&
    item.shoppable !== false &&
    (typeof item.primaryReferenceImage?.url === "string" ||
      (typeof item.imageUrls?.[0] === "string" && item.imageUrls[0].trim().length > 0))
  );
  return eligible.slice(0, cap);
}

export interface SelectedProductReference {
  item: CatalogPromptItem;
  url: string;
  angle: "primary" | "secondary";
}

export interface ImageRoleManifestEntry {
  imageNumber: number;
  productId: string;
  productName: string;
  requiredRole: string;
  referenceUrl: string;
  /** Catalog images are supplied only to preserve this product's identity. */
  referencePurpose: "product_fidelity";
  /** Primary or secondary catalog camera angle; not visual hierarchy. */
  referenceAngle: "primary" | "secondary";
  catalogImageIndex: number | null;
}

/** Spend reference budget on one primary angle per product first; rare second angles use only spare slots. */
export function selectProductReferenceImages(
  items: CatalogPromptItem[],
  cap = MAX_PRODUCT_REFERENCES,
): SelectedProductReference[] {
  const primaries = selectPrimaryReferenceProducts(items, cap).map((item): SelectedProductReference => ({
    item,
    url: item.primaryReferenceImage?.url ?? item.imageUrls![0],
    angle: "primary",
  }));
  if (primaries.length >= cap) return primaries;
  const secondaries = primaries.flatMap(({ item }) =>
    item.primaryReferenceImage?.secondaryUrl
      ? [{ item, url: item.primaryReferenceImage.secondaryUrl, angle: "secondary" as const }]
      : []
  );
  return primaries.concat(secondaries.slice(0, cap - primaries.length));
}

/** Remove obsolete catalog-direction roles from renderer-facing role text. */
export function normalizedCatalogRequiredRole(item: CatalogPromptItem): string {
  const rawRole = item.requiredCategory ?? item.category;
  const productText = `${item.category} ${item.productSubcategory ?? ""} ${item.name}`;
  return rawRole.trim().toLowerCase() === "workstation-anchor" && /\b(console|foyer)\b/i.test(productText)
    ? "background-support"
    : rawRole;
}

export function buildImageRoleManifest(
  items: CatalogPromptItem[],
  cap = MAX_PRODUCT_REFERENCES,
): ImageRoleManifestEntry[] {
  return selectProductReferenceImages(items, cap)
    .filter((reference): reference is SelectedProductReference & {
      item: CatalogPromptItem & { id: string };
    } => Boolean(reference.item.id))
    .map((reference, index) => ({
      imageNumber: index + 2,
      productId: reference.item.id,
      productName: reference.item.name,
      requiredRole: normalizedCatalogRequiredRole(reference.item),
      referenceUrl: reference.url,
      referencePurpose: "product_fidelity",
      referenceAngle: reference.angle,
      catalogImageIndex: reference.item.imageUrls?.indexOf(reference.url) ?? null,
    }));
}

function resolveImageRoleManifest(
  items: CatalogPromptItem[],
  manifest: ImageRoleManifestEntry[],
): SelectedProductReference[] {
  return manifest.map((entry) => {
    const item = items.find((candidate) => candidate.id === entry.productId);
    if (!item) {
      throw new RoomLayoutPlanningError(
        `Image-role manifest references unavailable product ${entry.productId}`,
      );
    }
    return { item, url: entry.referenceUrl, angle: entry.referenceAngle };
  });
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
  doorWidthIn?: number;
  windowWidthIn?: number;
  closetOpeningWidthIn?: number;
}

/**
 * Validate and normalize a client-supplied `dimensions` object.
 * Each field is optional but, when present, must be a finite positive number
 * within sensible bounds (width/length 1–200 ft, ceiling 4–50 ft, openings
 * 12–144 in).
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
    doorWidthIn: { min: 12, max: 144, label: "doorWidthIn" },
    windowWidthIn: { min: 12, max: 144, label: "windowWidthIn" },
    closetOpeningWidthIn: { min: 12, max: 144, label: "closetOpeningWidthIn" },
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
  const openings = [
    dims.doorWidthIn && `${dims.doorWidthIn}-inch door opening`,
    dims.windowWidthIn && `${dims.windowWidthIn}-inch window opening`,
    dims.closetOpeningWidthIn && `${dims.closetOpeningWidthIn}-inch closet opening`,
  ].filter(Boolean);
  if (openings.length) parts.push(`and ${openings.join(", ")}`);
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
  functionMustKeep: string;
  houseStyle: string;
  visualQuality: string;
  defaultMoodId: string;
  moodFragment: string;
  avoidList: string;
  styleId: "earthy-modern";
  styleName: string;
  designThesis: string;
  requiredSignals: string[];
  paletteMaterials: string[];
  forms: string[];
  styleAvoid: string[];
}

export const EARTHY_MODERN_STYLE_ID = "earthy-modern" as const;
/** Kept only so saved pre-v2 records can be displayed; never use for new work. */
export const LEGACY_STYLE_IDS = Object.keys(STYLE_ADDITIONS);
export function normalizeNewStyleId(_raw?: unknown): typeof EARTHY_MODERN_STYLE_ID {
  return EARTHY_MODERN_STYLE_ID;
}

/** A deterministic inventory makes an absent opening as explicit as a present one. */
export function describeOpeningInventory(analysis?: RoomAnalysis | null): string {
  if (!analysis) {
    return "OPENING INVENTORY — unavailable; preserve only openings visible in IMAGE 1. Do not invent any opening.";
  }
  const windowText = analysis.openings.windows.length
    ? analysis.openings.windows.map((opening, index) =>
        `window ${index + 1}: wall=${opening.wallId}, normalizedX=${opening.normalizedX.toFixed(3)}, normalizedWidth=${opening.normalizedWidth.toFixed(3)}`,
      ).join("; ")
    : "0 windows";
  const doorText = analysis.openings.doors.length
    ? analysis.openings.doors.map((opening, index) =>
        `door ${index + 1}: wall=${opening.wallId}, normalizedX=${opening.normalizedX.toFixed(3)}, normalizedWidth=${opening.normalizedWidth.toFixed(3)}, swingsInto=${opening.swingsInto}`,
      ).join("; ")
    : "0 doors";
  return `OPENING INVENTORY — exactly ${analysis.openings.windows.length} window(s): ${windowText}. Exactly ${analysis.openings.doors.length} door(s): ${doorText}. Preserve every listed opening at its listed wall and normalized position/width; do not invent, add, remove, duplicate, move, resize, or convert an opening.`;
}

export function describeFunctionCriticalItems(analysis?: RoomAnalysis | null, rules?: RoomRulesGuidance): string {
  const items = analysis?.functionCriticalItems ?? [];
  return items.length
    ? `MUST-KEEP FUNCTION — ${rules?.functionMustKeep ?? ""} Preserve these existing functional items exactly and keep them usable: ${items.join(", ")}. They may only be removed when a cast product replaces the exact same functional role.`
    : `MUST-KEEP FUNCTION — ${rules?.functionMustKeep ?? ""} No additional function-critical movable items were observed; preserve the room's stated function and circulation.`;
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
    functionMustKeep:
      "Preserve room function, required circulation, and must-keep movable items. Do not remove an item required for the room's stated use unless an authorized replacement serves the exact same role.",
    houseStyle:
      "North + Neighbor is warm American traditional with organic texture, restrained modern simplicity, " +
      "and intentional mood. Create a timeless, warm, collected, cozy, elevated, approachable, layered, " +
      "livable, photorealistic, and physically buildable room using fewer, better choices instead of clutter.",
    visualQuality:
      "Use balanced warm natural daylight, realistic exposure, soft natural shadows, and restrained contrast. " +
      "Create a tailored, lived-in editorial composition with quiet texture from linen, wool, warm wood, ceramic, " +
      "and aged warm metals when appropriate to the selected style and real catalog products.",
    defaultMoodId: DEFAULT_MOOD_ID,
    moodFragment:
      "Warm and collected mood: cream, mushroom, walnut, aged oak, olive and moss accents, " +
      "linen textiles, warm metals, layered warm lighting, a room that feels gathered over time.",
    avoidList:
      "Avoid: generic AI beige interior, warped or impossible furniture, duplicated accessories, " +
      "distorted architecture, cool gray tones, blown-out overhead lighting, unrealistic shadows, flat lighting.",
    styleId: EARTHY_MODERN_STYLE_ID,
    styleName: "Earthy Modern",
    designThesis: "Grounded architectural clarity softened by tactile natural materials, tailored comfort, and a few sculptural, collected moments.",
    requiredSignals: ["clean modern structure", "warm wood or natural stone", "tactile textiles", "controlled earthy contrast", "edited negative space", "disciplined non-glossy storage"],
    paletteMaterials: ["parchment", "mushroom", "clay", "warm taupe", "walnut", "warm oak", "honed stone", "linen", "wool", "ceramic", "aged brass"],
    forms: ["clean-lined or softly tailored seating", "simple substantial volumes", "flat or minimally detailed cabinetry", "rounded edges balanced by clean planes"],
    styleAvoid: ["white lacquer storage", "cream-on-cream seating", "green wall paneling", "generic designer-office styling"],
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
    const functionMustKeep = templateSection("MUST-KEEP FUNCTION");
    const architectureClause = lock
      ? `Preserve exactly: ${lock} Change only the furniture, soft furnishings, and decor — the result ` +
        `should look like the same room after a designer made only that change, not a different room.`
      : null;

    // The shared brand layer is the automatic design authority when a request
    // does not name a legacy style. Read it fresh rather than substituting a
    // hidden style in code.
    const sharedSection = /##\s+(?:\d+\.\s+)?Shared North \+ Neighbor design DNA\s*\n([\s\S]*?)(?=\n##\s|\s*$)/i.exec(md)?.[1];
    const houseStyle = sharedSection
      ? sharedSection
          .replace(/###\s+Reference visual standard[\s\S]*?(?=\n###|\n##|\s*$)/i, "")
          .replace(/###\s+Important anti-sameness rule[\s\S]*$/i, "")
          .replace(/^[-*]\s*/gm, "")
          .replace(/\s+/g, " ")
          .trim()
      : null;
    const visualQuality = /###\s*Reference visual standard\s*\n([\s\S]*?)(?=\n###|\n##|\s*$)/i.exec(
      sharedSection ?? "",
    )?.[1]?.replace(/\s+/g, " ").trim() || null;

    // Read the default atmosphere from the rules table. Mood controls only
    // light, exposure, warmth, and contrast; it is not catalog taxonomy.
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
    // These labels are deliberately extracted by name, never by section number.
    const earthySection = /###\s+Earthy Modern\s*\n([\s\S]*?)(?=\n##|\n###|\s*$)/i.exec(md)?.[1] ?? "";
    const namedStyleField = (label: string): string | null => {
      const match = new RegExp(`\\*\\*${label}:\\*\\*\\s*([\\s\\S]*?)(?=\\n\\s*\\*\\*|$)`, "i").exec(earthySection);
      return match?.[1]?.replace(/\s+/g, " ").trim() || null;
    };
    const asList = (value: string | null, fallbackValue: string[]) =>
      value ? value.split(/[;,]/).map((item) => item.trim()).filter(Boolean) : fallbackValue;
    const designThesis = namedStyleField("Design thesis");
    const requiredSignals = namedStyleField("Required signals");
    const paletteMaterials = namedStyleField("Palette and materials");
    const forms = namedStyleField("Forms");
    const styleAvoid = namedStyleField("Avoid");

    return {
      architectureClause: architectureClause ?? fallback.architectureClause,
      functionMustKeep: functionMustKeep ?? fallback.functionMustKeep,
      houseStyle: houseStyle ?? fallback.houseStyle,
      visualQuality: visualQuality ?? fallback.visualQuality,
      defaultMoodId: MOODS[defaultMoodId] ? defaultMoodId : fallback.defaultMoodId,
      moodFragment: moodFragment ?? fallback.moodFragment,
      avoidList: avoidList ?? fallback.avoidList,
      styleId: EARTHY_MODERN_STYLE_ID,
      styleName: "Earthy Modern",
      designThesis: designThesis ?? fallback.designThesis,
      requiredSignals: asList(requiredSignals, fallback.requiredSignals),
      paletteMaterials: asList(paletteMaterials, fallback.paletteMaterials),
      forms: asList(forms, fallback.forms),
      styleAvoid: asList(styleAvoid, fallback.styleAvoid),
    };
  } catch {
    return fallback; // never let a broken rules file take down the pipeline
  }
}

/** A real catalog product to render into the room at true scale. */
export interface CatalogPromptItem {
  /** Catalog item UUID — used to record which products furnished a generated image. */
  id?: string;
  name: string;
  shopUrl?: string;
  category: string;
  productSubcategory?: string;
  styleTags?: string[];
  referenceImagePreference?: "auto" | "primary" | "three-quarter" | "front" | "side";
  widthIn?: number | null;
  depthIn?: number | null;
  heightIn?: number | null;
  measurementSource?: string | null;
  dimensionsVerifiedAt?: string | null;
  dimensionsNote?: string | null;
  notes?: string | null;
  /** Signed URLs of product photos (primary + extra angles) fed to the model as visual reference. */
  imageUrls?: string[];
  /** Whether the current catalog row contains any image-reference metadata. */
  referenceMetadataAvailable?: boolean;
  /** Frozen catalog-time decision about the strongest product-fidelity angle and rare ambiguity angle. */
  primaryReferenceImage?: {
    url: string;
    score: number;
    reasons: string[];
    secondaryUrl?: string;
    secondaryScore?: number;
  };
  styles?: string[];
  visualAttributes?: ProductVisualAttributes;
  /** True when the plan could not find a shoppable catalog item for this need. */
  isPlaceholder?: boolean;
  /** Stable room-plan requirement satisfied by this item or placeholder. */
  requiredCategory?: string;
  /** Placeholder items are intentionally excluded from Shop the Look. */
  shoppable?: boolean;
}

export interface CatalogRequirementSpec {
  id: string;
  label: string;
  matchTerms: string[];
  /** Essential roles retained while the room size is still unknown. */
  priority?: 1 | 2 | 3;
  /** At least one qualifier must also match for semantically specific requirements. */
  qualifierTerms?: string[];
  /** Optional requirements are omitted only when known dimensions leave too little floor area. */
  optional?: boolean;
  rationale?: string;
  materialBrief?: string;
  placementIntent?: string;
  targetFootprintIn?: { maxWidth: number; maxDepth: number };
  roleIntent?: RoomProgram["roles"][number]["roleIntent"];
}

export interface RoomFurnishingPlan {
  roomType: string;
  requirements: CatalogRequirementSpec[];
  items: CatalogPromptItem[];
  missingCategories: string[];
  openFloorGuidance: string;
  candidateCatalogOpportunities?: string[];
  rolesSentToCatalogMatching?: string[];
  rolesSkippedBecauseFunctionExists?: Array<{ roleId: string; label: string; reason: string }>;
}

export interface RoomFurnishingPlanOptions {
  /** Fresh catalog jobs must not replace immutable RoomProgram roles with generic fallbacks. */
  preserveProgramRoles?: boolean;
  /** Fresh catalog casts do not treat estimated role footprints or style heuristics as hard bounds. */
  freshCatalogFurnishing?: boolean;
}

function catalogCastingPolicyFor(
  options: RoomFurnishingPlanOptions,
): CatalogCastingPolicy | undefined {
  return options.freshCatalogFurnishing ? CATALOG_FRESH_CASTING_POLICY : undefined;
}

/** Immutable, job-time catalog choices for each required furnishing role. */
export interface FurnishingCandidateSnapshot {
  version: 1;
  requirements: Array<{
    requiredCategory: string;
    label: string;
    alternatives: CatalogPromptItem[];
  }>;
  /** Role-aware selections prevent a shared catalog item being reconstructed under the wrong role. */
  initialSelections?: Array<{ requiredCategory: string; productId: string }>;
  /** Legacy reconstruction field retained for already persisted snapshots. */
  initialProductIds: string[];
  /** Source-photo facts captured before catalog matching and reused by durable regenerations. */
  roomAnalysis?: RoomAnalysis | null;
  /** Immutable explanation of each role's catalog ranking at cast time. */
  castingDiagnostics?: Array<{
    roleId: string;
    selectedProductId: string | null;
    selectedProductName: string | null;
    totalScore: number | null;
    coherenceScore: number | null;
    runnersUp: Array<{
      productId: string | null;
      productName: string;
      totalScore: number | null;
      coherenceScore: number | null;
    }>;
    candidates?: Array<{
      productId: string | null;
      productName: string;
      accepted: boolean;
      rejectionReasons: string[];
      totalScore: number | null;
      coherenceScore: number | null;
    }>;
  }>;
  roleSelectionDiagnostics?: {
    candidateCatalogOpportunities: string[];
    rolesSentToCatalogMatching: string[];
    rolesSkippedBecauseFunctionExists: Array<{ roleId: string; label: string; reason: string }>;
  };
}

const FURNISHING_PLANS: Record<string, CatalogRequirementSpec[]> = {
  "living-room": [
    { id: "seating", label: "comfortable seating", matchTerms: ["sofa", "sectional", "chair", "bench", "loveseat", "seating"], priority: 1 },
    { id: "coffee-table", label: "coffee or center table", matchTerms: ["coffee table", "center table", "cocktail table", "table"], priority: 1 },
    { id: "area-rug", label: "area rug", matchTerms: ["rug", "carpet", "runner"], priority: 1 },
    { id: "lighting", label: "appropriate lighting", matchTerms: ["lamp", "light", "sconce", "pendant", "chandelier"] },
    { id: "window-treatment", label: "window treatment", matchTerms: ["curtain", "drape", "window panel", "window treatment", "shade"] },
    { id: "storage", label: "useful storage", matchTerms: ["storage", "cabinet", "console", "shelf", "bookcase", "dresser", "chest"] },
    { id: "wall-decor", label: "wall decor", matchTerms: ["art", "print", "painting", "mirror", "wall decor", "decor"] },
  ],
  kitchen: [
    { id: "work-surface", label: "a practical work or dining surface", matchTerms: ["island", "table", "counter", "desk"], priority: 1 },
    { id: "seating", label: "kitchen seating", matchTerms: ["stool", "chair", "bench", "seating"], priority: 1 },
    { id: "storage", label: "kitchen storage", matchTerms: ["storage", "cabinet", "shelf", "shelving", "cart", "bar"], priority: 1 },
    { id: "lighting", label: "appropriate lighting", matchTerms: ["lamp", "light", "sconce", "pendant", "chandelier"] },
    { id: "rug", label: "a kitchen-safe rug or runner", matchTerms: ["rug", "runner", "mat"] },
    { id: "wall-decor", label: "wall decor", matchTerms: ["art", "print", "painting", "mirror", "wall decor", "decor"] },
  ],
  "dining-room": [
    { id: "dining-table", label: "dining table", matchTerms: ["dining table", "dining", "table"], priority: 1 },
    { id: "dining-seating", label: "dining seating", matchTerms: ["dining chair", "chair", "bench", "seating"], priority: 1 },
    { id: "area-rug", label: "area rug", matchTerms: ["rug", "carpet", "runner"], priority: 1 },
    { id: "lighting", label: "appropriate lighting", matchTerms: ["lamp", "light", "sconce", "pendant", "chandelier"] },
    { id: "storage", label: "dining storage", matchTerms: ["storage", "cabinet", "console", "sideboard", "buffet", "shelf"] },
    { id: "wall-decor", label: "wall decor", matchTerms: ["art", "print", "painting", "mirror", "wall decor", "decor"] },
  ],
  bedroom: [
    { id: "bed", label: "a bed", matchTerms: ["bed", "headboard", "mattress"], priority: 1 },
    { id: "bedside-storage", label: "bedside storage", matchTerms: ["nightstand", "night stand", "bedside", "dresser", "chest", "table"], priority: 1 },
    { id: "area-rug", label: "area rug", matchTerms: ["rug", "carpet", "runner"], priority: 1 },
    { id: "lighting", label: "bedroom lighting", matchTerms: ["lamp", "light", "sconce", "pendant"] },
    { id: "soft-seating", label: "soft seating", matchTerms: ["chair", "bench", "bench", "ottoman", "pouf", "seating"] },
    { id: "wall-decor", label: "wall decor", matchTerms: ["art", "print", "painting", "mirror", "wall decor", "decor"] },
  ],
  bathroom: [
    { id: "vanity-storage", label: "vanity or bathroom storage", matchTerms: ["vanity", "cabinet", "storage", "shelf", "shelving"], priority: 1 },
    { id: "mirror", label: "a mirror", matchTerms: ["mirror"], priority: 1 },
    { id: "lighting", label: "appropriate lighting", matchTerms: ["lamp", "light", "sconce", "pendant"], priority: 1 },
    { id: "bath-textile", label: "bath textile or mat", matchTerms: ["rug", "mat", "towel", "textile", "runner"] },
    { id: "wall-decor", label: "wall decor", matchTerms: ["art", "print", "painting", "wall decor", "decor"] },
  ],
  "play-room": [
    { id: "area-rug", label: "an area rug for a defined play zone", matchTerms: ["rug", "carpet", "play mat", "mat"], priority: 1 },
    {
      id: "toy-storage",
      label: "toy or storage furniture",
      matchTerms: ["storage", "cubby", "bookcase", "shelf", "shelving", "cabinet", "chest"],
      qualifierTerms: ["toy", "playroom", "play room", "child", "children", "kid", "kids", "cubby"],
      priority: 1,
    },
    { id: "baskets-bins", label: "baskets or bins", matchTerms: ["basket", "bin", "basketry", "cube", "container"] },
    {
      id: "child-seating",
      label: "child-sized seating",
      matchTerms: ["bean bag", "chair", "stool", "pouf", "bench", "seating"],
      qualifierTerms: ["child", "children", "kid", "kids", "toddler", "youth", "junior", "mini"],
      priority: 1,
    },
    {
      id: "activity-table",
      label: "an activity or play table",
      matchTerms: ["table"],
      qualifierTerms: ["activity", "play", "child", "children", "kid", "kids", "toddler", "craft"],
      optional: true,
    },
    {
      id: "reading-nook",
      label: "a reading nook or soft seating",
      matchTerms: ["lounge", "bean bag", "floor cushion", "chair", "bench", "seating"],
      qualifierTerms: ["reading", "book", "nook", "lounge", "soft seating", "bean bag", "floor cushion"],
    },
    { id: "lighting", label: "child-appropriate lighting", matchTerms: ["lamp", "light", "sconce", "pendant"] },
    {
      id: "wall-decor",
      label: "playful wall decor",
      matchTerms: ["art", "print", "painting", "wall", "poster", "decor", "mirror", "tapestry"],
      qualifierTerms: ["art", "print", "painting", "wall", "poster", "mirror", "tapestry"],
    },
  ],
  "home-office": [
    { id: "desk", label: "a work desk", matchTerms: ["desk", "writing table", "work table"], priority: 1 },
    { id: "desk-chair", label: "a proper desk chair", matchTerms: ["office chair", "desk chair", "chair", "seating"], priority: 1 },
    { id: "storage", label: "office storage", matchTerms: ["storage", "cabinet", "bookcase", "shelf", "shelving", "dresser"], priority: 1 },
    { id: "rug", label: "an area rug", matchTerms: ["rug", "carpet", "runner"] },
    { id: "lighting", label: "task lighting", matchTerms: ["desk lamp", "lamp", "light", "sconce", "pendant"] },
    { id: "wall-decor", label: "wall decor", matchTerms: ["art", "print", "painting", "mirror", "wall decor", "decor"] },
  ],
};

const DEFAULT_FURNISHING_PLAN: CatalogRequirementSpec[] = [
  { id: "seating", label: "room-appropriate seating", matchTerms: ["sofa", "chair", "bench", "seating"], priority: 1 },
  { id: "surface", label: "a useful room surface", matchTerms: ["table", "desk", "console"], priority: 1 },
  { id: "rug", label: "an area rug", matchTerms: ["rug", "carpet", "runner"], priority: 1 },
  { id: "lighting", label: "appropriate lighting", matchTerms: ["lamp", "light", "sconce", "pendant"] },
  { id: "storage", label: "useful storage", matchTerms: ["storage", "cabinet", "shelf", "bookcase"] },
  { id: "wall-decor", label: "wall decor", matchTerms: ["art", "print", "painting", "mirror", "decor"] },
];

const CATALOG_OPPORTUNITY_FALLBACKS: Record<string, CatalogRequirementSpec[]> = {
  "home-office": [{
    id: "background-anchor",
    label: "shallow console or background anchor",
    matchTerms: ["console", "foyer table", "sideboard", "credenza", "narrow table"],
    priority: 1,
    optional: true,
    rationale: "Add a shallow secondary anchor only when the catalog and circulation support it.",
    placementIntent: "against an eligible background wall, clear of workstation circulation",
    targetFootprintIn: { maxWidth: 84, maxDepth: 20 },
    roleIntent: "catalog_opportunity",
  }, {
    id: "compact-closed-storage",
    label: "compact closed office storage",
    matchTerms: ["cabinet", "credenza", "closed storage", "file cabinet"],
    priority: 1,
    optional: true,
    rationale: "Add storage only when it improves the room without duplicating the workstation.",
    placementIntent: "against an eligible wall, clear of the desk and circulation",
    targetFootprintIn: { maxWidth: 60, maxDepth: 22 },
    roleIntent: "catalog_opportunity",
  }],
};

function shouldIncludeRequirement(
  requirement: CatalogRequirementSpec,
  dimensions?: RoomDimensions,
): boolean {
  if (!dimensions || dimensions.widthFt === undefined || dimensions.lengthFt === undefined) {
    return requirement.priority === 1;
  }
  if (!requirement.optional) return true;
  return dimensions.widthFt * dimensions.lengthFt >= 90;
}

/**
 * Convert a broad catalog result into a complete room plan. Real catalog
 * products are selected first; a placeholder is explicit whenever a required
 * category is absent so the model may fill that one gap without making it
 * appear shoppable.
 */
export function planRoomFurnishings(
  roomType: string,
  candidates: CatalogPromptItem[],
  dimensions?: RoomDimensions,
  roomProgram?: RoomProgram | null,
  options: RoomFurnishingPlanOptions = {},
): RoomFurnishingPlan {
  const castingPolicy = catalogCastingPolicyFor(options);
  const skippedFunctionRoles = roomProgram?.roles
    .filter((role) => role.roleIntent === "preserve_existing_function")
    .map((role) => ({
      roleId: role.id,
      label: role.label,
      reason: "Existing function-critical furnishing remains in the room; no catalog replacement requested.",
    })) ?? [];
  const programRequirements: CatalogRequirementSpec[] | null = roomProgram
    ? roomProgram.roles
      .filter((role) => role.roleIntent !== "preserve_existing_function")
      .map((role) => ({
        id: role.id,
        label: role.label,
        matchTerms: role.matchTerms,
        priority: role.priority,
        rationale: role.rationale,
        materialBrief: role.materialBrief,
        placementIntent: role.placementIntent,
        roleIntent: role.roleIntent,
        ...(role.targetFootprintIn ? { targetFootprintIn: role.targetFootprintIn } : {}),
      }))
    : null;
  let requirementPool = programRequirements ?? FURNISHING_PLANS[roomType] ?? DEFAULT_FURNISHING_PLAN;
  if (roomProgram && !options.preserveProgramRoles && requirementPool.every((requirement) =>
    rankCatalogCandidatesForRole(requirement, candidates, [], roomProgram, castingPolicy).length === 0)) {
    const preservedText = roomProgram.roles
      .filter((role) => role.roleIntent === "preserve_existing_function")
      .map((role) => `${role.id} ${role.label} ${role.matchTerms.join(" ")}`.toLowerCase())
      .join(" ");
    const roomFallbacks = CATALOG_OPPORTUNITY_FALLBACKS[roomType];
    const genericFallbacks = FURNISHING_PLANS[roomType] ?? DEFAULT_FURNISHING_PLAN;
    const fallbacks = (roomFallbacks?.length ? roomFallbacks : genericFallbacks)
      .filter((requirement) => !requirement.matchTerms.some((term) =>
        preservedText.includes(term.toLowerCase())));
    // Replace the unusable generated roles rather than appending after them:
    // maxPieces is a room-capacity limit, so keeping misses first can hide every
    // viable fallback before matching begins.
    requirementPool = fallbacks;
  }
  const requirements = requirementPool
    // A validated RoomProgram already used measured area or visual capacity to
    // set maxPieces. Applying the legacy priority-only unknown-dimensions filter
    // again can erase every additive opportunity after preserved functions are removed.
    .filter((requirement) => roomProgram ? true : shouldIncludeRequirement(requirement, dimensions))
    .slice(0, roomProgram?.maxPieces ?? Number.POSITIVE_INFINITY);
  const usedIds = new Set<string>();
  const items: CatalogPromptItem[] = [];
  const missingCategories: string[] = [];

  for (const requirement of requirements) {
    const ranked = roomProgram
      ? rankCatalogCandidatesForRole(requirement, candidates, items, roomProgram, castingPolicy)
      : candidates;
    const match = ranked.find((candidate) => {
      if (candidate.isPlaceholder) return false;
      const identity = candidate.id ?? `${candidate.category}:${candidate.name}`;
      return !usedIds.has(identity) && requirementMatches(candidate, requirement, castingPolicy);
    });
    if (match) {
      const identity = match.id ?? `${match.category}:${match.name}`;
      usedIds.add(identity);
      items.push({ ...match, requiredCategory: requirement.id, shoppable: true });
      continue;
    }

    missingCategories.push(requirement.id);
    items.push({
      name: `AI placeholder — ${requirement.label}`,
      category: requirement.label,
      notes: "No matching catalog product is available. This generic filler is not shoppable.",
      requiredCategory: requirement.id,
      isPlaceholder: true,
      shoppable: false,
      imageUrls: [],
    });
  }

  const room = ROOM_LABELS[roomType] ?? roomType.replace(/-/g, " ");
  const openFloorGuidance = roomProgram
    ? roomProgram.compositionNotes
    : roomType === "play-room"
    ? "Keep a generous, unobstructed central floor area for active play; place storage against walls and preserve clear paths to doors and windows."
    : `Keep clear circulation for the ${room}'s primary use; do not overcrowd the room or block doors, windows, or built-ins.`;
  return {
    roomType,
    requirements,
    items,
    missingCategories,
    openFloorGuidance,
    candidateCatalogOpportunities: requirements.map((role) => role.id),
    rolesSentToCatalogMatching: requirements.map((role) => role.id),
    rolesSkippedBecauseFunctionExists: skippedFunctionRoles,
  };
}

/**
 * Capture every viable real catalog alternative at request time.  The worker
 * must use this object rather than querying the live catalog, so catalog edits
 * cannot change an accepted redesign job.
 */
export function buildFurnishingCandidateSnapshot(
  roomType: string,
  candidates: CatalogPromptItem[],
  dimensions?: RoomDimensions,
  roomProgram?: RoomProgram | null,
  options: RoomFurnishingPlanOptions = {},
): FurnishingCandidateSnapshot {
  const castingPolicy = catalogCastingPolicyFor(options);
  const plan = planRoomFurnishings(roomType, candidates, dimensions, roomProgram, options);
  const requirements: FurnishingCandidateSnapshot["requirements"] = [];
  const castingDiagnostics: NonNullable<FurnishingCandidateSnapshot["castingDiagnostics"]> = [];
  const castForCoherence: CatalogPromptItem[] = [];
  const rankingUsedIds = new Set<string>();
  for (const requirement of plan.requirements) {
    const ranked = roomProgram
      ? rankCatalogCandidatesForRole(requirement, candidates, castForCoherence, roomProgram, castingPolicy)
      : rankRequirementCandidates(
          candidates.filter((candidate) => options.freshCatalogFurnishing
            ? catalogCandidateRejectionReasons(candidate, requirement, castingPolicy).length === 0
            : !candidate.isPlaceholder && requirementMatches(candidate, requirement)),
          dimensions,
          requirement.targetFootprintIn,
          requirement,
          castingPolicy,
        );
    const alternatives = ranked.map((candidate) => ({
      ...candidate,
      requiredCategory: requirement.id,
      shoppable: true,
    }));
    requirements.push({ requiredCategory: requirement.id, label: requirement.label, alternatives });
    const choice = alternatives.find((candidate) =>
      candidate.id && !rankingUsedIds.has(candidate.id));
    const scoreFor = (candidate: CatalogPromptItem) => roomProgram
      ? scoreCatalogCandidateBreakdown(
          candidate, requirement, castForCoherence, roomProgram, castingPolicy,
        )
      : null;
    const selectedScore = choice ? scoreFor(choice) : null;
    const candidateDiagnostics = candidates.map((candidate) => {
      const rejectionReasons = catalogCandidateRejectionReasons(
        candidate, requirement, castingPolicy,
      );
      if (candidate.id && rankingUsedIds.has(candidate.id)) {
        rejectionReasons.push("already_selected_for_another_role");
      }
      const score = rejectionReasons.length === 0 ? scoreFor(candidate) : null;
      return {
        productId: candidate.id ?? null,
        productName: candidate.name,
        accepted: rejectionReasons.length === 0,
        rejectionReasons,
        totalScore: score?.totalScore ?? null,
        coherenceScore: score?.coherenceScore ?? null,
      };
    });
    castingDiagnostics.push({
      roleId: requirement.id,
      selectedProductId: choice?.id ?? null,
      selectedProductName: choice?.name ?? null,
      totalScore: selectedScore?.totalScore ?? null,
      coherenceScore: selectedScore?.coherenceScore ?? null,
      runnersUp: alternatives
        .filter((candidate) => candidate.id !== choice?.id)
        .slice(0, 3)
        .map((candidate) => {
          const score = scoreFor(candidate);
          return {
            productId: candidate.id ?? null,
            productName: candidate.name,
            totalScore: score?.totalScore ?? null,
            coherenceScore: score?.coherenceScore ?? null,
          };
        }),
      candidates: candidateDiagnostics,
    });
    if (choice?.id) {
      rankingUsedIds.add(choice.id);
      castForCoherence.push(choice);
    }
  }
  const usedIds = new Set<string>();
  const initialProductIds: string[] = [];
  const initialSelections: Array<{ requiredCategory: string; productId: string }> = [];
  for (const requirement of requirements) {
    const choice = requirement.alternatives.find((item) => item.id && !usedIds.has(item.id));
    if (choice?.id) {
      usedIds.add(choice.id);
      initialProductIds.push(choice.id);
      initialSelections.push({ requiredCategory: requirement.requiredCategory, productId: choice.id });
    }
  }
  return {
    version: 1,
    requirements,
    initialSelections,
    initialProductIds,
    castingDiagnostics,
    roleSelectionDiagnostics: {
      candidateCatalogOpportunities: plan.candidateCatalogOpportunities ?? [],
      rolesSentToCatalogMatching: plan.rolesSentToCatalogMatching ?? [],
      rolesSkippedBecauseFunctionExists: plan.rolesSkippedBecauseFunctionExists ?? [],
    },
  };
}

const SNAPSHOT_MAIN_WALKWAY_IN = 30;

function hasVerifiedDimensions(item: CatalogPromptItem): item is CatalogPromptItem & {
  widthIn: number; depthIn: number; heightIn: number;
} {
  return [item.widthIn, item.depthIn, item.heightIn].every(
    (value) => typeof value === "number" && Number.isFinite(value) && value > 0,
  );
}

function snapshotNeedsWallAnchor(item: CatalogPromptItem): boolean {
  return /\b(storage|cubby|bookcase|cabinet|shelf|shelving)\b/i
    .test(`${item.requiredCategory ?? ""} ${item.category} ${item.name}`);
}

function snapshotFrontClearance(item: CatalogPromptItem): number {
  const text = `${item.requiredCategory ?? ""} ${item.category} ${item.name}`.toLowerCase();
  if (/(activity-table|desk|dining|table)/.test(text)) return 30;
  if (/(storage|dresser|cabinet|closet)/.test(text)) return 24;
  return 12;
}

/**
 * A deterministic pre-rank only: strict visual wall/floor availability remains
 * the layout planner's authority. This rank prevents an obviously oversized or
 * unmeasured product from becoming the first request-time choice.
 */
function rankRequirementCandidates(
  candidates: CatalogPromptItem[],
  dimensions?: RoomDimensions,
  targetFootprintIn?: { maxWidth: number; maxDepth: number },
  requirement?: CatalogRequirementSpec,
  policy: CatalogCastingPolicy = {},
): CatalogPromptItem[] {
  const roomWidth = dimensions?.widthFt ? dimensions.widthFt * 12 : null;
  const roomDepth = dimensions?.lengthFt ? dimensions.lengthFt * 12 : null;
  const ceiling = dimensions?.ceilingHeightFt ? dimensions.ceilingHeightFt * 12 : null;
  return candidates
    .map((item, catalogRank) => {
      const readiness = catalogReadiness(item, requirement ?? {
        id: item.requiredCategory ?? item.category,
        label: item.category,
        matchTerms: [item.category],
      });
      if (!hasVerifiedDimensions(item)) {
        return { item, catalogRank, readiness, fit: 1, scale: Number.POSITIVE_INFINITY };
      }
      const side = snapshotNeedsWallAnchor(item) ? 6 : 0;
      const requiredWidth = item.widthIn + side * 2;
      const requiredDepth = item.depthIn + snapshotFrontClearance(item) + SNAPSHOT_MAIN_WALKWAY_IN;
      // Either orientation may be viable on an unknown floor plan; strict
      // placement later decides available surfaces and actual orientation.
      const floorFits = !roomWidth || !roomDepth ||
        (requiredWidth <= roomWidth && requiredDepth <= roomDepth) ||
        (requiredWidth <= roomDepth && requiredDepth <= roomWidth);
      const heightFits = !ceiling || item.heightIn <= ceiling;
      const roleFits = policy.freshCatalogFurnishing || !targetFootprintIn ||
        (item.widthIn <= targetFootprintIn.maxWidth && item.depthIn <= targetFootprintIn.maxDepth);
      const fit = floorFits && heightFits && roleFits ? 0 : 1;
      const roomArea = roomWidth && roomDepth ? roomWidth * roomDepth : null;
      const occupiedFraction = roomArea ? (requiredWidth * requiredDepth) / roomArea : 0.18;
      // Around 18% of a room per primary furnishing is a useful scale prior;
      // availability and all collision/clearance checks remain strict later.
      // Without a measured footprint, prefer the smallest safe catalog option:
      // vision estimates guide a conservative layout but never verify fit.
      const scale = roomArea
        ? Math.abs(occupiedFraction - 0.18)
        : requiredWidth * requiredDepth;
      return { item, catalogRank, readiness, fit, scale };
    })
    .sort((a, b) =>
      b.readiness.majorDimensionTier - a.readiness.majorDimensionTier ||
      b.readiness.referenceQuality - a.readiness.referenceQuality ||
      b.readiness.dimensionCompleteness - a.readiness.dimensionCompleteness ||
      a.fit - b.fit ||
      a.scale - b.scale ||
      a.catalogRank - b.catalogRank,
    )
    .map(({ item }) => item);
}

export function selectPlaceholderItems(items: CatalogPromptItem[]): CatalogPromptItem[] {
  return items.filter((item) => item.isPlaceholder === true);
}

export function selectShoppableCatalogItems(items: CatalogPromptItem[]): CatalogPromptItem[] {
  return items.filter((item) => !item.isPlaceholder && item.shoppable !== false);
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
  const catalogItems = items.filter((item) => !item.isPlaceholder);
  const placeholders = selectPlaceholderItems(items);
  const lines = catalogItems
    .slice(0, 10)
    .map((i) =>
      `${clip(i.name, 60)}${describeItemSize(i)} for furnishing role "${normalizedCatalogRequiredRole(i)}"` +
      `${i.notes ? ` — ${clip(i.notes, 80)}` : ""}`)
    .join("; ");
  const catalogText = lines
    ? `Use these specific real catalog products first, each at true scale: ${lines}. ` +
      `Reproduce photographed products exactly — same design, color, material, and finish — adjusted only for ` +
      `the original room's camera angle, perspective, and lighting. Do not substitute look-alikes. `
    : "";
  const placeholderText = placeholders.length > 0
    ? `The catalog is missing these required categories: ${placeholders.map((item) => item.category).join(", ")}. ` +
      `For only those missing categories, create restrained, unbranded AI placeholder furnishings that fit the ` +
      `room and design direction. These filler pieces are NOT SHOPPABLE and must not imitate or imply a catalog product. `
    : "";
  return catalogText + placeholderText;
}

/**
 * Compact immutable design signal shared by every image pass. Keep sections in
 * stable order so prompt changes and generation runs remain comparable.
 */
export function buildDesignBrief(
  program: RoomProgram,
  analysis: RoomAnalysis,
  rules: RoomRulesGuidance,
): string {
  const mood = MOODS[program.moodId];
  const anchors = program.paletteAnchors;
  const roleComposition = program.roles
    .map((role) => `${role.label}: ${role.placementIntent}`)
    .join("; ");
  const raw = (
    `DESIGN BRIEF — Palette anchors: retain the observed ${anchors.floorTone}; use ${anchors.wallTreatment} for the ` +
    `editable wall finish, ${anchors.dominantWood} as the dominant wood, ${anchors.metalFinish} for metal, ` +
    `${anchors.accentColor} as the intentional saturated accent, and ${anchors.groundingValue} as the dark grounding value. ` +
    `Material story: ${program.materialStory.join(", ")}; repeat these materials with restraint and believable variation. ` +
    `Earthy Modern required signals: ${rules.requiredSignals.join(", ")}. ` +
    `Forms: ${rules.forms.join(", ")}. Avoid: ${rules.styleAvoid.join(", ")}. ` +
    `Mood direction: ${mood?.direction ?? rules.moodFragment} ` +
    `Composition notes: ${program.compositionNotes} Use the source focal wall (${analysis.focalWall.wallId}: ` +
    `${analysis.focalWall.rationale}), respond to ${analysis.naturalLight.strength} ${analysis.naturalLight.quality} ` +
    `natural light, and preserve these circulation paths: ${analysis.circulationPaths.join("; ") || "all visible paths"}. ` +
    `Place only the programmed roles at credible scale: ${roleComposition}. Keep the result timeless, collected, livable, ` +
    `physically buildable, and specific to this photographed room. — END DESIGN BRIEF.`
  ).replace(/\s+/g, " ").trim();
  const words = raw.split(/\s+/);
  if (words.length <= 180) return raw;
  return `${words.slice(0, 176).join(" ")} — END DESIGN BRIEF.`;
}

function legacyDesignBrief(
  styleId: string | undefined,
  moodId: string | undefined,
  rules: RoomRulesGuidance,
): string {
  const mood = moodId ? MOODS[moodId] : undefined;
  return (
    `DESIGN BRIEF — Follow the current Earthy Modern North + Neighbor direction. ` +
    `Design thesis: ${rules.designThesis}. Palette and materials: ${rules.paletteMaterials.join(", ")}. ` +
    `Required signals: ${rules.requiredSignals.join(", ")}. Forms: ${rules.forms.join(", ")}. Avoid: ${rules.styleAvoid.join(", ")}. ` +
    `Mood direction: ${mood?.direction ?? rules.moodFragment}. ` +
    `Composition notes: use fewer, better choices in a timeless, warm, collected, livable arrangement. ` +
    `— END DESIGN BRIEF.`
  );
}

function designBriefFromPrompt(prompt: string, styleId?: string): string {
  const match = /DESIGN BRIEF —[\s\S]*?— END DESIGN BRIEF\./.exec(prompt);
  return match?.[0] ?? legacyDesignBrief(styleId, undefined, loadRoomRulesGuidance());
}

function conflictsWithPreservedArchitecture(value: string, analysis?: RoomAnalysis | null): boolean {
  if (!analysis) return false;
  const architecture = [
    analysis.fixedElements.wallFinish.color,
    analysis.fixedElements.flooring.description,
    analysis.fixedElements.trimAndMillwork,
    ...analysis.fixedElements.permanentFeatures,
    ...analysis.fixedElements.builtIns,
  ].join(" ").toLowerCase();
  const meaningful = value.toLowerCase().match(/[a-z]+/g)?.filter((word) =>
    word.length >= 4 && !["avoid", "generic", "style", "room"].includes(word)) ?? [];
  return meaningful.filter((word) => architecture.includes(word)).length >= 2;
}

function conciseNegativeConstraints(
  rules: RoomRulesGuidance,
  styleId?: string,
  analysis?: RoomAnalysis | null,
): string {
  const clean = (value: string) => value
    .replace(/^avoid:\s*/i, "")
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter((part) =>
      Boolean(part) &&
      !/window|door|opening|architecture|camera|perspective|crop|room dimensions/i.test(part) &&
      !conflictsWithPreservedArchitecture(part, analysis),
    )
    .map((part) => part.split(/\s+/).slice(0, 8).join(" "));
  const constraints = [...new Set([
    "no modern farmhouse styling",
    "no distressed-rustic decor",
    "no generic beige catalog staging",
    "no excessive rattan or boho styling",
    "no glossy synthetic finishes",
    "no warped or malformed furniture",
    ...clean(rules.avoidList),
    ...rules.styleAvoid.flatMap(clean),
  ])].slice(0, 8);
  return `NEGATIVE CONSTRAINTS — ${constraints.join("; ")}.`;
}

function architectureAndQualityClauses(
  rules: RoomRulesGuidance,
  styleId?: string,
  analysis?: RoomAnalysis | null,
): string {
  return (
    "RENDER CONTRACT — architectureLock: strict; existingFurnitureFreedom: high; stylingFreedom: high. " +
    "ARCHITECTURE — preserve the exact camera, lens perspective, crop, room proportions, walls, windows, doors, ceiling " +
    "geometry, flooring, fireplaces, vents, and permanent built-ins. Existing movable furniture may be replaced unless " +
    "the user explicitly requested it be kept or it is identified as function-critical with no authorized replacement. " +
    "Styling may be substantially redesigned within the stated catalog, layout, and brand constraints. Never move, resize, " +
    "add, or remove architecture. " +
    `QUALITY — North + Neighbor visual standard: ${rules.visualQuality} Render crisp natural edges, true product detail, realistic material texture, ` +
    "clean straight lines, accurate scale, natural contact shadows, and photorealistic detail generated natively. " +
    `${describeOpeningInventory(analysis)} ${describeFunctionCriticalItems(analysis, rules)} ` +
    "HARD FAIL: any invented opening, missing opening, or changed opening is unacceptable. " +
    conciseNegativeConstraints(rules, styleId, analysis)
  );
}

function preservationInstructions(
  plan?: RoomCompositionPlan,
  analysis?: RoomAnalysis | null,
  roomType = "",
): string {
  if (!plan || plan.preservedItems.length === 0) {
    if (analysis?.functionCriticalItems?.length) {
      return `Functional preservation: retain the use of ${analysis.functionCriticalItems.join(", ")}, ` +
        "but allow visual restyling or replacement only with an authorized item.";
    }
    return "Preserve the room's primary function and circulation; no movable item needs exact retention.";
  }
  const byMode = (mode: "exact" | "functional" | "optional") =>
    plan.preservedItems.filter((entry) => entry.mode === mode).map((entry) => entry.item);
  const exact = byMode("exact");
  const functional = byMode("functional");
  const optional = byMode("optional");
  return [
    exact.length > 0
      ? `Keep ${exact.join(", ")} exactly as shown.`
      : "",
    functional.length > 0
      ? /home[\s-]*office|office/i.test(roomType)
        ? "Maintain a fully functional workstation—desk, ergonomic task chair, monitor, and task lighting—in approximately the current relationship. These movable elements may be visually refined or replaced."
        : `Maintain the function and approximate relationship of ${functional.join(", ")}; these movable elements may be visually refined or replaced to achieve the design.`
      : "",
    optional.length > 0
      ? `${optional.join(", ")} remain optional.`
      : "",
  ].filter(Boolean).join(" ");
}

/** Remove planner bookkeeping if it has leaked into otherwise useful prose. */
function rendererProse(value: string): string {
  return value
    .replace(/\b(?:catalog|preserved|designer-filler|architecture):[a-z0-9:_-]+\b/gi, "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, "")
    .replace(/\b(?:zoneId|requiredRole|evidenceObjectIds?|normalized[XY]|normalizedWidth|normalizedDepth)\b\s*[:=]?\s*[a-z0-9._-]*/gi, "")
    .replace(/\b(?:normalized\s+)?(?:x|y|width|depth)\s*=\s*\d+(?:\.\d+)?/gi, "")
    .replace(/\b(?:validated|validation|verified|unverified|image-estimated)\s+(?:layout|placement|fit)\b/gi, "")
    .replace(/\b(?:zone|role|strategy|priority|evidence)\b\s*(?:[:=]\s*)?[a-z0-9._-]*/gi, "")
    .replace(/:\s*/g, ", ")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * The composition planner has gained detail over time.  Keep the renderer
 * tolerant of newer planner fields without making its bookkeeping part of the
 * image instruction.
 */
type RendererStylingStrategy = RoomCompositionPlan["stylingStrategy"];
type RendererFiller = RoomCompositionPlan["stylingStrategy"]["designerFillers"][number];

export type RendererHeroType = "exact_object" | "functional_zone";

export interface RendererAuthorityClasses {
  architectureLocked: string[];
  productExact: string[];
  designMutable: string[];
  heroType: RendererHeroType;
  functionalHero: string;
}

export function buildRendererAuthorityClasses(
  roomType: string,
  roomAnalysis: RoomAnalysis | null | undefined,
  catalogItems: CatalogPromptItem[],
  imageRoleManifest: ImageRoleManifestEntry[] | undefined,
  plan: RoomCompositionPlan | null | undefined,
): RendererAuthorityClasses {
  const referencedProductIds = new Set(
    (imageRoleManifest ?? []).filter((entry) => entry.referenceAngle === "primary")
      .map((entry) => entry.productId),
  );
  const architectureLocked = [
    "camera, perspective, and crop",
    "room geometry, walls, and ceiling",
    "windows, doors, and permanent openings",
    "permanent built-ins and fixed architectural details",
    "permanent flooring material",
    ...(roomAnalysis?.fixedElements.permanentFeatures ?? []),
  ];
  const designMutable = [...new Set(
    (plan?.preservedItems ?? [])
      .filter((entry) => entry.mode !== "exact")
      .map((entry) => entry.item),
  )];
  const heroEntry = plan?.preservedItems.find((entry) =>
    `preserved:${entry.item.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}` ===
    plan.heroObjectId
  );
  const heroType: RendererHeroType =
    /home[\s-]*office|office/i.test(roomType) && designMutable.length > 0
      ? "functional_zone"
      : plan?.heroObjectId.startsWith("catalog:") || heroEntry?.mode === "exact"
        ? "exact_object"
        : "functional_zone";
  return {
    architectureLocked: [...new Set(architectureLocked)],
    productExact: [...new Set(
      catalogItems.filter((item) => item.id && referencedProductIds.has(item.id)).map((item) => item.name),
    )],
    designMutable,
    heroType,
    functionalHero: /home[\s-]*office|office/i.test(roomType)
      ? "workstation"
      : rendererProse(plan?.heroElement ?? "primary room function")
        .replace(/^the\s+/i, "")
        .replace(/\s+is\b.*$/i, ""),
  };
}

function proseValues(value: unknown): string[] {
  if (typeof value === "string") return [rendererProse(value).replace(/[.:;]+$/g, "").trim()].filter(Boolean);
  if (Array.isArray(value)) return value.flatMap(proseValues);
  if (!value || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !/^(id|priority|evidence|role|zone|status)$/i.test(key))
    .flatMap(([, entry]) => proseValues(entry));
}

function sentence(value: string): string {
  const clean = rendererProse(value).replace(/^[\s:;-]+|[\s:;-]+$/g, "").trim();
  if (!clean) return "";
  return /[.!?]$/.test(clean) ? clean : `${clean}.`;
}

function visibleFillerInstruction(filler: RendererFiller): string {
  const category = filler.category.replace(/_/g, " ");
  const placement = ({
    rug: "across the open foreground, clear of circulation",
    plant: "against the back wall, clear of openings and circulation",
    art: "on the back wall",
    textile: "where it reads as intentional softness",
    small_lighting: "where it provides practical illumination",
    generic_soft_seating: "outside the main circulation path",
    floating_shelf: "on an unobstructed wall",
  } as Record<string, string>)[filler.category] ?? rendererProse(filler.placement).trim();
  const signal = ({
    rug: "a tailored natural wool rug with subtle woven texture",
    plant: "one tall loose-branched sculptural plant in a simple stoneware vessel",
    art: "one large tonal abstract artwork in a simple narrow frame",
    textile: "a tailored natural linen or wool textile with subtle woven texture",
    small_lighting: "one simple sculptural ceramic or blackened-metal light",
  } as Record<string, string>)[filler.category] ?? proseValues(filler.styleSignal)[0] ?? category;
  const expectation = proseValues(filler.renderExpectation).join(" ");
  const requiredVisible = filler.renderExpectation === "required_visible" ||
    expectation === "required visible" ||
    /\b(required|must|visible|show|include|appear)\b/i.test(expectation);
  const location = placement ? ` ${placement}` : "";
  const purpose = proseValues(filler.purpose)[0];
  if (requiredVisible) {
    return `Show ${signal}${location}.`;
  }
  const expectationDirection = expectation && !requiredVisible
    ? ` ${sentence(expectation)}`
    : "";
  return [
    `Place ${signal}${location}.`,
    purpose ? sentence(`Let it ${purpose.replace(/^(?:to\s+)?/i, "")}`) : "",
    expectationDirection,
  ].filter(Boolean).join(" ");
}

export function buildRequiredVisibleInterventionExpectations(
  plan: RoomCompositionPlan | null | undefined,
  roomAnalysis?: RoomAnalysis | null,
): RequiredVisibleInterventionExpectation[] {
  if (!plan) return [];
  const hasEverett = plan.compositionRoles.some((entry) =>
    /\beverett long wood foyer table\b/i.test(entry.item));
  const hasTeal = /\bteal\b/i.test(JSON.stringify(roomAnalysis ?? {}));
  return plan.stylingStrategy.designerFillers
    .filter((filler) => filler.state === "assigned" && filler.renderExpectation === "required_visible")
    .map((filler) => ({
      expectedDescription: filler.category === "rug"
        ? "a generous tailored wool area rug grounding the open foreground"
        : filler.category === "art"
          ? hasEverett
            ? `one large tonal abstract artwork hung directly on the ${hasTeal ? "teal " : ""}paneled wall above the Everett console`
            : "one large tonal abstract artwork hung directly on the primary back wall"
          : filler.category === "plant"
            ? hasEverett
              ? "one tall loose-branched sculptural plant in a simple stoneware vessel near the Everett console"
              : "one tall loose-branched sculptural plant in a simple stoneware vessel near the back wall"
            : proseValues(filler.styleSignal)[0] || filler.category.replace(/_/g, " "),
    }));
}

function requiredTransformationInstruction(
  plan?: RoomCompositionPlan,
  roomAnalysis?: RoomAnalysis | null,
): string {
  const descriptions = buildRequiredVisibleInterventionExpectations(plan, roomAnalysis)
    .map((entry) => entry.expectedDescription);
  if (descriptions.length === 0) return "";
  const joined = descriptions.length === 1
    ? descriptions[0]
    : `${descriptions.slice(0, -1).join(", ")}, and ${descriptions.at(-1)}`;
  return `Complete the redesign with ${descriptions.length} clearly visible interventions: ${joined}.`;
}

function compositionInstructions(
  plan?: RoomCompositionPlan,
  authority?: RendererAuthorityClasses,
): string {
  if (!plan) {
    return "Build clear, calm, visually disciplined, carefully balanced, highly coherent at every scale, with foreground-to-background depth around the primary room function, believable proportions, edited negative space, and open circulation.";
  }
  const hierarchy = plan.visualHierarchy;
  const describe = (value: string) => {
    const clean = rendererProse(value)
      .replace(/:\s*.+$/, "")
      .replace(/^the\s+/i, "")
      .replace(/\s+(?:holds|anchors|creates|provides|supplies|grounds)\b.*$/i, "");
    if (/^rug\b/i.test(clean)) return "a generous tactile rug";
    if (/^art\b/i.test(clean)) return "edited artwork";
    if (/^plant\b/i.test(clean)) return "quiet greenery";
    if (clean.length > 80 && /\bwall\b/i.test(clean)) return "the existing feature-wall architecture";
    return clean;
  };
  const hero = describe(
    plan.compositionRoles.find((entry) => entry.role === "hero")?.item ?? plan.heroElement,
  );
  const supportingMidground = plan.compositionRoles
    .filter((entry) => entry.role === "secondary_support")
    .map((entry) => describe(entry.item))
    .filter(Boolean);
  const background = [...new Set([
    ...plan.compositionRoles
    .filter((entry) => entry.role === "background_anchor")
    .map((entry) => describe(entry.item))
    .filter(Boolean),
    ...hierarchy.background.map(describe).filter(Boolean),
  ])].filter((item) => !/\b(console|foyer table|everett)\b/i.test(item));
  const consoleAnchor = plan.compositionRoles.find((entry) =>
    entry.role === "background_anchor" && /\b(console|foyer table|everett)\b/i.test(entry.item));
  const consoleWall = consoleAnchor && /everett long wood foyer table/i.test(consoleAnchor.item)
    ? "paneled background wall"
    : hierarchy.background.some((entry) => /\bpanel(?:ed|ing)?\b/i.test(entry))
      ? "paneled background wall"
      : "background wall";
  const hasForegroundIntervention = plan.stylingStrategy.designerFillers.some(
    (filler) => filler.state === "assigned" && ["rug", "generic_soft_seating"].includes(filler.category),
  );
  return rendererProse([
    authority?.heroType === "functional_zone"
      ? `Make the ${authority.functionalHero} the compositional hero; its movable components may be aesthetically upgraded.`
      : `Keep ${hero.replace(/^the\s+/i, "")} as the exact visual hero in the midground.`,
    authority?.heroType !== "functional_zone" && supportingMidground.length
      ? `Let ${supportingMidground.join(" and ")} provide functional support without competing.`
      : "",
    hasForegroundIntervention ? "" : "Maintain an open, intentionally composed foreground.",
    authority?.heroType !== "functional_zone" && background.length
      ? `Let ${background.join(" and ")} anchor the background.`
      : "",
    consoleAnchor
      ? `Place ${describe(consoleAnchor.item)} against the ${consoleWall} as a secondary anchor, clearly subordinate to the workstation.`
      : "",
    `Maintain edited negative space. ${plan.stylingStrategy.negativeSpaceInstructions
      .map((instruction) => sentence(instruction.replace(
        /^Preserve clear circulation in Circulation zone \d+:\s*(.)/i,
        (_match, firstLetter: string) => `Keep ${firstLetter.toLowerCase()}`,
      )))
      .join(" ")}`,
  ].filter(Boolean).join(" "));
}

function designerFillerInstructions(plan?: RoomCompositionPlan): string {
  const fillers = ((plan?.stylingStrategy.designerFillers ?? []) as RendererFiller[])
    .filter((filler) => filler.state === "assigned" && filler.renderExpectation !== "required_visible");
  const refinements = plan?.functionalClutterRefinements ?? [];
  if (fillers.length === 0 && refinements.length === 0) return "";
  const categories = [...new Set(fillers.map((filler) =>
    filler.category.replace("small_lighting", "small lamp").replace("desk_accessory", "desk accessory")))];
  const support = categories.length
    ? `Add restrained asymmetric ${categories.join(" and ")} accents at varied scales, leaving catalog surfaces and silhouettes exposed.`
    : "";
  const functionRefinement = refinements.length
    ? "Quiet the technology, coordinate task lighting, and present cables neatly but believably without reducing function."
    : "";
  return `${support} ${functionRefinement}`.trim();
}

function styleCounterbalanceInstruction(plan?: RoomCompositionPlan): string {
  const styling = plan?.stylingStrategy as RendererStylingStrategy | undefined;
  const strengthRank = { light: 1, moderate: 2, strong: 3 } as const;
  const riskSignals = [...(styling?.styleRiskSignals ?? [])]
    .sort((left, right) => strengthRank[right.strength] - strengthRank[left.strength]);
  const response = styling?.styleResponse;
  if (riskSignals.length || response) {
    const fillerCategories = new Set(
      (styling?.designerFillers ?? []).map((filler) => filler.category),
    );
    const answerParts = response
      ? [
          response.forms.replace(/\s+with\s+/i, ", "),
          !fillerCategories.has("art") ? response.artDirection : "",
          !["rug", "textile", "generic_soft_seating"].some((category) =>
            fillerCategories.has(category as RendererFiller["category"])
          ) ? response.textileDirection : "",
          response.objectDirection.replace(/\s+and\s+natural elements\b/i, ""),
          !fillerCategories.has("plant") ? response.greeneryDirection : "",
        ].map(rendererProse).map((entry) => entry.replace(/[.!]+$/g, "")).filter(Boolean)
      : [];
    const answer = [...new Set(answerParts)].join(" and ");
    return answer ? sentence(`Use ${answer}`) : "";
  }
  const counterbalance = plan?.stylingStrategy.styleCounterbalance;
  if (!counterbalance ||
    !["moderate", "strong"].includes(counterbalance.strength) ||
    counterbalance.dominantRisk === "none") {
    return "";
  }
  const rationale = rendererProse(counterbalance.rationale)
    .replace(/[.!]+$/g, "")
    .replace(/^because\s+/i, "");
  return (
    `Because ${rationale}, offset those cues with clean contemporary forms, abstract art, sculptural ceramics, ` +
    "tailored textiles, and organic greenery; avoid farmhouse or traditional accessories."
  );
}

function materialApplicationInstructions(plan?: RoomCompositionPlan): string {
  const applications = plan?.materialStrategy.materialApplications ?? [];
  if (applications.length === 0) {
    return "Layer restrained, believable natural materials with enough contrast to avoid a uniformly wood-and-beige room.";
  }
  return applications.map((application) => {
    const target = rendererProse(application.target)
      .replace(/\s*\+\s*/g, " and ")
      .replace(/,\s*(?:ground|provide|balance|support|repeat)\b.*$/i, "");
    const material = rendererProse(application.material)
      .replace(/^coordinate\s+.+?\s+with\s+/i, "")
      .replace(/^coordinate\s+/i, "");
    if (/\band\b/i.test(target)) {
      return `Coordinate ${material} across ${target} without matching them.`;
    }
    return `Use ${material} on ${target} to add tactile contrast and material depth.`;
  }).join(" ");
}

function lightingInstructions(plan?: RoomCompositionPlan): string {
  if (!plan) return "Preserve the existing natural-light direction with warm, realistic exposure.";
  const practical = plan.lightingStrategy.practicalLighting.map((lighting) =>
    `Use ${lighting.source} to ${lighting.purpose}.`
  ).join(" ");
  const daylightIntent = (plan.lightingStrategy.daylight ??
    (plan.lightingStrategy as unknown as { daylightIntent?: string }).daylightIntent ??
    "Preserve the existing daylight direction").replace(/[.!]+$/g, "");
  const daylight = /left side of (?:the )?room daylight/i.test(daylightIntent)
    ? "Preserve the daylight direction from the left side of the room."
    : sentence(daylightIntent);
  const exposure = rendererProse(plan.lightingStrategy.exposureIntent).replace(/[.!]+$/g, "");
  const shadows = rendererProse(
    plan.lightingStrategy.shadowIntent ?? "soft dimensional shadows that reveal material depth",
  ).replace(/[.!]+$/g, "").replace(/^use\s+/i, "");
  const fluentExposure = exposure.replace(/^balance\s+/i, "balanced ");
  return `${daylight} ${practical} Use ${fluentExposure} with ${shadows}.`.replace(/\s+/g, " ").trim();
}

function categoryFidelityInstruction(item: CatalogPromptItem): string {
  const category = `${item.category} ${item.productSubcategory ?? ""} ${item.name}`.toLowerCase();
  let construction: string;
  if (/\b(console|foyer|table|desk)\b/.test(category)) {
    const proportion = (item.widthIn && item.depthIn && item.widthIn / item.depthIn >= 3) ||
        (/\b(console|foyer)\b/.test(category) && /\blong\b/.test(category))
      ? "long, narrow proportions, "
      : "";
    construction = `${proportion}top profile, support or leg construction, shelf or drawer configuration, and overall silhouette`;
  } else if (/\b(sofa|chair|sectional|bench|ottoman|seating)\b/.test(category)) {
    construction = "frame proportions, back and arm profile, cushion count and tailoring, upholstery, and overall silhouette";
  } else if (/\b(rug|carpet)\b/.test(category)) {
    construction = "exact shape, border and pattern layout, pile or weave texture, color relationships, and edge treatment";
  } else if (/\b(lamp|light|sconce|chandelier|pendant)\b/.test(category)) {
    construction = "shade shape, stem or arm geometry, base, hardware finish, and recognizable lighting silhouette";
  } else if (/\b(cabinet|dresser|credenza|bookcase|shelf|storage)\b/.test(category)) {
    construction = "case proportions, door and drawer rhythm, hardware, base construction, finish, and recognizable silhouette";
  } else if (/\b(bed|headboard)\b/.test(category)) {
    construction = "headboard profile, frame proportions, upholstery or wood treatment, joinery details, and recognizable silhouette";
  } else {
    construction = "distinctive proportions, material transitions, construction details, finish, and recognizable silhouette";
  }
  const attributes = item.visualAttributes;
  const attributeText = attributes
    ? ` Match ${attributes.dominantColor} ${attributes.primaryMaterial}, ${attributes.finish} finish, ` +
      `${attributes.visualWeight} visual weight${attributes.woodTone ? `, ${attributes.woodTone} wood tone` : ""}` +
      `${attributes.metalFinish ? `, and ${attributes.metalFinish} metalwork` : ""}.`
    : "";
  const rawNotes = rendererProse(item.notes ?? "").slice(0, 180);
  const listedNotes = /^[a-z0-9 ,&/-]+$/i.test(rawNotes)
    ? rawNotes.split(",").map((entry) => entry.trim()).filter((entry) => entry && !/^wood$/i.test(entry))
    : [];
  const notes = rawNotes
    ? listedNotes.length > 0
      ? ` Use ${listedNotes.length === 1 ? listedNotes[0] : `${listedNotes.slice(0, -1).join(", ")} and ${listedNotes.at(-1)}`} as specified.`
      : ` Keep ${rawNotes}.`
    : "";
  return `Preserve ${construction}.${attributeText}${notes} Do not substitute, omit, duplicate, or redesign it.`;
}

function semanticPlacementInstruction(plan: RoomLayoutPlan, productId: string): string {
  const placement = plan.placements.find((candidate) => candidate.productId === productId);
  if (!placement) return "";
  const wall = placement.wallId
    ? plan.roomSummary.walls.find((candidate) => candidate.id === placement.wallId)?.label
    : undefined;
  const rawIntent = [placement.intendedZone, placement.reason].find((candidate) =>
    Boolean(candidate) && !/\b(?:zone[-_ ]?\d+|normalized|coordinate|id)\b/i.test(candidate));
  const intent = rendererProse(rawIntent ?? "")
    .replace(/^(?:place|position|locate)\s+(?:it\s+)?/i, "")
    .replace(/\bzone\b/gi, "area")
    .replace(/[.!]+$/g, "");
  const relation = wall
    ? `against the ${wall}`
    : intent
      ? `in the ${intent.replace(/^the\s+/i, "")}`
      : /\b(console|foyer)\b/i.test(placement.productName)
        ? "against the room's established focal wall"
        : "within its intended furnishing area";
  const orientation = placement.orientation === "front-facing"
    ? "facing naturally into the room"
    : placement.orientation.replace(/-/g, " ");
  return `Place ${placement.productName} ${relation}, ${orientation}, while keeping circulation open.`;
}

/**
 * Build the compact production contract sent to GPT Image 2. Room_Rules.md is
 * still the source of the architecture, style, quality, and negative guidance,
 * but only bounded render-relevant excerpts are included here.
 */
export function buildRestylePrompt(
  styleId: string | undefined,
  roomType: string,
  dimensions?: RoomDimensions,
  catalogItems: CatalogPromptItem[] = [],
  moodId?: string,
  roomAnalysis?: RoomAnalysis | null,
  roomProgram?: RoomProgram | null,
  layoutPlan?: RoomLayoutPlan,
  imageRoleManifest?: ImageRoleManifestEntry[],
  compositionPlan?: RoomCompositionPlan | null,
): string {
  const room = ROOM_LABELS[roomType] ?? roomType.replace(/-/g, " ");
  const rules = loadRoomRulesGuidance();
  const placementIds = layoutPlan
    ? new Set(layoutPlan.placements.map((placement) => placement.productId))
    : null;
  const renderableCatalogItems = placementIds
    ? catalogItems.filter((item) => item.isPlaceholder || (item.id && placementIds.has(item.id)))
    : catalogItems;
  const selectedReferences = imageRoleManifest
    ? resolveImageRoleManifest(renderableCatalogItems, imageRoleManifest)
    : selectProductReferenceImages(renderableCatalogItems);
  const authority = buildRendererAuthorityClasses(
    roomType,
    roomAnalysis,
    renderableCatalogItems,
    imageRoleManifest ?? buildImageRoleManifest(renderableCatalogItems),
    compositionPlan,
  );
  const referenceNumberByItem = new Map(
    selectedReferences
      .map((reference, index) => ({ reference, imageNumber: index + 2 }))
      .filter(({ reference }) => reference.angle === "primary")
      .map(({ reference, imageNumber }) => [reference.item, imageNumber]),
  );
  const clip = (value: string, max: number) =>
    value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
  const plan = planRoomFurnishings(roomType, [], dimensions, roomProgram);
  const catalogReferences = selectedReferences.length > 0
    ? selectedReferences.map((reference, index) => {
        const item = reference.item;
        const imageNumber = index + 2;
        if (reference.angle === "secondary") {
          return (
            `IMAGE ${imageNumber} — additional angle of ${clip(item.name, 60)}. ` +
            "Use it only to resolve the same product's three-dimensional form; it is not a separate product."
          );
        }
        return (
          `IMAGE ${imageNumber} — primary product-fidelity reference for ${clip(item.name, 60)}. ` +
          categoryFidelityInstruction(item)
        );
      }).join(" ")
    : "No catalog product images are attached.";
  const descriptionLedProducts = selectShoppableCatalogItems(renderableCatalogItems)
    .filter((item) => !referenceNumberByItem.has(item));
  const descriptionLedText = descriptionLedProducts.length > 0
    ? ` Products without an attached image remain exact catalog identities and are description-led only: ${
        descriptionLedProducts.map((item) =>
          `${clip(item.name, 50)} (${item.category}). ${categoryFidelityInstruction(item)}`
        ).join("; ")
      }`
    : "";
  const placementText = layoutPlan
    ? layoutPlan.placements.map((placement) =>
        compositionPlan && /\b(console|foyer)\b/i.test(placement.productName)
          ? ""
          : semanticPlacementInstruction(layoutPlan, placement.productId)
      ).filter(Boolean).join(" ")
    : `${plan.openFloorGuidance} Use credible scale and preserve circulation.`;
  const placeholders = selectPlaceholderItems(renderableCatalogItems);
  const legacyPlaceholderText = placeholders.length > 0
    ? placeholders.map((item) =>
        `${item.category} to complete the room's function`
      ).join(" ")
    : "Do not introduce supporting objects beyond those authorized here.";
  const finishedIntent = compositionPlan
    ? `Create a resolved Earthy Modern ${room}; the ${authority.functionalHero} is the primary functional design moment, while its movable components remain open to refinement.`
    : (() => {
        const editableFinishes = roomProgram && roomAnalysis
          ? `Refresh existing surfaces with ${roomProgram.paletteAnchors.wallTreatment} and tailored ` +
            `${roomProgram.materialStory.find((material) => /linen|cotton|wool|woven|textile/i.test(material)) ?? roomProgram.materialStory[0]} accents while retaining the flooring and architectural profiles. `
          : "";
        return `Create a complete, functional, professionally designed ${room}. ${editableFinishes}` +
          "Use selective but sufficient layering so the result feels finished, warm, and lived-in. " +
          "Balance large simple forms with tactile contrast and a clear focal hierarchy.";
      })();
  const fillers = compositionPlan
    ? designerFillerInstructions(compositionPlan)
    : placeholders.length > 0
      ? `Use only restrained supporting ${legacyPlaceholderText}; these are generic styling elements, never catalog substitutes.`
      : legacyPlaceholderText;
  const styleDefinition = (
    `Use clean contemporary silhouettes, tailored linen and wool, asymmetry, ` +
    `sculptural greenery, and tonal abstract art in ${rules.paletteMaterials.slice(0, 3).join(", ")}. ` +
    `${styleCounterbalanceInstruction(compositionPlan ?? undefined)} ` +
    `${materialApplicationInstructions(compositionPlan ?? undefined)} ${fillers}`
  ).replace(/\s+/g, " ").trim();
  const designMood = (MOODS[moodId ?? rules.defaultMoodId]?.direction ?? rules.moodFragment)
    .replace(/Mood affects brightness and contrast only and must not override style\./i, "")
    .replace(
      /Warm balanced exposure, layered tonal depth, gentle shadow, and inviting evening-ready warmth\./i,
      "Warm layered exposure, tonal depth, and gentle shadow.",
    )
    .replace(/\s+/g, " ")
    .trim();
  const lighting = `${lightingInstructions(compositionPlan ?? undefined)} ${compositionPlan ? "" : designMood} ` +
    "Render a photorealistic North + Neighbor interior with natural texture, contact shadows, straight lines, and restrained contrast.";

  return [
    "ORIGINAL ROOM AUTHORITY — Lock Image 1's camera, perspective, crop, room geometry, fixed architecture, openings, and permanent flooring. Specified rugs may cover the flooring. Do not alter architecture.",
    `CATALOG PRODUCT REFERENCES — Images 2 onward are exact product references, never composition authority. ${catalogReferences}${descriptionLedText} ${placementText}`,
    `PRESERVED FUNCTION / EXACT ITEMS — ${preservationInstructions(compositionPlan ?? undefined, roomAnalysis, roomType)}`,
    `COMPOSITION — ${requiredTransformationInstruction(compositionPlan ?? undefined, roomAnalysis)} ${compositionInstructions(compositionPlan ?? undefined, authority)}`,
    `DESIGN INTENT — ${finishedIntent}`,
    `EARTHY MODERN MATERIAL + STYLE DIRECTION — ${styleDefinition}`,
    `LIGHTING / PHOTOGRAPHY — ${lighting}`,
    compositionPlan
      ? "SHORT NEGATIVE CONSTRAINTS — no farmhouse styling; no warped furniture, altered openings, haze, text, or collage."
      : conciseNegativeConstraints(rules, styleId, roomAnalysis)
        .replace(/^NEGATIVE CONSTRAINTS/, "SHORT NEGATIVE CONSTRAINTS"),
  ].join("\n");
}

/**
 * Run the restyle pipeline.
 *
 * With catalog products, one GPT Image 2 request receives the original room
 * first, followed by a bounded set of product-fidelity references. The prompt maps
 * every reference to its exact catalog identity and validated placement while
 * keeping the original room authoritative.
 *
 * Without products, one GPT Image 2 instruction edit is used.
 *
 * After generation, a cheap vision grader (Room_Rules.md §11–12) checks the
 * output for structural drift. On architectural failure the pipeline retries
 * once with a narrowed GPT Image 2 prompt (§13 Architecture failure path).
 * Both attempts are logged so drift can be tracked over time.
 * Per §13, repeated failure throws a ProviderError.
 */
function imageAsDataUrl(image: GeneratedImage): string {
  return `data:${image.contentType};base64,${image.buffer.toString("base64")}`;
}

function isProminentFurnishingRole(role: string): boolean {
  return /\b(sofa|sectional|seating|chair|bed|table|desk|island|cabinet|console|dresser|bookcase|storage|rug)\b/i
    .test(role);
}

export function describeGradeFailures(
  grade: StructuralGradeResult,
  catalogReferences: CatalogGradeReference[] = [],
): string[] {
  const failures: string[] = [];
  if (grade.hard_fail || grade.scores.architecture_camera < GRADE_ARCH_PASS) {
    failures.push(`room structure and camera (${grade.scores.architecture_camera}/30)`);
  }
  if (grade.scores.style_legibility < GRADE_STYLE_PASS) {
    failures.push(`style clarity (${grade.scores.style_legibility}/20)`);
  }
  if (grade.scores.photorealism < GRADE_PHOTOREALISM_PASS) {
    failures.push(`photorealism (${grade.scores.photorealism}/5)`);
  }
  if (grade.scores.buildability < GRADE_BUILDABILITY_PASS) {
    failures.push(`practical layout quality (${grade.scores.buildability}/5)`);
  }
  if (
    catalogReferences.length > 0 &&
    (
      grade.scores.catalog_product_fidelity < GRADE_CATALOG_PRODUCT_PASS ||
      !areProminentCatalogProductsPassing(grade, catalogReferences)
    )
  ) {
    failures.push(`selected-product fidelity (${grade.scores.catalog_product_fidelity}/20)`);
  }
  if (grade.total < GRADE_TOTAL_NEAR_PASS) {
    failures.push(`overall design quality (${grade.total}/120)`);
  }
  return failures.length > 0 ? failures : [`overall design quality (${grade.total}/120)`];
}

function repeatedGradeFailureUserMessage(
  grade: StructuralGradeResult,
  catalogReferences: CatalogGradeReference[],
): string {
  const dimensions = describeGradeFailures(grade, catalogReferences);
  const joined = dimensions.length === 1
    ? dimensions[0]
    : `${dimensions.slice(0, -1).join(", ")} and ${dimensions.at(-1)}`;
  return `The AI redesign did not pass quality review for ${joined} after two attempts. Please try again.`;
}

function expectedOutputPixels(size: SupportedOutputSize): { width: number; height: number } {
  const [width, height] = size.split("x").map(Number);
  return { width, height };
}

/** Reject an intermediate whose provider pixels no longer match the original pinned canvas. */
export async function validateGeneratedImageCanvas(
  image: GeneratedImage,
  pinnedSize: SupportedOutputSize,
): Promise<void> {
  const metadata = await sharp(image.buffer).metadata();
  const expected = expectedOutputPixels(pinnedSize);
  if (metadata.width !== expected.width || metadata.height !== expected.height) {
    throw new OpenAiImageError(
      "The AI image service returned an unusable result. Please try again.",
      `Architecture drift guard rejected generated dimensions ${metadata.width ?? "unknown"}x${metadata.height ?? "unknown"}; pinned original canvas is ${pinnedSize}`,
    );
  }
}

async function normaliseGeneratedImage(image: GeneratedImage, pinnedSize?: SupportedOutputSize): Promise<GeneratedImage> {
  await validateGeneratedImage(image.buffer);
  if (pinnedSize) {
    await validateGeneratedImageCanvas(image, pinnedSize);
  }
  return image;
}

/**
 * The structural grader is intentionally provider-independent: it evaluates
 * the completed GPT Image result and can request one narrowed retry without
 * ever creating an image itself.
 */
async function runGeneratedImageWithGradeCheck(
  firstImage: GeneratedImage,
  sourceUrl: string,
  prompt: string,
  log: PipelineLogger,
  regenerate: {
    architecture: (narrowedPrompt: string) => Promise<GeneratedImage>;
    quality: (narrowedPrompt: string) => Promise<GeneratedImage>;
    catalog: (narrowedPrompt: string, target: CatalogGradeReference) => Promise<GeneratedImage>;
  },
  catalogReferences: CatalogGradeReference[] = [],
  initialGrade: StructuralGradeResult | null | undefined,
): Promise<{ image: GeneratedImage; graded: boolean; structuralGrade: StructuralGradeResult | null }> {
  const grade = initialGrade === undefined
    ? await gradeStructuralFidelity(sourceUrl, imageAsDataUrl(firstImage), log, catalogReferences)
    : initialGrade;
  if (grade === null) {
    log.info({}, "Structural grader unavailable — serving first GPT Image result without grade check");
    return { image: firstImage, graded: false, structuralGrade: null };
  }

  log.info(
    {
      hard_fail: grade.hard_fail,
      hard_fail_reasons: grade.hard_fail_reasons,
      scores: grade.scores,
      total: grade.total,
      detected_style: grade.detected_style,
      structural_drift: grade.hard_fail || grade.scores.architecture_camera < GRADE_ARCH_PASS,
      acceptance_failure: isGradeFailing(grade, catalogReferences),
      attempt: 1,
    },
    isGradePassing(grade, catalogReferences)
      ? "Structural grade passed"
      : `Structural grade failed (arch=${grade.scores.architecture_camera}/30, total=${grade.total}/120, hard_fail=${grade.hard_fail})`,
  );
  if (isGradePassing(grade, catalogReferences)) return { image: firstImage, graded: true, structuralGrade: grade };
  if (isGradeNearThreshold(grade, catalogReferences)) {
    log.info(
      { total: grade.total, near_threshold_minimum: GRADE_TOTAL_NEAR_PASS },
      "Accepted near-threshold grade because every required quality dimension passed",
    );
    return { image: firstImage, graded: true, structuralGrade: grade };
  }

  const requiresArchitectureRetry =
    grade.hard_fail || grade.scores.architecture_camera < GRADE_ARCH_PASS;
  const hasCatalogFailure =
    catalogReferences.length > 0 &&
    (
      grade.scores.catalog_product_fidelity < GRADE_CATALOG_PRODUCT_PASS ||
      !areProminentCatalogProductsPassing(grade, catalogReferences)
    );
  const productRepairTarget = hasCatalogFailure && !requiresArchitectureRetry
    ? selectNarrowProductRepairTarget(grade, catalogReferences)
    : null;
  if (hasCatalogFailure && !requiresArchitectureRetry && !productRepairTarget) {
    throw new ProviderError(
      "The AI redesign could not reproduce the selected products reliably. Please try again.",
      "Catalog acceptance failed, but the result was not eligible for a narrow single-product repair.",
    );
  }
  const retryPrompt = requiresArchitectureRetry
    ? buildNarrowedArchitecturePrompt(prompt, grade.regeneration_instruction)
    : productRepairTarget
    ? buildSingleProductRepairPrompt(grade, productRepairTarget, prompt)
    : buildQualityRetryPrompt(prompt, grade);
  log.info(
    { regeneration_instruction: grade.regeneration_instruction },
    requiresArchitectureRetry
      ? "Architecture failed acceptance — retrying GPT Image 2 with a narrowed architecture-lock prompt"
      : "Quality failed acceptance — retrying GPT Image 2 while preserving successful geometry",
  );
  const retryImage = requiresArchitectureRetry
    ? await regenerate.architecture(retryPrompt)
    : productRepairTarget
      ? await regenerate.catalog(retryPrompt, productRepairTarget)
      : await regenerate.quality(retryPrompt);
  const retryGrade = await gradeStructuralFidelity(sourceUrl, imageAsDataUrl(retryImage), log, catalogReferences);

  if (retryGrade === null) {
    log.info({ attempt: 2 }, "Retry structural grade unavailable — serving retry result (ungraded)");
    return { image: retryImage, graded: false, structuralGrade: null };
  }

  log.info(
    {
      hard_fail: retryGrade.hard_fail,
      hard_fail_reasons: retryGrade.hard_fail_reasons,
      scores: retryGrade.scores,
      total: retryGrade.total,
      detected_style: retryGrade.detected_style,
      structural_drift: retryGrade.hard_fail || retryGrade.scores.architecture_camera < GRADE_ARCH_PASS,
      acceptance_failure: isGradeFailing(retryGrade, catalogReferences),
      attempt: 2,
    },
    isGradePassing(retryGrade, catalogReferences)
      ? "Retry structural grade passed"
      : `Retry structural grade still failing (arch=${retryGrade.scores.architecture_camera}/30, total=${retryGrade.total}/120)`,
  );
  if (
    !isGradePassing(retryGrade, catalogReferences) &&
    !isGradeNearThreshold(retryGrade, catalogReferences)
  ) {
    throw new ProviderError(
      repeatedGradeFailureUserMessage(retryGrade, catalogReferences),
      `Repeated acceptance failure: attempt 1 total=${grade.total}/120, arch=${grade.scores.architecture_camera}/30, ` +
        `style=${grade.scores.style_legibility}/20; attempt 2 total=${retryGrade.total}/120, ` +
        `arch=${retryGrade.scores.architecture_camera}/30, style=${retryGrade.scores.style_legibility}/20`,
    );
  }
  if (!isGradePassing(retryGrade, catalogReferences)) {
    log.info(
      { total: retryGrade.total, near_threshold_minimum: GRADE_TOTAL_NEAR_PASS, attempt: 2 },
      "Accepted near-threshold retry because every required quality dimension passed",
    );
  }
  return { image: retryImage, graded: true, structuralGrade: retryGrade };
}

function productFindingPasses(finding: CatalogProductFidelityFinding | undefined): boolean {
  return Boolean(
    finding?.detected &&
    finding.score >= PROMINENT_PRODUCT_FIDELITY_MIN &&
    finding.identity_confidence >= PROMINENT_PRODUCT_IDENTITY_CONFIDENCE_MIN,
  );
}

export function selectNarrowProductRepairTarget(
  grade: StructuralGradeResult,
  references: CatalogGradeReference[],
): CatalogGradeReference | null {
  const nonCatalogTotal = grade.total - grade.scores.catalog_product_fidelity;
  const roomAndStyleExcellent =
    !grade.hard_fail &&
    nonCatalogTotal >= 87 &&
    grade.scores.architecture_camera >= GRADE_ARCH_PASS &&
    grade.scores.style_legibility >= GRADE_STYLE_PASS &&
    grade.scores.photorealism >= GRADE_PHOTOREALISM_PASS &&
    grade.scores.buildability >= GRADE_BUILDABILITY_PASS;
  if (!roomAndStyleExcellent) return null;

  const findingById = new Map(
    grade.catalog_product_fidelity_details.map((finding) => [finding.product_id, finding]),
  );
  const failures = references.filter((reference) =>
    !productFindingPasses(findingById.get(reference.productId)));
  return failures.length === 1 ? failures[0] : null;
}

export function buildSingleProductRepairPrompt(
  _grade: StructuralGradeResult,
  target: CatalogGradeReference,
  originalPrompt: string,
): string {
  const fidelity = categoryFidelityInstruction({
    name: target.productName,
    category: target.requiredRole,
  });
  const replacement = (
    "CATALOG PRODUCT REFERENCES — IMAGE 1 is the accepted room composition. " +
    `IMAGE 2 is the sole product-fidelity reference for ${target.productName}. ${fidelity} ` +
    `Correct only ${target.productName} while preserving its established placement, orientation, footprint, and scale. ` +
    "Keep every other furnishing, finish, accessory, and design relationship from Image 1 unchanged."
  );
  if (/^CATALOG PRODUCT REFERENCES —/m.test(originalPrompt)) {
    return originalPrompt.replace(
      /^CATALOG PRODUCT REFERENCES —.*$/m,
      replacement,
    );
  }
  return [
    "ORIGINAL ROOM AUTHORITY — Preserve the accepted Image 1 camera, perspective, crop, geometry, architecture, and openings.",
    "DESIGN INTENT — Retain the accepted finished-room design and correct only one product identity.",
    "PRESERVED FUNCTION / EXACT ITEMS — Preserve all established room functions and existing items.",
    replacement,
    "COMPOSITION — Keep the accepted hierarchy, circulation, and negative space unchanged.",
    "EARTHY MODERN MATERIAL + STYLE DIRECTION — Preserve the accepted materials, styling, and contemporary Earthy Modern character.",
    "LIGHTING / PHOTOGRAPHY — Preserve the accepted light direction, exposure, shadows, and photorealistic detail.",
    "SHORT NEGATIVE CONSTRAINTS — no room redesign; no product substitution; no moved furnishings; no architectural changes.",
  ].join("\n");
}

function candidateStrength(
  grade: StructuralGradeResult | null,
  catalogReferences: CatalogGradeReference[],
): [number, number, number, number] {
  if (!grade) return [0, -1, -1, -1];
  const passing = isGradePassing(grade, catalogReferences) ? 1 : 0;
  return [
    passing,
    grade.total,
    grade.scores.architecture_camera,
    grade.scores.catalog_product_fidelity,
  ];
}

function chooseStrongerCandidate(
  candidates: Array<{
    image: GeneratedImage;
    grade: StructuralGradeResult | null;
  }>,
  catalogReferences: CatalogGradeReference[],
): { image: GeneratedImage; grade: StructuralGradeResult | null } {
  return candidates.reduce((strongest, candidate) => {
    const currentStrength = candidateStrength(candidate.grade, catalogReferences);
    const strongestStrength = candidateStrength(strongest.grade, catalogReferences);
    const stronger = currentStrength.some((value, index) => value > strongestStrength[index] &&
      currentStrength.slice(0, index).every((prefix, prefixIndex) => prefix === strongestStrength[prefixIndex]));
    return stronger ? candidate : strongest;
  });
}

export async function callInteriorDesign(
  sourceUrl: string,
  prompt: string,
  log: PipelineLogger,
  options: {
    products?: CatalogPromptItem[];
    styleId?: string;
    roomType?: string;
    onProgress?: (progress: string) => void | Promise<void>;
    candidateCount?: 1 | 2;
    imageRoleManifest?: ImageRoleManifestEntry[];
    layoutPlan?: RoomLayoutPlan;
    roomProgram?: RoomProgram | null;
    roomAnalysis?: RoomAnalysis | null;
    allowRenderRetry?: boolean;
  } = {},
): Promise<{ buffer: Buffer; graded: boolean; structuralGrade: StructuralGradeResult | null }> {
  const availableItems = options.products ?? [];
  const plannedItems = options.layoutPlan
    ? options.layoutPlan.placements.map((placement) => {
        const item = availableItems.find((candidate) => candidate.id === placement.productId);
        if (!item) {
          throw new RoomLayoutPlanningError(
            `Validated placement references unavailable product ${placement.productId}`,
          );
        }
        return item;
      })
    : availableItems.slice(0, 10);
  // Pin once from the immutable original so retries cannot silently change framing.
  const pinnedOutputSize = await outputSizeForSource(sourceUrl);
  // Some legacy callers supply their own prompt rather than buildRestylePrompt.
  // Do not duplicate or expand the concise renderer brief's authority section.
  const sourceInvariants = prompt.includes("ORIGINAL ROOM AUTHORITY —") ||
    prompt.includes("ORIGINAL ROOM\n")
    ? ""
    : `${describeOpeningInventory(options.roomAnalysis)} ${describeFunctionCriticalItems(options.roomAnalysis, loadRoomRulesGuidance())} ` +
      "Preserve the exact source camera position, crop, orientation, and lens perspective. HARD FAIL: invented opening.";
  const lockedPrompt = `${prompt}${sourceInvariants ? ` ${sourceInvariants}` : ""}`;

  // One transient model failure must not discard the whole paid chain — retry
  // each GPT Image 2 pass once before giving up.
  const editWithRetry = async (
    roomSource: ImageEditSource,
    productSources: ImageEditSource[],
    editPrompt: string,
  ): Promise<GeneratedImage> => {
    try {
      return await normaliseGeneratedImage(
        await editRoomWithReferences(roomSource, productSources, editPrompt, pinnedOutputSize),
        pinnedOutputSize,
      );
    } catch (err) {
      if (options.allowRenderRetry === false) throw err;
      log.info({ err }, "GPT Image 2 pass failed — retrying once");
      return normaliseGeneratedImage(
        await editRoomWithReferences(roomSource, productSources, editPrompt, pinnedOutputSize),
        pinnedOutputSize,
      );
    }
  };

  try {
    let firstEditedImage: GeneratedImage;
    if (plannedItems.length > 0) {
      const rendererPrompt = prompt.includes("ORIGINAL ROOM AUTHORITY —") ||
        prompt.includes("ORIGINAL ROOM\n")
        ? prompt
        : buildRestylePrompt(
            options.styleId,
            options.roomType ?? "room",
            undefined,
            plannedItems,
            undefined,
            options.roomAnalysis,
            options.roomProgram,
            options.layoutPlan,
            options.imageRoleManifest,
          );
      const correctionSummary = (value: string) => {
        const withoutBrief = value
          .replace(/DESIGN BRIEF —[\s\S]*?— END DESIGN BRIEF\./, "")
          .replace(
            /(?:ORIGINAL ROOM AUTHORITY|DESIGN INTENT|PRESERVED FUNCTION \/ EXACT ITEMS|CATALOG PRODUCT REFERENCES|COMPOSITION|EARTHY MODERN MATERIAL \+ STYLE DIRECTION|LIGHTING \/ PHOTOGRAPHY|SHORT NEGATIVE CONSTRAINTS) —[\s\S]*/i,
            "",
          );
        const concise = rendererProse(withoutBrief.replace(/\s+/g, " ").trim());
        const words = concise.split(/\s+/).filter(Boolean);
        return words.length > 65 ? `${words.slice(0, 65).join(" ")}…` : concise;
      };
      const addCorrection = (
        base: string,
        correction: string,
        section: "authority" | "lighting",
      ): string => {
        if (!correction) return base;
        const nextHeading = section === "authority"
          ? "\nDESIGN INTENT —"
          : "\nSHORT NEGATIVE CONSTRAINTS —";
        return base.replace(nextHeading, ` ${correction}${nextHeading}`);
      };

      const selectedReferences = (
        options.imageRoleManifest
          ? resolveImageRoleManifest(plannedItems, options.imageRoleManifest)
          : selectProductReferenceImages(plannedItems)
       ).map(({ item, url: photo, angle }) => ({ item, photo, angle }));

      const runMultiReferenceRender = async (
        retryCorrection = "",
      ): Promise<GeneratedImage> => {
        await options.onProgress?.("Rendering the complete room");
        return editWithRetry(
          sourceUrl,
          selectedReferences.map(({ photo }) => photo),
          addCorrection(rendererPrompt, retryCorrection, "authority"),
        );
      };

      log.info(
        {
          plannedCount: plannedItems.length,
          catalogCount: selectShoppableCatalogItems(plannedItems).length,
          placeholderCount: selectPlaceholderItems(plannedItems).length,
        },
        "Running multi-reference GPT Image 2 redesign from the required room furnishing plan",
      );
       firstEditedImage = await runMultiReferenceRender();
       const candidateImages = [firstEditedImage];
       if (options.candidateCount === 2) {
         // Candidate B deliberately starts from sourceUrl again, never from A.
          candidateImages.push(await runMultiReferenceRender());
       }
       const productGradeReferences = selectedReferences
         .filter(({ angle }) => angle === "primary")
         .map(({ item, photo }) => ({
           productId: item.id!,
           productName: item.name,
           requiredRole: normalizedCatalogRequiredRole(item),
           url: photo,
           prominent: isProminentFurnishingRole(normalizedCatalogRequiredRole(item)),
         }))
         .filter((reference) => Boolean(reference.productId));
       const candidateGrades: Array<StructuralGradeResult | null> = [];
       for (const candidate of candidateImages) {
         candidateGrades.push(await gradeStructuralFidelity(
           sourceUrl,
           imageAsDataUrl(candidate),
           log,
           productGradeReferences,
         ));
       }
       const selectedCandidate = chooseStrongerCandidate(
         candidateImages.map((image, index) => ({ image, grade: candidateGrades[index] })),
         productGradeReferences,
       );
       const selectedCandidateIndex = candidateImages.indexOf(selectedCandidate.image);
       log.info({
         candidate_count: candidateImages.length,
         selected_candidate: selectedCandidateIndex === 1 ? "B" : "A",
         candidate_totals: candidateGrades.map((grade) => grade?.total ?? null),
         candidate_catalog_fidelity: candidateGrades.map(
           (grade) => grade?.scores.catalog_product_fidelity ?? null,
         ),
       }, "Selected strongest independently generated room candidate");
       if (options.allowRenderRetry === false) {
         return {
           buffer: selectedCandidate.image.buffer,
           graded: selectedCandidate.grade !== null,
           structuralGrade: selectedCandidate.grade,
         };
       }
      await options.onProgress?.("Checking room fidelity");
      const { image, graded, structuralGrade } = await runGeneratedImageWithGradeCheck(
         selectedCandidate.image,
        sourceUrl,
        rendererPrompt,
        log,
        {
          architecture: (narrowedPrompt) =>
            runMultiReferenceRender(correctionSummary(narrowedPrompt)),
          quality: (narrowedPrompt) => editWithRetry(
            selectedCandidate.image,
            selectedReferences.map(({ photo }) => photo),
            addCorrection(
              rendererPrompt,
              `Refine Image 1 without changing its accepted composition or correctly rendered catalog products. ${correctionSummary(narrowedPrompt)}`,
              "lighting",
            ),
          ),
          catalog: (narrowedPrompt, target) =>
            editWithRetry(selectedCandidate.image, [target.url], narrowedPrompt),
        },
        productGradeReferences,
        selectedCandidate.grade,
      );
      return { buffer: image.buffer, graded, structuralGrade };
    } else {
      log.info({}, "Running GPT Image 2 photo edit");
      await options.onProgress?.("Transforming your room");
      firstEditedImage = await editWithRetry(sourceUrl, [], lockedPrompt);
    }

    await options.onProgress?.("Checking room fidelity");
    const candidateImages = [firstEditedImage];
    if (options.candidateCount === 2) {
      // Candidate B deliberately starts from the untouched sourceUrl again.
      candidateImages.push(await editWithRetry(sourceUrl, [], lockedPrompt));
    }
    const candidateGrades: Array<StructuralGradeResult | null> = [];
    for (const candidate of candidateImages) {
      candidateGrades.push(await gradeStructuralFidelity(sourceUrl, imageAsDataUrl(candidate), log));
    }
    const selectedCandidate = chooseStrongerCandidate(
      candidateImages.map((image, index) => ({ image, grade: candidateGrades[index] })),
      [],
    );
    log.info({
      candidate_count: candidateImages.length,
      selected_candidate: candidateImages.indexOf(selectedCandidate.image) === 1 ? "B" : "A",
      candidate_totals: candidateGrades.map((grade) => grade?.total ?? null),
    }, "Selected strongest independently generated room candidate");
    if (options.allowRenderRetry === false) {
      return {
        buffer: selectedCandidate.image.buffer,
        graded: selectedCandidate.grade !== null,
        structuralGrade: selectedCandidate.grade,
      };
    }
    const { image, graded, structuralGrade } = await runGeneratedImageWithGradeCheck(
      selectedCandidate.image,
      sourceUrl,
        options.layoutPlan ? `${lockedPrompt} ${describeRoomLayout(options.layoutPlan)}` : lockedPrompt,
      log,
      {
        architecture: (narrowedPrompt) => editWithRetry(sourceUrl, [], narrowedPrompt),
        quality: (narrowedPrompt) => editWithRetry(selectedCandidate.image, [], narrowedPrompt),
        catalog: (narrowedPrompt) => editWithRetry(sourceUrl, [], narrowedPrompt),
      },
      [],
      selectedCandidate.grade,
    );
    return { buffer: image.buffer, graded, structuralGrade };
  } catch (error) {
    if (error instanceof OpenAiImageError) {
      throw new ProviderError(error.userMessage, error.message);
    }
    throw error;
  }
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
    "CRITICAL REQUIREMENT: Preserve the exact camera, crop, perspective, room dimensions, flooring, and all permanent " +
    "architecture. Every window, door, wall, ceiling, fireplace, vent, and built-in MUST appear in exactly " +
    "the same position, size, shape, and proportion as the original photograph — no exceptions. " +
    "Change only the editable finishes and furnishings explicitly authorized by the design brief. " +
    "Do not change the camera angle, crop logic, or perspective under any circumstances. " +
    "Do not include style reference images; rely on the original photograph alone. " +
    furnishingIntent
  );
}

/**
 * Build the non-architectural retry path from Room_Rules.md §13. Geometry
 * already passed, so preserve it while strengthening only the weak style and
 * finish signals rather than rewriting the room.
 */
export function buildQualityRetryPrompt(
  originalPrompt: string,
  grade: StructuralGradeResult,
): string {
  const styleWeak = grade.scores.style_legibility < GRADE_STYLE_PASS;
  const productWeak = grade.scores.catalog_product_fidelity < GRADE_CATALOG_PRODUCT_PASS;
  const instruction = grade.regeneration_instruction
    ? ` Address this evaluation feedback: ${grade.regeneration_instruction}`
    : "";
  const focus = productWeak
    ? "Restore the exact supplied catalog product identities. Match each referenced product's silhouette, proportions, material, color, arms, base or legs, cushions, seams, and distinctive construction without substitution. "
    : styleWeak
    ? "Strengthen only the selected style's required signals, materials, forms, and contrast so the style is unmistakable. "
    : "Improve only the weak photographic fidelity: crisp natural edges, clean architectural lines, realistic wood grain and fabric weave, smooth painted walls, clear product details, natural daylight, balanced contrast, accurate contact shadows, material realism, scale, and layout. Remove blur, haze, grain, smeared or muddy textures, washed-out color, painterly artifacts, sharpening halos, warped furniture, melted decor, fake texture overlays, and excessive denoising. Generate real detail natively rather than upscaling or sharpening. ";
  return (
    "QUALITY CORRECTION RETRY — preserve the successful room geometry exactly: identical camera, crop, perspective, walls, windows, doors, floor, ceiling, trim, built-ins, and circulation. " +
    focus +
    "Do not redesign the architecture or add random accessories. " +
    instruction +
    originalPrompt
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
  // Diagnostic-only opt-out. Never disables generation, grading, or recovery,
  // and production retains the normal probe even if this development flag leaks.
  if (
    ["development", "test"].includes(process.env.NODE_ENV ?? "") &&
    process.env.SKIP_STARTUP_REPLICATE_MODEL_PROBE === "true"
  ) {
    log.info(
      { grader_event: "startup_probe_skipped", reason: "development_test_flag" },
      "Structural grader startup model-information probe skipped by development/test flag",
    );
    return;
  }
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
  catalogReferences: CatalogGradeReference[],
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
                  ...catalogReferences.flatMap((reference, index) => [
                    {
                      type: "text" as const,
                      text: `Image ${index + 3}: catalog product ${reference.productId}, ${reference.productName}, required role ${reference.requiredRole}, prominent=${reference.prominent}.`,
                    },
                    { type: "image_url" as const, image_url: { url: reference.url } },
                  ]),
                  {
                    type: "text",
                    text:
                       "Image 1 is the original room and Image 2 is the redesign. " +
                       "Evaluate semantic/design quality and exact identity fidelity for every named catalog reference. Return strict JSON only.",
                  },
                ],
              },
            ],
             max_tokens: 1400,
          },
        }),
        signal: AbortSignal.timeout(45_000),
      },
    );

    if (!createRes.ok) {
      log.info(
        {
          grader_provider: "replicate_scout",
          grader_outcome: "skipped_unavailable",
          status: createRes.status,
          attempt,
        },
        "Replicate Scout structural grader unavailable",
      );
      return null; // HTTP error → bail immediately to the managed fallback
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
        {
          grader_provider: "replicate_scout",
          grader_outcome: "bad_reply_non_json",
          rawPreview: rawText.slice(0, 300),
          attempt,
        },
        `Structural grader attempt ${attempt}: non-JSON reply`,
      );
      return { unusable: `non_json:${rawText.slice(0, 60)}` };
    }

    const parsed = JSON.parse(jsonMatch[0]) as unknown;
    const grade = normaliseGrade(parsed);
    if (grade === null || !hasCompleteCatalogFidelityDetails(grade, catalogReferences)) {
      log.info(
        {
          grader_provider: "replicate_scout",
          grader_outcome: "bad_reply_invalid_schema",
          rawPreview: rawText.slice(0, 300),
          attempt,
        },
        `Structural grader attempt ${attempt}: valid JSON but invalid schema`,
      );
      return { unusable: "invalid_schema" };
    }

    return { grade };
  } catch (err) {
    log.info(
      {
        grader_provider: "replicate_scout",
        grader_outcome: "bad_reply_error",
        err: String(err),
        attempt,
      },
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
const GRADER_IMAGE_MAX_DIMENSION = 1024;

async function graderImageBuffer(input: string): Promise<Buffer> {
  if (input.startsWith("data:")) {
    const match = /^data:[^;,]+;base64,([\s\S]+)$/.exec(input);
    if (!match) throw new Error("Unsupported grader image data URL");
    return Buffer.from(match[1], "base64");
  }

  const response = await fetch(input, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Could not load grader image (${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Build a small, provider-only derivative. The source and generated masters
 * are never mutated or replaced.
 */
async function prepareGraderImage(input: string): Promise<string> {
  const source = await graderImageBuffer(input);
  const jpeg = await sharp(source, { failOn: "error", animated: false })
    .rotate()
    .resize({
      width: GRADER_IMAGE_MAX_DIMENSION,
      height: GRADER_IMAGE_MAX_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 80 })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

async function invokeManagedGrader(
  originalUrl: string,
  generatedUrl: string,
  systemPrompt: string,
  log: PipelineLogger,
  catalogReferences: CatalogGradeReference[],
): Promise<StructuralGradeResult | null> {
  const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  if (!token || !baseUrl) {
    log.info(
      { grader_provider: "managed_openai", grader_outcome: "skipped_no_credentials" },
      "Managed structural grader fallback is not configured",
    );
    return null;
  }

  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-5.4-mini",
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: originalUrl, detail: "high" } },
              { type: "image_url", image_url: { url: generatedUrl, detail: "high" } },
              ...catalogReferences.flatMap((reference, index) => [
                {
                  type: "text" as const,
                  text: `Image ${index + 3}: catalog product ${reference.productId}, ${reference.productName}, required role ${reference.requiredRole}, prominent=${reference.prominent}.`,
                },
                { type: "image_url" as const, image_url: { url: reference.url, detail: "high" } },
              ]),
              {
                type: "text",
                 text: "Evaluate Image 2 against Image 1 and every named catalog reference. Return the complete semantic/design scorecard.",
              },
            ],
          },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "structural_grade",
            strict: true,
            schema: STRUCTURAL_GRADE_JSON_SCHEMA,
          },
        },
        max_completion_tokens: 1200,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`Managed structural grader unavailable (${response.status})`);
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    const raw = Array.isArray(content)
      ? content.map((part) =>
          typeof part === "string" ? part :
            part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
              ? String((part as { text: string }).text) : "",
        ).join("")
      : String(content ?? "");
     const grade = normaliseGrade(JSON.parse(raw));
     if (!grade || !hasCompleteCatalogFidelityDetails(grade, catalogReferences)) {
       throw new Error("Managed semantic grader returned an invalid or incomplete scorecard");
     }
    log.info(
      {
        grader_provider: "managed_openai",
        grader_outcome: "ran",
        total: grade.total,
        architecture_camera: grade.scores.architecture_camera,
      },
      "Managed structural grader fallback ran successfully",
    );
    return grade;
  } catch (err) {
    log.info(
      { grader_provider: "managed_openai", grader_outcome: "skipped_error", err: String(err) },
      "Managed structural grader fallback was unavailable",
    );
    return null;
  }
}

export async function gradeStructuralFidelity(
  originalUrl: string,
  generatedUrl: string,
  log: PipelineLogger,
  catalogReferences: CatalogGradeReference[] = [],
): Promise<StructuralGradeResult | null> {
  const token = process.env.REPLICATE_API_TOKEN;
  const hasManagedFallback =
    Boolean(process.env.AI_INTEGRATIONS_OPENAI_API_KEY) &&
    Boolean(process.env.AI_INTEGRATIONS_OPENAI_BASE_URL);
  if (!token && !hasManagedFallback) {
    log.info(
      { grader_provider: "replicate_scout", grader_outcome: "skipped_no_token" },
      "Structural grader skipped — no grader provider is configured",
    );
    return null;
  }

  let boundedOriginal: string;
  let boundedGenerated: string;
  try {
    [boundedOriginal, boundedGenerated] = await Promise.all([
      prepareGraderImage(originalUrl),
      prepareGraderImage(generatedUrl),
    ]);
    log.info(
      {
        grader_provider: "image_preparation",
        grader_outcome: "inputs_prepared",
        format: "jpeg",
        max_dimension: GRADER_IMAGE_MAX_DIMENSION,
      },
      "Prepared bounded structural grader image inputs",
    );
  } catch (err) {
    log.info(
      {
        grader_provider: "image_preparation",
        grader_outcome: "skipped_input_error",
        err: String(err),
      },
      "Structural grader inputs could not be prepared",
    );
    return null;
  }

  const systemPrompt = buildDesignQualitySystemPrompt(catalogReferences.length > 0);

  // ---------------------------------------------------------------------------
  // Bounded re-ask loop: retry on unusable replies (non-JSON, invalid schema,
  // or transient errors). HTTP-level failures bail immediately — retrying a
  // genuine model outage wastes time and still won't produce a scorecard.
  // ---------------------------------------------------------------------------
  if (!token) {
    log.info(
      { grader_provider: "replicate_scout", grader_outcome: "skipped_no_token" },
      "Replicate Scout structural grader is not configured — trying managed fallback",
    );
    return invokeManagedGrader(boundedOriginal, boundedGenerated, systemPrompt, log, catalogReferences);
  }

  for (let attempt = 1; attempt <= GRADER_MAX_ATTEMPTS; attempt++) {
    const result = await invokeGraderOnce(
      boundedOriginal, boundedGenerated, token, systemPrompt, attempt, log, catalogReferences,
    );

    if (result === null) {
      // HTTP-level failure — model is unavailable, stop immediately.
      return invokeManagedGrader(boundedOriginal, boundedGenerated, systemPrompt, log, catalogReferences);
    }

    if ("grade" in result) {
      // Got a valid scorecard.
      const { grade } = result;
      log.info(
        {
          grader_outcome: "ran",
          grader_provider: "replicate_scout",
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
        {
          grader_provider: "replicate_scout",
          grader_outcome: "retrying",
          attempt,
          nextAttempt: attempt + 1,
          reason: result.unusable,
        },
        `Structural grader attempt ${attempt} unusable — retrying (attempt ${attempt + 1}/${GRADER_MAX_ATTEMPTS})`,
      );
    }
  }

  log.info(
    { grader_provider: "replicate_scout", grader_outcome: "skipped_all_unusable", attempts: GRADER_MAX_ATTEMPTS },
    `Replicate Scout returned unusable output on all ${GRADER_MAX_ATTEMPTS} attempts — trying managed fallback`,
  );
  return invokeManagedGrader(boundedOriginal, boundedGenerated, systemPrompt, log, catalogReferences);
}

function isCompletePostRenderReport(
  report: PostRenderQualityReport,
  expectations: readonly RequiredVisibleInterventionExpectation[],
  catalogReferences: readonly CatalogGradeReference[],
  requireFreshCatalogCompliance = false,
): boolean {
  if (!hasCompleteRequiredVisibleInterventionResults(report, expectations)) return false;
  if (requireFreshCatalogCompliance && !report.freshCatalogCompliance) return false;
  const expectedCatalogIds = new Set(catalogReferences.map((reference) => reference.productId));
  const actualCatalogIds = new Set(report.catalogFidelity.map((finding) => finding.product_id));
  return expectedCatalogIds.size === actualCatalogIds.size &&
    [...expectedCatalogIds].every((productId) => actualCatalogIds.has(productId));
}

async function invokeManagedPostRenderQuality(
  originalUrl: string,
  generatedUrl: string,
  systemPrompt: string,
  log: PipelineLogger,
  expectations: readonly RequiredVisibleInterventionExpectation[],
  catalogReferences: readonly CatalogGradeReference[],
  requireFreshCatalogCompliance = false,
): Promise<PostRenderQualityReport | null> {
  const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  if (!token || !baseUrl) return null;
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-5.4-mini",
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: originalUrl, detail: "high" } },
              { type: "image_url", image_url: { url: generatedUrl, detail: "high" } },
              ...catalogReferences.flatMap((reference, index) => [
                {
                  type: "text" as const,
                  text: `Image ${index + 3}: exact catalog reference ${reference.productId}, ${reference.productName}.`,
                },
                { type: "image_url" as const, image_url: { url: reference.url, detail: "high" } },
              ]),
              {
                type: "text",
                text: "Image 1 is the original room and Image 2 is the completed redesign. Return the report-only QC JSON.",
              },
            ],
          },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "post_render_quality",
            strict: true,
            schema: postRenderQualityJsonSchema(requireFreshCatalogCompliance),
          },
        },
        max_completion_tokens: 1800,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`Managed post-render QC unavailable (${response.status})`);
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    const raw = Array.isArray(content)
      ? content.map((part) =>
          typeof part === "string" ? part :
            part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
              ? String((part as { text: string }).text) : "",
        ).join("")
      : String(content ?? "");
    const report = normalisePostRenderQualityReport(JSON.parse(raw), requireFreshCatalogCompliance);
    if (!report || !isCompletePostRenderReport(
      report, expectations, catalogReferences, requireFreshCatalogCompliance,
    )) {
      throw new Error("Managed post-render QC returned an incomplete report");
    }
    log.info(
      { grader_provider: "managed_openai", grader_outcome: "ran" },
      "Managed report-only post-render QC ran successfully",
    );
    return report;
  } catch (err) {
    log.info(
      { grader_provider: "managed_openai", grader_outcome: "skipped_error", err: String(err) },
      "Managed report-only post-render QC was unavailable",
    );
    return null;
  }
}

async function invokePostRenderQualityOnce(
  originalUrl: string,
  generatedUrl: string,
  token: string,
  systemPrompt: string,
  attempt: number,
  log: PipelineLogger,
  expectations: readonly RequiredVisibleInterventionExpectation[],
  catalogReferences: readonly CatalogGradeReference[],
  requireFreshCatalogCompliance = false,
): Promise<{ report: PostRenderQualityReport } | { unusable: string } | null> {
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
                  ...catalogReferences.flatMap((reference, index) => [
                    {
                      type: "text" as const,
                      text: `Image ${index + 3}: exact catalog reference ${reference.productId}, ${reference.productName}.`,
                    },
                    { type: "image_url" as const, image_url: { url: reference.url } },
                  ]),
                  {
                    type: "text",
                    text: "Image 1 is the original room and Image 2 is the completed redesign. Return the report-only QC JSON.",
                  },
                ],
              },
            ],
            max_tokens: 1800,
          },
        }),
        signal: AbortSignal.timeout(45_000),
      },
    );
    if (!createRes.ok) {
      log.info(
        { grader_provider: "replicate_scout", grader_outcome: "skipped_unavailable", status: createRes.status, attempt },
        "Replicate Scout report-only post-render QC unavailable",
      );
      return null;
    }
    const prediction = (await createRes.json()) as {
      id: string;
      status: string;
      output?: string | string[];
      urls?: { get: string };
    };
    const output = prediction.status === "succeeded"
      ? prediction.output ?? ""
      : await pollReplicateOutput(
          prediction.id,
          prediction.urls?.get ?? `${REPLICATE_BASE}/predictions/${prediction.id}`,
        );
    const rawText = Array.isArray(output) ? output.join("") : output;
    const jsonMatch = /\{[\s\S]*\}/.exec(rawText);
    if (!jsonMatch) return { unusable: "non_json" };
    const report = normalisePostRenderQualityReport(
      JSON.parse(jsonMatch[0]), requireFreshCatalogCompliance,
    );
    if (!report || !isCompletePostRenderReport(
      report, expectations, catalogReferences, requireFreshCatalogCompliance,
    )) {
      return { unusable: "invalid_schema" };
    }
    return { report };
  } catch (err) {
    log.info(
      { grader_provider: "replicate_scout", grader_outcome: "bad_reply_error", err: String(err), attempt },
      "Replicate Scout report-only post-render QC request failed",
    );
    return { unusable: `error:${String(err).slice(0, 60)}` };
  }
}

/**
 * Run additive post-render QC without changing structural acceptance or
 * requesting another image. This function only observes and reports.
 */
export async function gradePostRenderQuality(
  originalUrl: string,
  generatedUrl: string,
  requestedStyle: string,
  expectations: readonly RequiredVisibleInterventionExpectation[],
  log: PipelineLogger,
  catalogReferences: readonly CatalogGradeReference[] = [],
  requireFreshCatalogCompliance = false,
): Promise<PostRenderQualityReport | null> {
  let boundedOriginal: string;
  let boundedGenerated: string;
  try {
    [boundedOriginal, boundedGenerated] = await Promise.all([
      prepareGraderImage(originalUrl),
      prepareGraderImage(generatedUrl),
    ]);
  } catch (err) {
    log.info(
      { grader_provider: "image_preparation", grader_outcome: "skipped_input_error", err: String(err) },
      "Report-only post-render QC inputs could not be prepared",
    );
    return null;
  }

  const systemPrompt = buildPostRenderQualitySystemPrompt(
    requestedStyle,
    expectations,
    catalogReferences.length > 0,
    requireFreshCatalogCompliance,
  );
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) {
    return invokeManagedPostRenderQuality(
      boundedOriginal,
      boundedGenerated,
      systemPrompt,
      log,
      expectations,
      catalogReferences,
      requireFreshCatalogCompliance,
    );
  }

  for (let attempt = 1; attempt <= GRADER_MAX_ATTEMPTS; attempt++) {
    const result = await invokePostRenderQualityOnce(
      boundedOriginal,
      boundedGenerated,
      token,
      systemPrompt,
      attempt,
      log,
      expectations,
      catalogReferences,
      requireFreshCatalogCompliance,
    );
    if (result === null) {
      return invokeManagedPostRenderQuality(
        boundedOriginal,
        boundedGenerated,
        systemPrompt,
        log,
        expectations,
        catalogReferences,
        requireFreshCatalogCompliance,
      );
    }
    if ("report" in result) {
      log.info(
        { grader_provider: "replicate_scout", grader_outcome: "ran", attempt },
        "Report-only post-render QC ran successfully",
      );
      return result.report;
    }
  }

  return invokeManagedPostRenderQuality(
    boundedOriginal,
    boundedGenerated,
    systemPrompt,
    log,
    expectations,
    catalogReferences,
    requireFreshCatalogCompliance,
  );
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
 * @param regenFn   Called once on any Room Rules acceptance failure; returns a
 *                  URL for the targeted retry image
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
      structural_drift: grade.hard_fail || grade.scores.architecture_camera < GRADE_ARCH_PASS,
      acceptance_failure: isGradeFailing(grade),
      attempt: 1,
    },
    isGradePassing(grade)
      ? "Structural grade passed"
      : `Structural grade failed (arch=${grade.scores.architecture_camera}/30, total=${grade.total}/100, hard_fail=${grade.hard_fail})`,
  );

  if (isGradePassing(grade)) {
    return { url: firstUrl, graded: true };
  }

  const requiresArchitectureRetry =
    grade.hard_fail || grade.scores.architecture_camera < GRADE_ARCH_PASS;
  const retryPrompt = requiresArchitectureRetry
    ? buildNarrowedArchitecturePrompt(prompt, grade.regeneration_instruction)
    : buildQualityRetryPrompt(prompt, grade);
  log.info(
    { regeneration_instruction: grade.regeneration_instruction },
    requiresArchitectureRetry
      ? "Architecture failed acceptance — retrying with narrowed architecture-lock prompt"
      : "Quality failed acceptance — retrying while preserving successful geometry",
  );

  const retryUrl = await regenFn(retryPrompt);
  const retryGrade = await gradeStructuralFidelity(sourceUrl, retryUrl, log);

  if (retryGrade !== null) {
    log.info(
      {
        hard_fail: retryGrade.hard_fail,
        hard_fail_reasons: retryGrade.hard_fail_reasons,
        scores: retryGrade.scores,
        total: retryGrade.total,
        detected_style: retryGrade.detected_style,
        structural_drift: retryGrade.hard_fail || retryGrade.scores.architecture_camera < GRADE_ARCH_PASS,
        acceptance_failure: isGradeFailing(retryGrade),
        attempt: 2,
      },
      isGradePassing(retryGrade)
        ? "Retry structural grade passed"
        : `Retry structural grade still failing (arch=${retryGrade.scores.architecture_camera}/30, total=${retryGrade.total}/100)`,
    );

    // Per Room_Rules.md §13: "After repeated failure, return a clear retry
    // message instead of silently serving an unrelated room."
    if (!isGradePassing(retryGrade)) {
      throw new ProviderError(
        "The AI redesign could not meet the required room and style quality after two attempts. Please try again.",
        `Repeated acceptance failure: attempt 1 total=${grade.total}/100, arch=${grade.scores.architecture_camera}/30, ` +
          `style=${grade.scores.style_legibility}/20; attempt 2 total=${retryGrade.total}/100, ` +
          `arch=${retryGrade.scores.architecture_camera}/30, style=${retryGrade.scores.style_legibility}/20`,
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
