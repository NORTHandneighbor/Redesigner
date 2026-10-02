import type { CatalogPromptItem, RoomDimensions } from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import type { RoomProgram, RoomProgramRole } from "./roomProgram.js";

export const FRESH_ROOM_PLANNING_POLICY = [
  "Plan a fresh furnishing scheme from the photographed room architecture, not its movable setup.",
  "Only structured geometry, safe fixed architectural evidence, and actual catalog identities may guide the plan.",
  "Photo-estimated geometry is uncertain; catalog dimensions are recorded values with unknown provenance, not fit verification.",
  "Catalog colors and materials must remain true to the catalog item. Never require recoloring or invent accessories.",
  "The eight-piece limit is a planning cap, not proof of spatial fit.",
].join(" ");

type FreshRoomAnalysis = RoomAnalysis & {
  freshRoomPlanning?: {
    geometryStatus: "photo-estimated-uncertain";
    source: "architecture-only-projection";
  };
};

const FIXED_OBJECT_TYPES = new Set([
  "window", "door", "fireplace", "radiator", "built-in", "built-in-cabinet",
  "column", "structural-column", "beam", "ceiling-beam", "ceiling-fan",
  "vent", "hvac-vent", "register", "archway", "staircase",
]);

const MOVABLE_OR_MEDIA_WORDS =
  /\b(sofa|sectional|loveseat|chair|armchair|recliner|ottoman|stool|bench|table|desk|cabinet|credenza|console|dresser|bookcase|shelf|television|tv|media|speaker|wall art|artwork|painting|picture|rug|carpet|pillow|cushion|lamp|lighting|curtain|drape|plant|decor|furniture|seating)\b/i;

const FLOOR_MATERIALS = [
  "engineered hardwood", "white oak", "red oak", "hardwood", "oak", "walnut",
  "maple", "pine", "wood", "travertine", "terrazzo", "marble", "limestone",
  "slate", "stone", "ceramic tile", "porcelain tile", "tile", "concrete",
  "bamboo", "laminate", "vinyl", "carpet",
] as const;

const SAFE_WALL_COLOR_WORDS = new Set([
  "white", "ivory", "cream", "beige", "tan", "taupe", "gray", "grey",
  "greige", "brown", "black", "blue", "green", "red", "pink", "yellow",
  "orange", "purple", "charcoal", "sage", "warm", "cool", "soft", "light",
  "dark", "pale", "off",
]);

function cleanLabel(value: unknown, maxLength = 100): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > maxLength || MOVABLE_OR_MEDIA_WORDS.test(normalized)) {
    return undefined;
  }
  return normalized;
}

function safeFixedPhrase(value: unknown, maxLength: number): string | undefined {
  const complete = cleanLabel(value, maxLength);
  if (complete) return complete;
  if (typeof value !== "string") return undefined;
  const architecturalPrefix = value.split(
    /\b(?:behind|beside|next to|near|with|holding|supporting|under|beneath)\b/i,
    1,
  )[0]?.trim();
  return cleanLabel(architecturalPrefix, maxLength);
}

function safeBuiltInPhrase(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > maxLength) return undefined;
  const unsafeMovable = /\b(sofa|sectional|loveseat|chair|armchair|recliner|ottoman|stool|bench|table|desk|credenza|console|dresser|television|tv|media|speaker|wall art|artwork|painting|picture|rug|carpet|pillow|cushion|lamp|lighting|curtain|drape|plant|decor|furniture|seating)\b/i;
  if (!unsafeMovable.test(normalized)) return normalized;
  const prefix = normalized.split(
    /\b(?:behind|beside|next to|near|with|holding|supporting|under|beneath)\b/i,
    1,
  )[0]?.trim();
  return prefix && prefix.length <= maxLength && !unsafeMovable.test(prefix) ? prefix : undefined;
}

function flooringMaterial(value: unknown): string {
  if (typeof value !== "string") return "existing";
  const normalized = value.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return FLOOR_MATERIALS.find((material) => normalized.includes(material)) ?? "existing";
}

function safeFixedFeatureList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const result: string[] = [];
  for (const value of values) {
    const feature = safeFixedPhrase(value, 160);
    if (feature && !result.includes(feature)) result.push(feature);
  }
  return result;
}

function safeBuiltInList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const result: string[] = [];
  for (const value of values) {
    const feature = safeBuiltInPhrase(value, 160);
    if (feature && !result.includes(feature)) result.push(feature);
  }
  return result;
}

