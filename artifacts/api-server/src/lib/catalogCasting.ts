import { db, catalogItems } from "@workspace/db";
import { asc, eq, isNull } from "drizzle-orm";
import type {
  CatalogPromptItem,
  CatalogRequirementSpec,
  PipelineLogger,
} from "./interiorRestyle.js";
import type { RoomProgram } from "./roomProgram.js";
import { ObjectStorageService } from "./objectStorage.js";

export interface ProductVisualAttributes {
  version: 1;
  dominantColor: string;
  colorValue: "light" | "mid" | "dark";
  undertone: "warm" | "neutral" | "cool";
  primaryMaterial: string;
  woodTone?: string;
  metalFinish?: string;
  formality: "casual" | "tailored" | "formal";
  visualWeight: "light" | "medium" | "substantial";
  finish: "matte" | "satin" | "glossy";
}

const objectStorageService = new ObjectStorageService();

const VISUAL_ATTRIBUTES_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "version", "dominantColor", "colorValue", "undertone", "primaryMaterial",
    "woodTone", "metalFinish", "formality", "visualWeight", "finish",
  ],
  properties: {
    version: { type: "integer", enum: [1] },
    dominantColor: { type: "string" },
    colorValue: { type: "string", enum: ["light", "mid", "dark"] },
    undertone: { type: "string", enum: ["warm", "neutral", "cool"] },
    primaryMaterial: { type: "string" },
    woodTone: { type: ["string", "null"] },
    metalFinish: { type: ["string", "null"] },
    formality: { type: "string", enum: ["casual", "tailored", "formal"] },
    visualWeight: { type: "string", enum: ["light", "medium", "substantial"] },
    finish: { type: "string", enum: ["matte", "satin", "glossy"] },
  },
} as const;