function safeOpenings(analysis: RoomAnalysis) {
  const wallId = (value: unknown): string | undefined => {
    if (typeof value !== "string" || !/^[a-z0-9 _-]{1,40}$/i.test(value.trim()) ||
      MOVABLE_OR_MEDIA_WORDS.test(value)) return undefined;
    return value.trim();
  };
  const openingGeometry = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const raw = value as Record<string, unknown>;
    const wall = wallId(raw.wallId);
    if (!wall || typeof raw.normalizedX !== "number" || !Number.isFinite(raw.normalizedX) ||
      typeof raw.normalizedWidth !== "number" || !Number.isFinite(raw.normalizedWidth) ||
      raw.normalizedX < 0 || raw.normalizedX > 1 ||
      raw.normalizedWidth <= 0 || raw.normalizedWidth > 1) return undefined;
    return { wallId: wall, normalizedX: raw.normalizedX, normalizedWidth: raw.normalizedWidth };
  };
  const windows = Array.isArray(analysis.openings?.windows)
    ? analysis.openings.windows.flatMap((opening) => {
      const clean = openingGeometry(opening);
      return clean ? [clean] : [];
    })
    : [];
  const doors = Array.isArray(analysis.openings?.doors)
    ? analysis.openings.doors.flatMap((opening) => {
      const clean = openingGeometry(opening);
      return clean && typeof opening.swingsInto === "boolean"
        ? [{ ...clean, swingsInto: opening.swingsInto }]
        : [];
    })
    : [];
  return { windows, doors };
}

function architectureFocalWall(
  original: RoomAnalysis["focalWall"],
  openings: ReturnType<typeof safeOpenings>,
): RoomAnalysis["focalWall"] {
  const knownOpeningWalls = new Set([
    ...openings.windows.map((opening) => opening.wallId),
    ...openings.doors.map((opening) => opening.wallId),
  ]);
  const originalWallId = typeof original?.wallId === "string" &&
    /^[a-z0-9 _-]{1,40}$/i.test(original.wallId.trim())
    ? original.wallId.trim()
    : undefined;
  const wallId = originalWallId && !knownOpeningWalls.has(originalWallId)
    ? originalWallId
    : "unspecified-wall";
  return {
    wallId,
    rationale: wallId === "unspecified-wall"
      ? "Nonbinding architectural hypothesis only: no safe, opening-free focal-wall identifier is established; do not infer a focal object or wall."
      : "Nonbinding architectural hypothesis only: this safe source wall identifier is retained, but focal suitability is uncertain and was not inferred from movable objects.",
  };
}

function safeObservedObjects(analysis: RoomAnalysis): NonNullable<RoomAnalysis["observedObjects"]> {
  if (!Array.isArray(analysis.observedObjects)) return [];
  return analysis.observedObjects.flatMap((object): Array<NonNullable<RoomAnalysis["observedObjects"]>[number]> => {
    const type = typeof object?.canonicalType === "string"
      ? object.canonicalType.toLowerCase().replace(/[\s_]+/g, "-")
      : "";
    if (!FIXED_OBJECT_TYPES.has(type) || object.fixed !== true || object.visuallyObserved !== true) {
      return [];
    }
    const label = type.replace(/-/g, " ");
    return [{
      canonicalType: type,
      displayLabel: label,
      fixed: true,
      visuallyObserved: true,
      confidence: object.confidence === "high" || object.confidence === "medium"
        ? object.confidence
        : "low",
      ...(cleanLabel(object.approximateLocation, 80)
        ? { approximateLocation: cleanLabel(object.approximateLocation, 80) }
        : {}),
      functionCritical: false,
    }];
  });
}

/** Projects a mixed/stale analysis into safe, photo-only fixed-room evidence. */
export function architectureOnlyRoomAnalysis(analysis: RoomAnalysis): RoomAnalysis {
  const openings = safeOpenings(analysis);
  const floorMaterial = flooringMaterial(analysis.fixedElements?.flooring?.material);
  const floorTone = ["warm", "neutral", "cool"].includes(analysis.fixedElements?.flooring?.tone)
    ? analysis.fixedElements.flooring.tone
    : "neutral";
  const floorValue = ["light", "mid", "dark"].includes(analysis.fixedElements?.flooring?.value)
    ? analysis.fixedElements.flooring.value
    : "mid";
  const rawWallColor = typeof analysis.fixedElements?.wallFinish?.color === "string"
    ? analysis.fixedElements.wallFinish.color.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase()
    : "";
  const wallColorWords = rawWallColor.split(" ").filter(Boolean);
  const wallColor = rawWallColor.length <= 40 &&
    wallColorWords.length > 0 &&
    wallColorWords.every((word) => SAFE_WALL_COLOR_WORDS.has(word)) &&
    wallColorWords.some((word) => !["warm", "cool", "soft", "light", "dark", "pale", "off"].includes(word))
    ? rawWallColor
    : "unspecified";
  const wallValue = ["light", "mid", "dark"].includes(analysis.fixedElements?.wallFinish?.value)
    ? analysis.fixedElements.wallFinish.value
    : "mid";
  const wallUndertone = ["warm", "neutral", "cool"].includes(analysis.fixedElements?.wallFinish?.undertone)
    ? analysis.fixedElements.wallFinish.undertone
    : "neutral";
  const fixedElements = {
    flooring: {
      material: floorMaterial,
      tone: floorTone,
      value: floorValue,
      description: `${floorValue} ${floorTone} ${floorMaterial} flooring`,
    },
    wallFinish: { color: wallColor, value: wallValue, undertone: wallUndertone },
    trimAndMillwork: safeFixedPhrase(analysis.fixedElements?.trimAndMillwork, 160) ?? "unspecified fixed trim",
    builtIns: safeBuiltInList(analysis.fixedElements?.builtIns),
    permanentFeatures: safeFixedFeatureList(analysis.fixedElements?.permanentFeatures),
  };
  const canonicalShape = ["rectangular", "l-shaped", "irregular", "open-plan"].includes(analysis.shape)
    ? analysis.shape
    : "irregular";
  const canonicalProportions = ["narrow", "balanced", "wide"].includes(analysis.proportions)
    ? analysis.proportions
    : "balanced";
  const validNaturalStrength = ["dim", "moderate", "bright"].includes(analysis.naturalLight?.strength)
    ? analysis.naturalLight.strength
    : "moderate";
  const validNaturalQuality = ["warm", "neutral", "cool"].includes(analysis.naturalLight?.quality)
    ? analysis.naturalLight.quality
    : "neutral";
  const windowWalls = [...new Set(openings.windows.map((window) => window.wallId))];
  const result: FreshRoomAnalysis = {
    version: 1,
    observedRoomType: cleanLabel(analysis.observedRoomType, 60) ?? "room",
    shape: canonicalShape,
    proportions: canonicalProportions,
    estimatedFloorAreaSqFt: Number.isFinite(analysis.estimatedFloorAreaSqFt) &&
      analysis.estimatedFloorAreaSqFt > 0 ? analysis.estimatedFloorAreaSqFt : 0,
    estimatedCeilingHeightFt: Number.isFinite(analysis.estimatedCeilingHeightFt) &&
      analysis.estimatedCeilingHeightFt > 0 ? analysis.estimatedCeilingHeightFt : 0,
    confidence: analysis.confidence === "high" || analysis.confidence === "medium"
      ? analysis.confidence
      : "low",
    fixedElements,
    naturalLight: {
      direction: windowWalls.length ? `windows on ${windowWalls.join(", ")}` : "not established",
      strength: validNaturalStrength,
      quality: validNaturalQuality,
    },
    openings,
    focalWall: architectureFocalWall(analysis.focalWall, openings),
    circulationPaths: openings.doors.length
      ? openings.doors.map((door) =>
        `Keep a clear route to the documented ${door.wallId} door opening; verify its swing and clearances on site.`)
      : ["Keep circulation clear around the room perimeter; door locations and clearances are not established."],
    existingFurnishings: [],
    observedObjects: safeObservedObjects(analysis),
    functionCriticalItems: [],
    constraints: [
      ...fixedElements.permanentFeatures.map((feature) => `Preserve fixed architectural feature: ${feature}.`),
      ...fixedElements.builtIns.map((feature) => `Preserve fixed built-in: ${feature}.`),
    ],
    capacity: {
      recommendedPieceCount: { min: 1, max: 8 },
      rationale: "This is an empty-room planning cap only; usable capacity and clearances require field measurements.",
    },
    freshRoomPlanning: {
      geometryStatus: "photo-estimated-uncertain",
      source: "architecture-only-projection",
    },
  };
  return result;
}