function cleanText(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Product visual attribute ${field} is missing`);
  }
  return value.trim().slice(0, 120);
}

export function validateProductVisualAttributes(value: unknown): ProductVisualAttributes {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Product visual attributes must be an object");
  }
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1) throw new Error("Product visual attributes version must be 1");
  if (!["light", "mid", "dark"].includes(String(raw.colorValue))) {
    throw new Error("Invalid product colorValue");
  }
  if (!["warm", "neutral", "cool"].includes(String(raw.undertone))) {
    throw new Error("Invalid product undertone");
  }
  if (!["casual", "tailored", "formal"].includes(String(raw.formality))) {
    throw new Error("Invalid product formality");
  }
  if (!["light", "medium", "substantial"].includes(String(raw.visualWeight))) {
    throw new Error("Invalid product visualWeight");
  }
  if (!["matte", "satin", "glossy"].includes(String(raw.finish))) {
    throw new Error("Invalid product finish");
  }
  return {
    version: 1,
    dominantColor: cleanText(raw.dominantColor, "dominantColor"),
    colorValue: raw.colorValue as ProductVisualAttributes["colorValue"],
    undertone: raw.undertone as ProductVisualAttributes["undertone"],
    primaryMaterial: cleanText(raw.primaryMaterial, "primaryMaterial"),
    ...(typeof raw.woodTone === "string" && raw.woodTone.trim()
      ? { woodTone: raw.woodTone.trim().slice(0, 120) }
      : {}),
    ...(typeof raw.metalFinish === "string" && raw.metalFinish.trim()
      ? { metalFinish: raw.metalFinish.trim().slice(0, 120) }
      : {}),
    formality: raw.formality as ProductVisualAttributes["formality"],
    visualWeight: raw.visualWeight as ProductVisualAttributes["visualWeight"],
    finish: raw.finish as ProductVisualAttributes["finish"],
  };
}

export function parseProductVisualAttributes(value: unknown): ProductVisualAttributes | undefined {
  try {
    if (typeof value === "string") return validateProductVisualAttributes(JSON.parse(value));
    return value == null ? undefined : validateProductVisualAttributes(value);
  } catch {
    return undefined;
  }
}

function candidateText(item: CatalogPromptItem): string {
  return [
    item.category,
    item.productSubcategory,
    ...(item.styleTags ?? []),
    item.name,
    item.notes ?? "",
  ].join(" ").toLowerCase();
}

export const CATALOG_ROLE_MATCH_POLICY = "strict-product-types-v1" as const;

export interface CatalogCastingPolicy {
  freshCatalogFurnishing?: boolean;
}

export const CATALOG_FRESH_CASTING_POLICY = {
  freshCatalogFurnishing: true,
} as const satisfies CatalogCastingPolicy;

type ProductRoleFamily =
  | "easel"
  | "pillow"
  | "rug"
  | "wall-art"
  | "chair"
  | "sofa"
  | "stool"
  | "bench"
  | "seating"
  | "side-table"
  | "console-table"
  | "coffee-table"
  | "dining-table"
  | "table"
  | "storage"
  | "floor-light"
  | "ceiling-light"
  | "table-light"
  | "lamp-base"
  | "lamp-shade"
  | "sconce-light"
  | "lighting";

function normalizedRoleText(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function hasPhrase(text: string, phrase: string): boolean {
  const normalizedText = ` ${normalizedRoleText(text)} `;
  const normalizedPhrase = normalizedRoleText(phrase);
  return Boolean(normalizedPhrase && normalizedText.includes(` ${normalizedPhrase} `));
}

/** Product identity comes from its category/subcategory/name, never broad style tags. */
function productRoleFamily(item: CatalogPromptItem): ProductRoleFamily | undefined {
  const identity = normalizedRoleText(
    `${item.category} ${item.productSubcategory ?? ""} ${item.name}`,
  );
  if (/\beasel\b/.test(identity)) return "easel";
  if (/\b(throw pillows?|pillows?|cushions?|poufs?)\b/.test(identity)) return "pillow";
  if (/\b(rugs?|carpets?|runners?)\b/.test(identity)) return "rug";
  if (/\b(wall art|artwork|print|paintings?|canvas|photographs?|drawings?|picture frame)\b/.test(identity)) {
    return "wall-art";
  }
  if (/\b(sofas?|sectionals?|loveseats?)\b/.test(identity)) return "sofa";
  if (/\b(stools?)\b/.test(identity)) return "stool";
  if (/\b(benches|bench)\b/.test(identity)) return "bench";
  if (/\b(chairs?|armchairs?|ottomans?|seats?)\b/.test(identity)) return "chair";
  if (/\b(seating)\b/.test(identity)) return "seating";
  if (/\b(floor lamp|floor light|standing lamp)\b/.test(identity)) return "floor-light";
  if (/\b(chandelier|pendant lights?|ceiling lights?|ceiling lighting|overhead lights?|flush mount|semi flush)\b/.test(identity)) {
    return "ceiling-light";
  }
  if (/\b(table lamp|desk lamp)\b/.test(identity)) {
    return "table-light";
  }
  if (/\b(lamp bases?|bases?)\b/.test(identity)) return "lamp-base";
  if (/\b(lamp shades?|shades?|lampshades?)\b/.test(identity)) return "lamp-shade";
  if (/\b(sconces?)\b/.test(identity)) return "sconce-light";
  if (/\b(lamp|light)\b/.test(identity)) return "lighting";
  if (/\b(side tables?|end tables?|nightstands?|night stands?)\b/.test(identity)) return "side-table";
  if (/\b(console tables?|foyer tables?)\b/.test(identity)) return "console-table";
  if (/\b(coffee tables?|cocktail tables?|center tables?)\b/.test(identity)) return "coffee-table";
  if (/\b(dining tables?)\b/.test(identity)) return "dining-table";
  if (/\b(storage|cabinet|credenza|bookcase|shelf|dresser|sideboard|console)\b/.test(identity)) {
    return "storage";
  }
  if (/\b(tables?|desk)\b/.test(identity)) {
    return "table";
  }
  return undefined;
}

function requirementRoleFamily(requirement: CatalogRequirementSpec): ProductRoleFamily | undefined {
  const roleName = normalizedRoleText(`${requirement.id} ${requirement.label}`);
  const text = normalizedRoleText(`${roleName} ${requirement.matchTerms.join(" ")}`);
  if (/\b(easel)\b/.test(roleName)) return "easel";
  if (/\b(pillows?|cushions?|poufs?)\b/.test(roleName)) return "pillow";
  if (/\b(rugs?|carpets?|runners?)\b/.test(roleName)) return "rug";
  if (/\b(wall art|artwork|art|prints?|paintings?|canvas|photographs?|drawings?)\b/.test(roleName)) {
    return "wall-art";
  }
  if (/\b(sofas?|sectionals?|loveseats?)\b/.test(roleName)) return "sofa";
  if (/\b(stools?)\b/.test(roleName)) return "stool";
  if (/\b(benches|bench)\b/.test(roleName)) return "bench";
  if (/\b(chairs?|armchairs?|ottomans?|seats?)\b/.test(roleName)) return "chair";
  if (/\b(seating)\b/.test(roleName)) return "seating";
  if (/\b(floor lamp|floor light|standing lamp)\b/.test(roleName)) return "floor-light";
  if (/\b(chandelier|pendant|ceiling light|ceiling lighting|overhead light|flush mount)\b/.test(roleName)) {
    return "ceiling-light";
  }
  if (/\b(table lamp|desk lamp|task light|task lighting)\b/.test(roleName)) return "table-light";
  if (/\b(lamp bases?|bases?)\b/.test(roleName)) return "lamp-base";
  if (/\b(lamp shades?|shades?|lampshades?)\b/.test(roleName)) return "lamp-shade";
  if (/\b(sconces?)\b/.test(roleName)) return "sconce-light";
  if (/\b(side tables?|end tables?|nightstands?|night stands?)\b/.test(roleName)) return "side-table";
  if (/\b(console tables?|foyer tables?)\b/.test(roleName)) return "console-table";
  if (/\b(coffee tables?|cocktail tables?|center tables?)\b/.test(roleName)) return "coffee-table";
  if (/\b(dining tables?)\b/.test(roleName)) return "dining-table";
  if (/\b(pillows?|cushions?|poufs?)\b/.test(text)) return "pillow";
  if (/\b(rugs?|carpets?|runners?)\b/.test(text)) return "rug";
  if (/\b(wall art|artwork|art|prints?|paintings?|canvas|photographs?|drawings?)\b/.test(text)) {
    return "wall-art";
  }
  if (/\b(chairs?|armchairs?|sofas?|sectionals?|loveseats?|stools?|benches|seating)\b/.test(text)) {
    return "seating";
  }
  if (/\b(side tables?|end tables?|nightstands?|night stands?)\b/.test(text)) return "side-table";
  if (/\b(console tables?|foyer tables?)\b/.test(text)) return "console-table";
  if (/\b(coffee tables?|cocktail tables?|center tables?)\b/.test(text)) return "coffee-table";
  if (/\b(dining tables?)\b/.test(text)) return "dining-table";
  if (/\b(lighting|lamp|light|sconce)\b/.test(text)) return "lighting";
  if (/\b(storage|cabinet|credenza|bookcase|shelf|dresser|sideboard|console)\b/.test(text)) {
    return "storage";
  }
  if (/\b(tables?|desk)\b/.test(text)) return "table";
  return undefined;
}

function productRoleIsCompatible(
  item: CatalogPromptItem,
  requirement: CatalogRequirementSpec,
  policy: CatalogCastingPolicy = {},
): boolean {
  const candidate = productRoleFamily(item);
  const requested = requirementRoleFamily(requirement);
  if (!requested) return !candidate;
  if (!candidate) return false;
  if (["easel", "pillow", "rug", "wall-art", "chair", "sofa", "stool", "bench",
    "side-table", "dining-table", "lamp-base", "lamp-shade"].includes(requested)) {
    return candidate === requested;
  }
  if (requested === "seating") return ["chair", "sofa", "stool", "bench", "seating"].includes(candidate);
  if (requested === "floor-light") return candidate === "floor-light";
  if (requested === "ceiling-light") return candidate === "ceiling-light";
  if (requested === "table-light") return candidate === "table-light";
  if (requested === "sconce-light") return candidate === "sconce-light";
  if (requested === "lighting") {
    return ["floor-light", "ceiling-light", "table-light", "sconce-light", "lighting"].includes(candidate);
  }
  if (requested === "coffee-table") {
    return policy.freshCatalogFurnishing
      ? candidate === "coffee-table"
      : ["coffee-table", "console-table", "table"].includes(candidate);
  }
  if (requested === "console-table") return ["console-table", "table"].includes(candidate);
  if (requested === "storage" && candidate === "console-table") return true;
  if (requested === "table") return ["table", "coffee-table", "console-table"].includes(candidate);
  if (["floor-light", "ceiling-light", "table-light", "lamp-base", "lamp-shade", "sconce-light", "lighting"].includes(candidate)) {
    return false;
  }
  return candidate === requested;
}

export function hasVerifiedProductDimensions(item: CatalogPromptItem): boolean {
  return [item.widthIn, item.depthIn, item.heightIn].every(
    (value) => typeof value === "number" && Number.isFinite(value) && value > 0,
  );
}

function hasVerifiedFootprintDimensions(
  item: CatalogPromptItem,
): item is CatalogPromptItem & { widthIn: number; depthIn: number } {
  return [item.widthIn, item.depthIn].every(
    (value) => typeof value === "number" && Number.isFinite(value) && value > 0,
  );
}

export type TargetFootprintFitOrientation = "as_cataloged" | "rotated_90";

/** Rugs may be quarter-turned within their target rectangle; other roles may not. */
export function targetFootprintFitOrientation(
  item: CatalogPromptItem,
  requirement: CatalogRequirementSpec,
): TargetFootprintFitOrientation | undefined {
  const target = requirement.targetFootprintIn;
  if (!target || !hasVerifiedFootprintDimensions(item)) return undefined;
  if (item.widthIn <= target.maxWidth && item.depthIn <= target.maxDepth) {
    return "as_cataloged";
  }
  if (
    requirementRoleFamily(requirement) === "rug" &&
    productRoleFamily(item) === "rug" &&
    item.depthIn <= target.maxWidth &&
    item.widthIn <= target.maxDepth
  ) {
    return "rotated_90";
  }
  return undefined;
}

function dimensionFieldCount(item: CatalogPromptItem): number {
  return [item.widthIn, item.depthIn, item.heightIn].filter(
    (value) => typeof value === "number" && Number.isFinite(value) && value > 0,
  ).length;
}

export function isMajorFurnitureCandidate(
  item: CatalogPromptItem,
  requirement: CatalogRequirementSpec,
): boolean {
  const text = `${requirement.id} ${requirement.label} ${requirement.matchTerms.join(" ")} ${candidateText(item)}`;
  return /\b(sofa|sectional|loveseat|bed|headboard|dresser|wardrobe|desk|dining table|dining-table|bookcase|cabinet|sideboard|credenza)\b/i.test(text);
}

/** Signed product references are the available proxy for useful catalog photography. */
export function productReferenceQuality(item: CatalogPromptItem): number {
  const unique = new Set((item.imageUrls ?? []).filter((url) => typeof url === "string" && url.trim()));
  if (unique.size === 0) return 0;
  return 1 + Math.min(unique.size - 1, 2);
}

export interface CatalogReadiness {
  /** Only major furniture uses dimensions as a strict ranking boundary. */
  majorDimensionTier: number;
  referenceQuality: number;
  dimensionCompleteness: number;
  score: number;
}

export function catalogReadiness(
  item: CatalogPromptItem,
  requirement: CatalogRequirementSpec,
): CatalogReadiness {
  const major = isMajorFurnitureCandidate(item, requirement);
  const dimensions = dimensionFieldCount(item);
  const verified = dimensions === 3;
  const references = productReferenceQuality(item);
  return {
    majorDimensionTier: major ? (verified ? 2 : dimensions > 0 ? 1 : 0) : 0,
    referenceQuality: references,
    dimensionCompleteness: dimensions,
    score:
      (major ? (verified ? 180 : dimensions > 0 ? 20 : -120) : dimensions * 4) +
      references * 36,
  };
}

function matchesCanonicalRole(text: string, requirement: CatalogRequirementSpec): boolean {
  const category = text.split(/\s+/, 1)[0] ?? "";
  const requirementText = [
    requirement.id,
    requirement.label,
    ...requirement.matchTerms,
  ].join(" ").toLowerCase();
  const hasAny = (value: string, terms: string[]) =>
    terms.some((term) => value.includes(term));

  if (
    hasAny(requirementText, ["chair", "seat", "seating", "stool", "bench"]) &&
    category === "chair"
  ) return true;

  if (
    hasAny(requirementText, ["storage", "cabinet", "credenza", "bookcase", "shelf", "file"]) &&
    category === "storage"
  ) return true;

  if (hasAny(requirementText, ["rug", "carpet"]) && category === "rug") {
    return true;
  }

  if (
    hasAny(requirementText, ["desk", "table", "console"]) &&
    category === "table"
  ) return true;

  const requiresLighting = hasAny(requirementText, [
    "light", "lamp", "chandelier", "pendant", "sconce",
  ]);
  const isLighting = category === "lamp" || category === "chandelier";
  if (requiresLighting && isLighting) {
    if (requirementText.includes("floor")) return text.includes("floor");
    if (hasAny(requirementText, ["task", "desk", "table"])) {
      return !hasAny(text, ["chandelier", "pendant", "sconce", "floor"]);
    }
    return true;
  }

  if (
    hasAny(requirementText, ["art", "print", "photograph", "drawing"]) &&
    category === "decor" &&
    hasAny(text, ["art", "print", "photograph", "drawing", "painting", "canvas"])
  ) return true;

  if (
    hasAny(requirementText, ["curtain", "drape", "window treatment"]) &&
    category === "decor" &&
    hasAny(text, ["curtain", "drape", "window treatment", "shade", "blind"])
  ) return true;

  return false;
}

export function requirementMatches(
  item: CatalogPromptItem,
  requirement: CatalogRequirementSpec,
  policy: CatalogCastingPolicy = {},
): boolean {
  if (!productRoleIsCompatible(item, requirement, policy)) return false;
  const text = candidateText(item);
  const requirementText = `${requirement.id} ${requirement.label} ${requirement.matchTerms.join(" ")}`
    .toLowerCase();
  const productIdentity = `${item.category} ${item.productSubcategory ?? ""} ${item.name}`
    .toLowerCase();
  if (/\b(art|artwork|print|painting|canvas|photograph|drawing)\b/.test(requirementText) &&
    /\beasel\b/.test(productIdentity)) {
    return false;
  }
  const matchesRole =
    requirement.matchTerms.some((term) => hasPhrase(text, term)) ||
    matchesCanonicalRole(text, requirement);
  if (!matchesRole) return false;
  return !requirement.qualifierTerms ||
    requirement.qualifierTerms.some((term) => hasPhrase(text, term));
}

export function inferProductVisualAttributes(item: CatalogPromptItem): ProductVisualAttributes {
  const text = candidateText(item);
  const has = (...terms: string[]) => terms.some((term) => text.includes(term));
  const dominantColor = [
    "oxblood", "rust", "terracotta", "ochre", "olive", "moss", "navy", "blue",
    "charcoal", "black", "espresso", "walnut", "oak", "cream", "ivory", "white",
  ].find((color) => has(color)) ?? "neutral";
  const primaryMaterial = [
    "walnut", "oak", "wood", "linen", "wool", "leather", "marble", "stone",
    "glass", "metal", "brass", "bronze", "steel", "ceramic", "cane", "seagrass",
  ].find((material) => has(material)) ?? "unspecified material";
  const dark = has("dark", "black", "charcoal", "espresso", "oxblood", "navy");
  const light = has("light", "pale", "white", "ivory", "cream", "oat", "chalk");
  const cool = has("cool", "gray", "grey", "chrome", "silver", "blue");
  const warm = has(
    "warm", "walnut", "oak", "cream", "camel", "rust", "terracotta",
    "brass", "bronze", "tobacco", "ochre",
  );
  return {
    version: 1,
    dominantColor,
    colorValue: dark ? "dark" : light ? "light" : "mid",
    undertone: warm ? "warm" : cool ? "cool" : "neutral",
    primaryMaterial,
    ...(has("walnut", "oak", "mahogany", "wood", "driftwood")
      ? { woodTone: ["walnut", "mahogany", "driftwood", "pale oak", "oak"]
          .find((tone) => has(tone)) ?? "natural wood" }
      : {}),
    ...(has("brass", "bronze", "steel", "iron", "chrome", "metal")
      ? { metalFinish: ["blackened steel", "brass", "bronze", "chrome", "iron"]
          .find((finish) => has(finish)) ?? "metal" }
      : {}),
    formality: has("formal", "ornate", "carved")
      ? "formal"
      : has("casual", "relaxed", "slipcover")
        ? "casual"
        : "tailored",
    visualWeight: has("substantial", "heavy", "chunky", "oversized")
      ? "substantial"
      : has("lightweight", "slender", "open", "airy", "pale")
        ? "light"
        : "medium",
    finish: has("gloss", "lacquer", "polished") ? "glossy" : has("satin") ? "satin" : "matte",
  };
}

/** Hard eligibility for new Earthy Modern casts, not merely a ranking bonus. */
export function isEarthyModernEligible(
  item: CatalogPromptItem,
  policy: CatalogCastingPolicy = {},
): boolean {
  const attributes = item.visualAttributes ?? inferProductVisualAttributes(item);
  const text = candidateText(item);
  // Explicit brief avoids and high-gloss/cool office products cannot be made
  // coherent by ranking. Missing metadata receives deterministic text inference.
  if (/white lacquer|green wall panel|designer.office|generic office/.test(text)) return false;
  if (policy.freshCatalogFurnishing) return true;
  if (attributes.finish === "glossy") return false;
  if (attributes.undertone === "cool" && !/(walnut|oak|linen|wool|stone|ceramic)/.test(text)) return false;
  return ["warm", "neutral"].includes(attributes.undertone) &&
    ["matte", "satin"].includes(attributes.finish) &&
    !(/cream/.test(text) && /(sofa|chair|seating)/.test(text) && !/(contrast|accent|dark)/.test(text));
}

function normalized(value: string | undefined): string {
  return (value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function related(a: string | undefined, b: string | undefined): boolean {
  const left = normalized(a);
  const right = normalized(b);
  return Boolean(left && right && (left.includes(right) || right.includes(left)));
}

function paletteScore(attributes: ProductVisualAttributes, program: RoomProgram): number {
  const anchors = program.paletteAnchors;
  let score = 0;
  if (related(attributes.woodTone, anchors.dominantWood)) score += 28;
  if (related(attributes.metalFinish, anchors.metalFinish)) score += 24;
  if (related(attributes.dominantColor, anchors.accentColor)) score += 22;
  if (related(attributes.dominantColor, anchors.groundingValue)) score += 18;
  if (normalized(anchors.floorTone).includes(attributes.undertone)) score += 10;
  if (program.materialStory.some((material) => related(attributes.primaryMaterial, material))) score += 18;
  return score;
}

function setCoherenceScore(
  attributes: ProductVisualAttributes,
  cast: CatalogPromptItem[],
): number {
  return cast.reduce((score, item) => {
    const other = item.visualAttributes ?? inferProductVisualAttributes(item);
    if (attributes.undertone === other.undertone) score += 14;
    if (attributes.formality === other.formality) score += 12;
    if (related(attributes.woodTone, other.woodTone)) score += 18;
    if (related(attributes.metalFinish, other.metalFinish)) score += 16;
    if (attributes.colorValue !== other.colorValue) score += 4;
    return score;
  }, 0);
}

function dimensionalScore(
  item: CatalogPromptItem,
  requirement: CatalogRequirementSpec,
  policy: CatalogCastingPolicy = {},
): number {
  // Role envelopes in fresh catalog jobs are estimates, not verified room bounds.
  if (policy.freshCatalogFurnishing) return 0;
  const target = requirement.targetFootprintIn;
  if (!target) return 0;
  if (!hasVerifiedFootprintDimensions(item)) return -8;
  const fitOrientation = targetFootprintFitOrientation(item, requirement);
  if (fitOrientation) return 42;
  const overflowScore = (width: number, depth: number) => {
    const widthOverflow = Math.max(0, width - target.maxWidth) / target.maxWidth;
    const depthOverflow = Math.max(0, depth - target.maxDepth) / target.maxDepth;
    return -Math.round(80 * (1 + widthOverflow + depthOverflow));
  };
  const straightScore = overflowScore(item.widthIn, item.depthIn);
  return requirementRoleFamily(requirement) === "rug" && productRoleFamily(item) === "rug"
    ? Math.max(straightScore, overflowScore(item.depthIn, item.widthIn))
    : straightScore;
}

export function catalogCandidateRejectionReasons(
  item: CatalogPromptItem,
  requirement: CatalogRequirementSpec,
  policy: CatalogCastingPolicy = {},
): string[] {
  const reasons: string[] = [];
  if (item.isPlaceholder) reasons.push("placeholder_not_shoppable");
  if (!requirementMatches(item, requirement, policy)) reasons.push("role_or_qualifier_mismatch");
  if (!isEarthyModernEligible(item, policy)) reasons.push("earthy_modern_style_ineligible");
  const target = requirement.targetFootprintIn;
  if (!policy.freshCatalogFurnishing && target && !hasVerifiedFootprintDimensions(item)) {
    reasons.push("missing_dimensions_for_target_footprint");
  }
  if (!policy.freshCatalogFurnishing && target && hasVerifiedFootprintDimensions(item) &&
    !targetFootprintFitOrientation(item, requirement)) {
    reasons.push(
      `exceeds_target_footprint:${item.widthIn}x${item.depthIn}in>${target.maxWidth}x${target.maxDepth}in`,
    );
  }
  return reasons;
}

export function scoreCatalogCandidate(
  item: CatalogPromptItem,
  requirement: CatalogRequirementSpec,
  cast: CatalogPromptItem[],
  program: RoomProgram,
  policy: CatalogCastingPolicy = {},
): number {
  return scoreCatalogCandidateBreakdown(item, requirement, cast, program, policy).totalScore;
}

export interface CatalogCandidateScoreBreakdown {
  totalScore: number;
  coherenceScore: number;
  paletteScore: number;
  dimensionalScore: number;
  styleScore: number;
  directionScore: number;
  readinessScore: number;
}

export function scoreCatalogCandidateBreakdown(
  item: CatalogPromptItem,
  requirement: CatalogRequirementSpec,
  cast: CatalogPromptItem[],
  program: RoomProgram,
  policy: CatalogCastingPolicy = {},
): CatalogCandidateScoreBreakdown {
  if (!requirementMatches(item, requirement, policy)) {
    return {
      totalScore: Number.NEGATIVE_INFINITY,
      coherenceScore: 0,
      paletteScore: 0,
      dimensionalScore: 0,
      styleScore: 0,
      directionScore: 0,
      readinessScore: 0,
    };
  }
  const attributes = item.visualAttributes ?? inferProductVisualAttributes(item);
  const palette = paletteScore(attributes, program);
  const coherence = setCoherenceScore(attributes, cast);
  const dimensions = dimensionalScore(item, requirement, policy);
  const readiness = catalogReadiness(item, requirement);
  // Legacy metadata stays available for display but never directs new casts.
  const style = 0;
  const direction = 0;
  return {
    totalScore: 1_000 + palette + coherence + dimensions + style + direction + readiness.score,
    coherenceScore: coherence,
    paletteScore: palette,
    dimensionalScore: dimensions,
    styleScore: style,
    directionScore: direction,
    readinessScore: readiness.score,
  };
}

export function rankCatalogCandidatesForRole(
  requirement: CatalogRequirementSpec,
  candidates: CatalogPromptItem[],
  cast: CatalogPromptItem[],
  program: RoomProgram,
  policy: CatalogCastingPolicy = {},
): CatalogPromptItem[] {
  return candidates
    .filter((item) => catalogCandidateRejectionReasons(item, requirement, policy).length === 0)
    .map((item) => ({
      item,
      score: scoreCatalogCandidate(item, requirement, cast, program, policy),
      readiness: catalogReadiness(item, requirement),
    }))
    .sort((a, b) =>
      b.readiness.majorDimensionTier - a.readiness.majorDimensionTier ||
      b.readiness.referenceQuality - a.readiness.referenceQuality ||
      b.readiness.dimensionCompleteness - a.readiness.dimensionCompleteness ||
      b.score - a.score ||
      (a.item.id ?? "").localeCompare(b.item.id ?? ""),
    )
    .map(({ item }) => item);
}

async function analyzeProductPhoto(item: CatalogPromptItem): Promise<ProductVisualAttributes> {
  const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  const imageUrl = item.imageUrls?.[0];
  if (!token || !baseUrl || !imageUrl) throw new Error("No managed product-vision input");
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-5.4-mini",
      messages: [{
        role: "user",
        content: [
          {
            type: "text",
            text: "Inspect only this catalog product. Describe visible color, value, undertone, primary material, optional wood/metal finish, formality, visual weight, and sheen. Return strict JSON.",
          },
          { type: "image_url", image_url: { url: imageUrl } },
        ],
      }],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "product_visual_attributes",
          strict: true,
          schema: VISUAL_ATTRIBUTES_SCHEMA,
        },
      },
      max_completion_tokens: 1000,
      temperature: 0,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`Product vision unavailable (${response.status})`);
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
  return validateProductVisualAttributes(JSON.parse(raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "")));
}

async function enrichOne(
  item: CatalogPromptItem,
  log?: PipelineLogger,
): Promise<CatalogPromptItem> {
  if (item.visualAttributes || !item.id) return item;
  try {
    const visualAttributes = await analyzeProductPhoto(item);
    await db.update(catalogItems)
      .set({ visualAttributes })
      .where(eq(catalogItems.id, item.id));
    return { ...item, visualAttributes };
  } catch (error) {
    log?.info(
      { productId: item.id, productName: item.name, err: String(error) },
      "Catalog visual enrichment failed; using deterministic text heuristics",
    );
    return { ...item, visualAttributes: inferProductVisualAttributes(item) };
  }
}

/** Serialize product vision calls to respect provider burst limits. */
export async function enrichCatalogCandidatesForProgram(
  program: RoomProgram | null | undefined,
  candidates: CatalogPromptItem[],
  log?: PipelineLogger,
): Promise<CatalogPromptItem[]> {
  if (!program) return candidates;
  const relevantIds = new Set(
    candidates.filter((item) =>
      program.roles.some((role) =>
        role.roleIntent !== "preserve_existing_function" && requirementMatches(item, role)),
    ).map((item) => item.id),
  );
  const enriched: CatalogPromptItem[] = [];
  for (const item of candidates) {
    enriched.push(relevantIds.has(item.id) ? await enrichOne(item, log) : item);
  }
  return enriched;
}

export async function backfillCatalogVisualAttributes(
  log?: PipelineLogger,
): Promise<{ attempted: number; enriched: number; failed: number }> {
  const rows = await db.select()
    .from(catalogItems)
    .where(isNull(catalogItems.visualAttributes))
    .orderBy(asc(catalogItems.id));
  let enriched = 0;
  let failed = 0;
  for (const row of rows) {
    let imageUrl: string | undefined;
    if (row.imageStorageKey) {
      try {
        imageUrl = await objectStorageService.getSignedDownloadUrl(row.imageStorageKey, 3600);
      } catch {
        // External primary image remains eligible below.
      }
    }
    imageUrl ??= row.externalImageUrl ?? undefined;
    const item: CatalogPromptItem = {
      id: row.id,
      name: row.name,
      category: row.category,
      notes: row.notes,
      imageUrls: imageUrl ? [imageUrl] : [],
    };
    try {
      const visualAttributes = await analyzeProductPhoto(item);
      await db.update(catalogItems)
        .set({ visualAttributes })
        .where(eq(catalogItems.id, row.id));
      enriched += 1;
    } catch (error) {
      failed += 1;
      log?.info(
        { productId: row.id, productName: row.name, err: String(error) },
        "Catalog backfill could not enrich product",
      );
    }
  }
  return { attempted: rows.length, enriched, failed };
}