type SupportedCatalogFamily =
  | "sofa" | "chair" | "console-table" | "coffee-table" | "side-table"
  | "table-light" | "floor-light" | "rug" | "wall-art" | "pillow" | "curtain";

function catalogFamily(item: CatalogPromptItem): SupportedCatalogFamily | undefined {
  const identity = `${item.category} ${item.productSubcategory ?? ""} ${item.name}`
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (/\b(lamp bases?|lamp shades?|bases?|shades?)\b/.test(identity)) return undefined;
  if (/\beasels?\b/.test(identity)) return undefined;
  if (/\b(sofas?|sectionals?|loveseats?)\b/.test(identity)) return "sofa";
  if (/\b(chairs?|armchairs?|recliners?)\b/.test(identity)) return "chair";
  if (/\b(console tables?|foyer tables?|consoles?|credenzas?)\b/.test(identity)) return "console-table";
  if (/\b(coffee tables?|cocktail tables?|center tables?)\b/.test(identity)) return "coffee-table";
  if (/\b(end tables?|side tables?|nightstands?)\b/.test(identity)) return "side-table";
  if (/\b(floor lamps?|floor lights?|standing lamps?)\b/.test(identity)) return "floor-light";
  if (/\b(table lamps?|desk lamps?)\b/.test(identity)) return "table-light";
  if (/\b(rugs?|carpets?|runners?)\b/.test(identity)) return "rug";
  if (/\b(wall art|artwork|prints?|paintings?|canvas|photographs?|drawings?)\b/.test(identity)) {
    return "wall-art";
  }
  if (/\b(throw pillows?|pillows?|cushions?)\b/.test(identity)) return "pillow";
  if (/\b(curtains?|drapes?|window treatments?)\b/.test(identity)) return "curtain";
  return undefined;
}

function hasCatalogIdentityAndReference(item: CatalogPromptItem): boolean {
  const hasId = typeof item.id === "string" && Boolean(item.id.trim());
  const hasImageUrl = item.imageUrls?.some((url) =>
    typeof url === "string" && Boolean(url.trim()));
  const hasPrimaryReference = typeof item.primaryReferenceImage?.url === "string" &&
    Boolean(item.primaryReferenceImage.url.trim());
  return hasId && Boolean(hasImageUrl || hasPrimaryReference);
}

function candidateMaterialDescription(item: CatalogPromptItem): string {
  const dimensions = [item.widthIn, item.depthIn, item.heightIn]
    .map((value) => typeof value === "number" && Number.isFinite(value) && value > 0
      ? `${value} in`
      : undefined)
    .filter((value): value is string => Boolean(value));
  return `Use the exact catalog item "${item.name}" as listed; preserve its photographed catalog materials, finish, color, and recorded proportions (${dimensions.length ? dimensions.join(" × ") : "not recorded"}; dimension provenance unknown). Do not recolor it.`;
}

function catalogOptionsBrief(items: CatalogPromptItem[]): string {
  const options = items.map((item) => {
    const dimensions = [item.widthIn, item.depthIn, item.heightIn]
      .map((value) => typeof value === "number" && Number.isFinite(value) && value > 0
        ? `${value} in`
        : undefined)
      .filter((value): value is string => Boolean(value));
    return `"${item.name}": ${dimensions.length ? dimensions.join(" × ") : "proportions not recorded"}; dimension provenance unknown`;
  });
  return `Choose one exact available catalog item only: ${options.join("; ")}. Preserve its photographed catalog materials, finish, and color; do not recolor it.`;
}

function programRole(
  id: string,
  label: string,
  priority: 1 | 2 | 3,
  item: CatalogPromptItem,
  family: SupportedCatalogFamily,
  rationale: string,
): RoomProgramRole {
  return {
    id,
    label,
    priority,
    rationale,
    matchTerms: [item.name, family],
    materialBrief: candidateMaterialDescription(item),
    placementIntent: "Arrange only after checking measured clearances; preserve all photographed architecture and opening access.",
    roleIntent: "catalog_opportunity",
  };
}

/** Creates a deterministic, catalog-backed plan without asserting physical fit. */
export function buildFreshCatalogRoomProgram(
  analysis: RoomAnalysis,
  verifiedCandidates: CatalogPromptItem[],
  roomType: string,
  styleId: string,
  moodId: string,
  _dimensions?: RoomDimensions,
): RoomProgram {
  const fresh = architectureOnlyRoomAnalysis(analysis);
  const candidates = verifiedCandidates.filter((item) =>
    item && !item.isPlaceholder && typeof item.name === "string" && item.name.trim() &&
    hasCatalogIdentityAndReference(item));
  const firstByFamily = new Map<SupportedCatalogFamily, CatalogPromptItem>();
  for (const item of candidates) {
    const family = catalogFamily(item);
    if (family && !firstByFamily.has(family)) firstByFamily.set(family, item);
  }
  const roles: RoomProgramRole[] = [];
  const sofa = firstByFamily.get("sofa");
  const chair = firstByFamily.get("chair");
  if (sofa) {
    const sofaOptions = candidates.filter((item) => catalogFamily(item) === "sofa");
    const role = programRole("primary-sofa", "Catalog sofa or sectional", 1, sofa, "sofa",
      "Choose one primary seating item from the actual available catalog sofas or sectionals.");
    role.matchTerms = ["sofa", ...sofaOptions.map((item) => item.name)];
    role.materialBrief = catalogOptionsBrief(sofaOptions);
    roles.push(role);
  }
  else if (chair) roles.push(programRole("primary-chair", "Catalog chair", 1, chair, "chair",
    "No catalog sofa or sectional is available; this chair is the available primary seating."));
  if (sofa && chair) roles.push(programRole("supporting-chair", "Optional supporting chair", 2,
    chair, "chair", "A real catalog chair is available as secondary seating."));

  const familyRoles: Array<[SupportedCatalogFamily, string, string]> = [
    ["console-table", "console", "Catalog console"],
    ["coffee-table", "coffee-table", "Catalog coffee table"],
    ["side-table", "end-table", "Catalog end table"],
    ["table-light", "table-lamp", "Complete catalog table lamp"],
    ["floor-light", "floor-lamp", "Complete catalog floor lamp"],
  ];
  for (const [family, id, label] of familyRoles) {
    const item = firstByFamily.get(family);
    if (item) {
      const options = candidates.filter((candidate) => catalogFamily(candidate) === family);
      const role = programRole(id, label, 2, item, family,
        "An available complete catalog item is an optional functional furnishing.");
      role.matchTerms = [family, ...options.map((candidate) => candidate.name)];
      role.materialBrief = catalogOptionsBrief(options);
      roles.push(role);
    }
  }
  const optionalFamilies: Array<[SupportedCatalogFamily, string, string]> = [
    ["rug", "rug", "Optional catalog rug"],
    ["wall-art", "wall-art", "Optional catalog wall art"],
    ["pillow", "pillow", "Optional catalog pillow"],
    ["curtain", "curtain", "Optional catalog curtain"],
  ];
  for (const [family, id, label] of optionalFamilies) {
    const item = firstByFamily.get(family);
    if (item) {
      const options = candidates.filter((candidate) => catalogFamily(candidate) === family);
      const role = programRole(id, label, 3, item, family,
        "Include only if desired; this optional accessory is present in the catalog.");
      role.matchTerms = [family, ...options.map((candidate) => candidate.name)];
      role.materialBrief = catalogOptionsBrief(options);
      roles.push(role);
    }
  }

  const floor = fresh.fixedElements.flooring;
  const wall = fresh.fixedElements.wallFinish;
  const materialStory = [
    `${floor.material} flooring, ${floor.tone} ${floor.value} value`,
    `${wall.color} wall finish, ${wall.undertone} undertone`,
    ...roles.slice(0, 3).map((role) => role.matchTerms[0]),
  ].slice(0, 5);
  while (materialStory.length < 3) materialStory.push("Existing photographed room finishes");
  return {
    version: 1,
    styleId,
    moodId,
    paletteAnchors: {
      floorTone: `${floor.tone} ${floor.value} ${floor.material} (observed)`,
      wallTreatment: `${wall.color} wall finish (observed)`,
      dominantWood: "Preserve catalog wood identity; no wood tone inferred",
      metalFinish: "Preserve catalog metal identity; no metal finish inferred",
      accentColor: "Use catalog colors as sold; no accent color required",
      groundingValue: `${floor.value} flooring value (observed)`,
    },
    materialStory,
    roles: roles.slice(0, 8),
    maxPieces: 8,
    compositionNotes: `Fresh ${roomType || fresh.observedRoomType} furnishing plan for ${styleId || "the selected style"} / ${moodId}. Preserve the source photo's camera, room proportions, openings, and fixed finishes. The eight-piece limit is a planning cap only, not a spatial fit proof. Catalog materials and colors remain unchanged.`,
    excluded: [],
  };
}

export interface FreshFitMeasurementRequest {
  field: string;
  reason: string;
}

export interface FreshFitAssessment {
  status: "uncertain" | "cannot_fit" | "needs_measurements";
  physicallyVerified: false;
  roomDimensionsRecorded: RoomDimensions;
  catalogDimensionsProvenance: "unknown";
  catalogDimensionsRecorded: Array<{
    sku: string;
    name: string;
    widthIn?: number;
    depthIn?: number;
    heightIn?: number;
  }>;
  measurementRequests: FreshFitMeasurementRequest[];
  note: string;
}

/** Advisory only: non-null catalog dimensions are recorded data, not verified fit evidence. */
export function buildFreshFitAssessment(
  candidates: CatalogPromptItem[],
  dimensions?: RoomDimensions,
): FreshFitAssessment {
  const referencedCandidates = candidates.filter(hasCatalogIdentityAndReference);
  const roomDimensionsRecorded = dimensions ? { ...dimensions } : {};
  const hasRoomEnvelope = typeof dimensions?.widthFt === "number" &&
    Number.isFinite(dimensions.widthFt) && dimensions.widthFt > 0 &&
    typeof dimensions?.lengthFt === "number" &&
    Number.isFinite(dimensions.lengthFt) && dimensions.lengthFt > 0;
  const measurementRequests: FreshFitMeasurementRequest[] = [];
  if (!hasRoomEnvelope) {
    const missingWidth = !(typeof dimensions?.widthFt === "number" &&
      Number.isFinite(dimensions.widthFt) && dimensions.widthFt > 0);
    const missingLength = !(typeof dimensions?.lengthFt === "number" &&
      Number.isFinite(dimensions.lengthFt) && dimensions.lengthFt > 0);
    measurementRequests.push({
      field: missingWidth && missingLength ? "roomClearWidthAndLength"
        : missingWidth ? "roomClearWidth" : "roomClearLength",
      reason: `Measure usable clear room ${missingWidth && missingLength ? "width and length"
        : missingWidth ? "width" : "length"}, excluding fixed features.`,
    });
  }
  measurementRequests.push({
    field: "openingOffsetsWidthsAndSwings",
    reason: "Measure each door/window/closet opening offset and clear width, and record door swing direction.",
  });
  for (const item of referencedCandidates) {
    const family = catalogFamily(item);
    if (family === "sofa") {
      measurementRequests.push({
        field: `sectional:${item.id ?? item.name}:configurationAndMeasuredSize`,
        reason: `Confirm "${item.name}" exact SKU, sectional/chaise configuration if applicable, and independently measured overall width and depth.`,
      });
    }
    if (family === "chair") {
      measurementRequests.push({
        field: `chair:${item.id ?? item.name}:reclineOrSwivelClearance`,
        reason: "Confirm whether the exact chair reclines or swivels and measure its full operating clearance.",
      });
    }
  }
  const catalogDimensionsRecorded = referencedCandidates.flatMap((item) => {
    const widthIn = typeof item.widthIn === "number" && Number.isFinite(item.widthIn) &&
      item.widthIn > 0 ? item.widthIn : undefined;
    const depthIn = typeof item.depthIn === "number" && Number.isFinite(item.depthIn) &&
      item.depthIn > 0 ? item.depthIn : undefined;
    const heightIn = typeof item.heightIn === "number" && Number.isFinite(item.heightIn) &&
      item.heightIn > 0 ? item.heightIn : undefined;
    if (widthIn === undefined && depthIn === undefined && heightIn === undefined) return [];
    return [{
      sku: item.id ?? item.name,
      name: item.name,
      ...(widthIn === undefined ? {} : { widthIn }),
      ...(depthIn === undefined ? {} : { depthIn }),
      ...(heightIn === undefined ? {} : { heightIn }),
    }];
  });
  return {
    status: hasRoomEnvelope ? "uncertain" : "needs_measurements",
    physicallyVerified: false,
    roomDimensionsRecorded,
    catalogDimensionsProvenance: "unknown",
    catalogDimensionsRecorded,
    measurementRequests,
    note: "This advisory does not establish fit. Supplied room values are recorded as provided; catalog dimensions have unknown provenance and are never treated as physically verified. No product substitution or guessed dimensions are made.",
  };
}