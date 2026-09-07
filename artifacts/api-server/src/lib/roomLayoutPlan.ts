import type { PipelineLogger } from "./interiorRestyle.js";
import type {
  CatalogPromptItem,
  FurnishingCandidateSnapshot,
} from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";

export const SCOUT_PLANNER_MODEL = "meta/llama-4-scout-instruct";
const PLANNER_URL =
  `https://api.replicate.com/v1/models/${SCOUT_PLANNER_MODEL}/predictions`;
const PLANNER_ATTEMPTS = 2;
const MIN_MAIN_WALKWAY_IN = 30;

export type PlacementSurface = "floor" | "wall" | "ceiling";
export type PlacementOrientation =
  | "front-facing"
  | "left-facing"
  | "right-facing"
  | "diagonal";

export interface LayoutProduct {
  id?: string;
  name: string;
  category: string;
  widthIn?: number | null;
  depthIn?: number | null;
  heightIn?: number | null;
  requiredCategory?: string;
  imageUrls?: string[];
  isPlaceholder?: boolean;
  notes?: string | null;
}

export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  depth: number;
}

export interface DetectedWall extends NormalizedRect {
  id: string;
  label: string;
  plane: "left" | "right" | "back" | "front" | "ceiling" | "floor" | "unknown";
}

export interface SpatialZone extends NormalizedRect {
  id: string;
  label: string;
  reason: string;
}

export interface UsableWallSegment extends NormalizedRect {
  id: string;
  wallId: string;
  label: string;
}

export interface RoomLayoutFeature extends NormalizedRect {
  id: string;
  type:
    | "wall"
    | "corner"
    | "door"
    | "window"
    | "closet"
    | "built-in"
    | "vent"
    | "focal-wall"
    | "other";
  label: string;
  wallId: string | null;
}

export interface ProductPlacement extends NormalizedRect {
  productId: string;
  productName: string;
  /** Immutable furnishing role this exact product satisfies. */
  requiredCategory: string;
  /** Zero-based catalog image index used as the identity reference, or null when unavailable. */
  referenceImageIndex: number | null;
  /** Real catalog placements must preserve the referenced SKU's visual identity. */
  preserveExactProductIdentity: true;
  intendedZone: string;
  zoneId: string;
  surface: PlacementSurface;
  wallId: string | null;
  orientation: PlacementOrientation;
  widthIn: number;
  depthIn: number;
  heightIn: number;
  frontClearanceIn: number;
  sideClearanceIn: number;
  mainWalkwayIn: number;
  reason: string;
  clearanceChecks: {
    front: { requiredIn: number; plannedIn: number; passes: true };
    side: { requiredIn: number; plannedIn: number; passes: true };
    mainWalkway: { requiredIn: number; plannedIn: number; passes: true };
    boundarySafe: true;
    overlapFree: true;
    obstructionFree: true;
  };
}

export interface RoomLayoutPlan {
  version: 2;
  /** Deterministic fit status; vision geometry is never a verified fit claim. */
  label: "VERIFIED LAYOUT" | "ESTIMATED LAYOUT";
  verifiedFit: boolean;
  roomSummary: {
    floorAreaSqFt: number | null;
    boundaryDescription: string;
    approximateWidthFt: number | null;
    approximateDepthFt: number | null;
    dimensionSource: "provided" | "vision-estimate";
    dimensionsConfidence: number;
    walls: DetectedWall[];
    doors: RoomLayoutFeature[];
    windows: RoomLayoutFeature[];
    closetsBuiltIns: RoomLayoutFeature[];
    usableWallSegments: UsableWallSegment[];
    circulationZones: SpatialZone[];
    noPlacementZones: SpatialZone[];
    focalWall: { wallId: string; reason: string };
    recommendedFurnitureZones: SpatialZone[];
    features: RoomLayoutFeature[];
  };
  placements: ProductPlacement[];
  omittedProducts: Array<{
    productId: string | null;
    productName: string;
    reason: string;
  }>;
  validationNotes: string[];
}

/**
 * Persisted when optional, image-estimated planning cannot obtain a safe plan.
 * This is deliberately not a RoomLayoutPlan and must never reach rendering.
 */
export interface EstimatedLayoutPlanningFailure {
  version: 1;
  kind: "planning-failed";
  mode: "estimated";
  dimensionSource: "vision-estimate";
  label: "ESTIMATED LAYOUT";
  verifiedFit: false;
  planningFailed: true;
  diagnostic: {
    code: "provider-or-validation-failure";
    message: string;
  };
}

export type PersistedLayoutOutcome =
  | RoomLayoutPlan
  | EstimatedLayoutPlanningFailure;

export type PlannerProvider = "scout" | "managed" | "none";

export interface PlannerProvenance {
  plannerProvider: PlannerProvider;
  plannerFallbackUsed: boolean;
}

export function isRoomLayoutPlan(
  outcome: PersistedLayoutOutcome | undefined,
): outcome is RoomLayoutPlan {
  return Boolean(
    outcome &&
      outcome.version === 2 &&
      "roomSummary" in outcome &&
      Array.isArray(outcome.placements),
  );
}

export type RoomLayoutPlanningCause =
  | "room-size"
  | "too-many-items"
  | "minimum-clearance"
  | "wall-segment"
  | "unknown";

export interface RoomLayoutProblemProduct {
  id: string;
  name: string;
  reason: string;
  minimumFootprint?: { widthIn: number; depthIn: number };
}

export interface RoomLayoutPlanningFailure {
  cause: RoomLayoutPlanningCause;
  problemProducts: RoomLayoutProblemProduct[];
}

export interface CatalogRecoveryAttempt {
  attemptNumber: number;
  productIds: string[];
  products: Array<{ id: string; name: string; requiredCategory?: string }>;
  replacements: Array<{
    requiredCategory: string;
    replacedProductId: string;
    replacementProductId: string;
  }>;
  rejectionReason?: string;
}

const RECT_PROPERTIES = {
  x: { type: "number", minimum: 0, maximum: 1 },
  y: { type: "number", minimum: 0, maximum: 1 },
  width: { type: "number", exclusiveMinimum: 0, maximum: 1 },
  depth: { type: "number", exclusiveMinimum: 0, maximum: 1 },
} as const;

const ZONE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["id", "label", "reason", "x", "y", "width", "depth"],
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    reason: { type: "string" },
    ...RECT_PROPERTIES,
  },
} as const;

const FEATURE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["id", "type", "label", "wallId", "x", "y", "width", "depth"],
  properties: {
    id: { type: "string" },
    type: {
      type: "string",
      enum: [
        "wall",
        "corner",
        "door",
        "window",
        "closet",
        "built-in",
        "vent",
        "focal-wall",
        "other",
      ],
    },
    label: { type: "string" },
    wallId: { type: ["string", "null"] },
    ...RECT_PROPERTIES,
  },
} as const;

export const ROOM_LAYOUT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["roomSummary", "placements"],
  properties: {
    roomSummary: {
      type: "object",
      additionalProperties: false,
      required: [
        "floorAreaSqFt",
        "boundaryDescription",
        "approximateWidthFt",
        "approximateDepthFt",
        "dimensionSource",
        "dimensionsConfidence",
        "walls",
        "doors",
        "windows",
        "closetsBuiltIns",
        "usableWallSegments",
        "circulationZones",
        "noPlacementZones",
        "focalWall",
        "recommendedFurnitureZones",
        "features",
      ],
      properties: {
        floorAreaSqFt: { type: ["number", "null"] },
        boundaryDescription: { type: "string" },
        approximateWidthFt: { type: ["number", "null"] },
        approximateDepthFt: { type: ["number", "null"] },
        dimensionSource: {
          type: "string",
          enum: ["provided", "vision-estimate"],
        },
        dimensionsConfidence: { type: "number", minimum: 0, maximum: 1 },
        walls: {
          type: "array",
          minItems: 2,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "label", "plane", "x", "y", "width", "depth"],
            properties: {
              id: { type: "string" },
              label: { type: "string" },
              plane: {
                type: "string",
                enum: [
                  "left",
                  "right",
                  "back",
                  "front",
                  "ceiling",
                  "floor",
                  "unknown",
                ],
              },
              ...RECT_PROPERTIES,
            },
          },
        },
        doors: { type: "array", items: FEATURE_SCHEMA },
        windows: { type: "array", items: FEATURE_SCHEMA },
        closetsBuiltIns: { type: "array", items: FEATURE_SCHEMA },
        usableWallSegments: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "wallId", "label", "x", "y", "width", "depth"],
            properties: {
              id: { type: "string" },
              wallId: { type: "string" },
              label: { type: "string" },
              ...RECT_PROPERTIES,
            },
          },
        },
        circulationZones: { type: "array", minItems: 1, items: ZONE_SCHEMA },
        noPlacementZones: { type: "array", items: ZONE_SCHEMA },
        focalWall: {
          type: "object",
          additionalProperties: false,
          required: ["wallId", "reason"],
          properties: {
            wallId: { type: "string" },
            reason: { type: "string" },
          },
        },
        recommendedFurnitureZones: {
          type: "array",
          minItems: 1,
          items: ZONE_SCHEMA,
        },
        features: { type: "array", items: FEATURE_SCHEMA },
      },
    },
    placements: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "productId",
          "zoneId",
          "intendedZone",
          "surface",
          "wallId",
          "x",
          "y",
          "width",
          "depth",
          "orientation",
          "frontClearanceIn",
          "sideClearanceIn",
          "mainWalkwayIn",
          "reason",
        ],
        properties: {
          productId: { type: "string" },
          zoneId: { type: "string" },
          intendedZone: { type: "string" },
          surface: { type: "string", enum: ["floor", "wall", "ceiling"] },
          wallId: { type: ["string", "null"] },
          ...RECT_PROPERTIES,
          orientation: {
            type: "string",
            enum: ["front-facing", "left-facing", "right-facing", "diagonal"],
          },
          frontClearanceIn: { type: "number", minimum: 0 },
          sideClearanceIn: { type: "number", minimum: 0 },
          mainWalkwayIn: { type: "number", minimum: 0 },
          reason: { type: "string" },
        },
      },
    },
  },
} as const;

export class RoomLayoutPlanningError extends Error {
  readonly userMessage: string;
  readonly planningError: RoomLayoutPlanningFailure;

  constructor(
    detail: string,
    userMessage?: string,
    planningError?: RoomLayoutPlanningFailure,
  ) {
    super(detail);
    this.name = "RoomLayoutPlanningError";
    const lower = detail.toLowerCase();
    this.userMessage =
      userMessage ??
      (lower.includes("usable wall segment")
        ? "We couldn't find a valid wall segment for the automatically selected catalog furniture. Please try a clearer room photo or provide room measurements."
        : lower.includes("clearance") ||
            lower.includes("activity-table") ||
            lower.includes("table")
          ? "The automatically selected catalog furniture does not have enough safe operating clearance in this room. Please provide measurements."
          : lower.includes("no selected catalog product") ||
              lower.includes("overlap")
            ? "The automatically selected catalog furniture cannot fit safely in this room. Please provide measurements."
            : "The room layout could not be planned safely. Please verify the room dimensions or try a clearer room photo.");
    this.planningError = planningError ?? {
      cause: planningFailureCause(detail),
      problemProducts: [],
    };
  }
}

export class CatalogExhaustedError extends RoomLayoutPlanningError {
  readonly attempts: CatalogRecoveryAttempt[];
  constructor(
    attempts: CatalogRecoveryAttempt[],
    planningError?: RoomLayoutPlanningFailure,
  ) {
    super(
      "No compatible furniture combination could be validated against the provided room measurements.",
      "No compatible furniture combination could be validated against the provided room measurements.",
      planningError,
    );
    this.name = "CatalogExhaustedError";
    this.attempts = attempts;
  }
}

function planningFailureCause(detail: string): RoomLayoutPlanningCause {
  const lower = detail.toLowerCase();
  if (/usable wall segment|wall-attached|detected wall/.test(lower))
    return "wall-segment";
  if (
    /room boundary|inconsistent with.*true dimensions|room (?:is )?too (?:small|narrow)|does not fit/.test(
      lower,
    )
  )
    return "room-size";
  if (/clearance|circulation|opening|obstruct/.test(lower))
    return "minimum-clearance";
  if (/no selected catalog product|overlap|too many|product count/.test(lower))
    return "too-many-items";
  return "unknown";
}

function planningFailureFromOmissions(
  omissions: Array<{
    productId: string | null;
    productName: string;
    reason: string;
  }>,
  products: LayoutProduct[],
): RoomLayoutPlanningFailure {
  const productById = new Map(
    products
      .filter((product) => product.id)
      .map((product) => [product.id!, product]),
  );
  const cause = planningFailureCause(
    omissions.map((item) => item.reason).join(" "),
  );
  return {
    cause,
    problemProducts: omissions
      .filter((item): item is typeof item & { productId: string } =>
        Boolean(item.productId),
      )
      .map((item) => {
        const product = productById.get(item.productId);
        const front = product ? requiredFrontClearance(product) : 0;
        const side = product && requiresWallAnchor(product) ? 6 : 0;
        return {
          id: item.productId,
          name: item.productName,
          reason: item.reason,
          ...(product && finite(product.widthIn) && finite(product.depthIn)
            ? {
                // A footprint reserves both side clearance, operating space in
                // front, and the mandatory main walking path.
                minimumFootprint: {
                  widthIn: product.widthIn + side * 2,
                  depthIn: product.depthIn + front + MIN_MAIN_WALKWAY_IN,
                },
              }
            : {}),
        };
      }),
  };
}

type PlannerDimensions = {
  widthFt?: number;
  lengthFt?: number;
  ceilingHeightFt?: number;
  doorWidthIn?: number;
  windowWidthIn?: number;
  closetOpeningWidthIn?: number;
};

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function cleanStrings(value: unknown, max = 12): string[] {
  return Array.isArray(value)
    ? value
        .filter(
          (entry): entry is string =>
            typeof entry === "string" && entry.trim().length > 0,
        )
        .slice(0, max)
        .map((entry) => entry.trim().slice(0, 180))
    : [];
}

function rect(value: unknown): NormalizedRect | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (![item.x, item.y, item.width, item.depth].every(finite)) return null;
  const result = {
    x: item.x as number,
    y: item.y as number,
    width: item.width as number,
    depth: item.depth as number,
  };
  if (
    result.x < 0 ||
    result.y < 0 ||
    result.width <= 0 ||
    result.depth <= 0 ||
    result.x + result.width > 1 ||
    result.y + result.depth > 1
  )
    return null;
  return result;
}

function overlaps(a: NormalizedRect, b: NormalizedRect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.depth &&
    a.y + a.depth > b.y
  );
}

function overlapFraction(a: NormalizedRect, b: NormalizedRect): number {
  const width = Math.max(
    0,
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  );
  const depth = Math.max(
    0,
    Math.min(a.y + a.depth, b.y + b.depth) - Math.max(a.y, b.y),
  );
  return (width * depth) / (a.width * a.depth);
}

function touchesWithTolerance(
  a: NormalizedRect,
  b: NormalizedRect,
  tolerance = 0.03,
): boolean {
  return (
    a.x <= b.x + b.width + tolerance &&
    a.x + a.width + tolerance >= b.x &&
    a.y <= b.y + b.depth + tolerance &&
    a.y + a.depth + tolerance >= b.y
  );
}

function requiresWall(product: LayoutProduct): boolean {
  return /\b(sconce|mirror|art|print|painting|hoop|wall-mounted|wall hanging)\b/i.test(
    `${product.category} ${product.name} ${product.notes ?? ""}`,
  );
}

function requiresWallAnchor(product: LayoutProduct): boolean {
  return /\b(storage|cubby|bookcase|cabinet|shelf|shelving)\b/i.test(
    `${product.requiredCategory ?? ""} ${product.category} ${product.name}`,
  );
}

function requiresCeiling(product: LayoutProduct): boolean {
  return /\b(ceiling|pendant|chandelier)\b/i.test(
    `${product.category} ${product.name}`,
  );
}

function requiredFrontClearance(product: LayoutProduct): number {
  const text =
    `${product.requiredCategory ?? ""} ${product.category} ${product.name}`.toLowerCase();
  if (/(activity-table|desk|dining|table)/.test(text)) return 30;
  if (/(storage|dresser|cabinet|closet)/.test(text)) return 24;
  return 12;
}

/**
 * Treat the vision model as a proposal, never as fit authority. This strict
 * normalizer drops unsafe products and only returns collision-free placements.
 */
export function validateRoomLayoutPlan(
  raw: unknown,
  products: LayoutProduct[],
  roomDimensions?: PlannerDimensions,
): RoomLayoutPlan {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new RoomLayoutPlanningError("Planner response is not an object");
  }
  const input = raw as Record<string, unknown>;
  if (
    !input.roomSummary ||
    typeof input.roomSummary !== "object" ||
    Array.isArray(input.roomSummary)
  ) {
    throw new RoomLayoutPlanningError("Planner response has no room summary");
  }
  const summary = input.roomSummary as Record<string, unknown>;
  const requiredArrays = [
    "walls",
    "doors",
    "windows",
    "closetsBuiltIns",
    "usableWallSegments",
    "circulationZones",
    "noPlacementZones",
    "recommendedFurnitureZones",
    "features",
  ];
  if (requiredArrays.some((key) => !Array.isArray(summary[key]))) {
    throw new RoomLayoutPlanningError(
      "Planner response is missing required structured spatial arrays",
    );
  }

  const parseFeatures = (
    value: unknown,
    allowedTypes?: RoomLayoutFeature["type"][],
  ): RoomLayoutFeature[] =>
    (value as unknown[]).flatMap((candidate, index) => {
      const box = rect(candidate);
      if (!box || !candidate || typeof candidate !== "object") return [];
      const item = candidate as Record<string, unknown>;
      const allTypes = new Set([
        "wall",
        "corner",
        "door",
        "window",
        "closet",
        "built-in",
        "vent",
        "focal-wall",
        "other",
      ]);
      if (typeof item.type !== "string" || !allTypes.has(item.type)) return [];
      const type = item.type as RoomLayoutFeature["type"];
      if (allowedTypes && !allowedTypes.includes(type)) return [];
      if (typeof item.id !== "string" || typeof item.label !== "string")
        return [];
      return [
        {
          ...box,
          id: item.id.trim().slice(0, 80) || `feature-${index + 1}`,
          type,
          label: item.label.trim().slice(0, 140),
          wallId:
            typeof item.wallId === "string" ? item.wallId.slice(0, 80) : null,
        },
      ];
    });
  const parseZones = (value: unknown): SpatialZone[] =>
    (value as unknown[]).flatMap((candidate, index) => {
      const box = rect(candidate);
      if (!box || !candidate || typeof candidate !== "object") return [];
      const item = candidate as Record<string, unknown>;
      if (
        typeof item.id !== "string" ||
        typeof item.label !== "string" ||
        typeof item.reason !== "string"
      )
        return [];
      return [
        {
          ...box,
          id: item.id.trim().slice(0, 80) || `zone-${index + 1}`,
          label: item.label.trim().slice(0, 160),
          reason: item.reason.trim().slice(0, 300),
        },
      ];
    });
  const planes = new Set([
    "left",
    "right",
    "back",
    "front",
    "ceiling",
    "floor",
    "unknown",
  ]);
  const walls: DetectedWall[] = (summary.walls as unknown[]).flatMap(
    (candidate, index) => {
      const box = rect(candidate);
      if (!box || !candidate || typeof candidate !== "object") return [];
      const item = candidate as Record<string, unknown>;
      if (
        typeof item.id !== "string" ||
        typeof item.label !== "string" ||
        !planes.has(String(item.plane))
      )
        return [];
      return [
        {
          ...box,
          id: item.id.trim().slice(0, 80) || `wall-${index + 1}`,
          label: item.label.trim().slice(0, 160),
          plane: item.plane as DetectedWall["plane"],
        },
      ];
    },
  );
  if (walls.length < 2)
    throw new RoomLayoutPlanningError(
      "Planner must return at least two labeled detected walls",
    );
  const wallIds = new Set(walls.map((wall) => wall.id));
  const doors = parseFeatures(summary.doors, ["door"]);
  const windows = parseFeatures(summary.windows, ["window"]);
  const closetsBuiltIns = parseFeatures(summary.closetsBuiltIns, [
    "closet",
    "built-in",
  ]);
  const features = parseFeatures(summary.features);
  const usableWallSegments: UsableWallSegment[] = (
    summary.usableWallSegments as unknown[]
  ).flatMap((candidate, index) => {
    const box = rect(candidate);
    if (!box || !candidate || typeof candidate !== "object") return [];
    const item = candidate as Record<string, unknown>;
    if (
      typeof item.id !== "string" ||
      typeof item.label !== "string" ||
      typeof item.wallId !== "string" ||
      !wallIds.has(item.wallId)
    )
      return [];
    return [
      {
        ...box,
        id: item.id.trim().slice(0, 80) || `wall-segment-${index + 1}`,
        wallId: item.wallId,
        label: item.label.trim().slice(0, 160),
      },
    ];
  });
  const circulationZones = parseZones(summary.circulationZones);
  const noPlacementZones = parseZones(summary.noPlacementZones);
  const recommendedFurnitureZones = parseZones(
    summary.recommendedFurnitureZones,
  );
  if (circulationZones.length === 0 || recommendedFurnitureZones.length === 0) {
    throw new RoomLayoutPlanningError(
      "Planner must return circulation and recommended furniture zones",
    );
  }
  if (
    !summary.focalWall ||
    typeof summary.focalWall !== "object" ||
    Array.isArray(summary.focalWall)
  ) {
    throw new RoomLayoutPlanningError(
      "Planner must return one structured focal wall",
    );
  }
  const focalRaw = summary.focalWall as Record<string, unknown>;
  if (
    typeof focalRaw.wallId !== "string" ||
    !wallIds.has(focalRaw.wallId) ||
    typeof focalRaw.reason !== "string"
  ) {
    throw new RoomLayoutPlanningError(
      "Planner focal wall must reference a detected wall",
    );
  }
  const focalWall = {
    wallId: focalRaw.wallId,
    reason: focalRaw.reason.slice(0, 300),
  };
  const approximateWidthFt =
    finite(summary.approximateWidthFt) && summary.approximateWidthFt > 0
      ? summary.approximateWidthFt
      : null;
  const approximateDepthFt =
    finite(summary.approximateDepthFt) && summary.approximateDepthFt > 0
      ? summary.approximateDepthFt
      : null;
  if (
    !finite(summary.dimensionsConfidence) ||
    summary.dimensionsConfidence < 0 ||
    summary.dimensionsConfidence > 1
  ) {
    throw new RoomLayoutPlanningError(
      "Planner must return dimensionsConfidence from 0 to 1",
    );
  }
  const blockerFeatures = [
    ...doors,
    ...windows,
    ...closetsBuiltIns,
    ...features.filter((item) =>
      ["door", "window", "closet", "built-in", "vent"].includes(item.type),
    ),
  ];
  const zoneMap = new Map(
    recommendedFurnitureZones.map((zone) => [zone.id, zone]),
  );

  const productMap = new Map(
    products.filter((item) => item.id).map((item) => [item.id!, item]),
  );
  const rawPlacements = Array.isArray(input.placements) ? input.placements : [];
  const accepted: ProductPlacement[] = [];
  const omitted = new Map<
    string,
    { productId: string | null; productName: string; reason: string }
  >();
  const seen = new Set<string>();
  const notes: string[] = [];
  const omit = (product: LayoutProduct, reason: string) => {
    if (!omitted.has(product.id ?? product.name)) {
      omitted.set(product.id ?? product.name, {
        productId: product.id ?? null,
        productName: product.name,
        reason,
      });
    }
  };

  for (const product of products) {
    if (product.isPlaceholder || !product.id) {
      omit(
        product,
        "No exact catalog product identity is available for precision placement.",
      );
    } else if (
      ![product.widthIn, product.depthIn, product.heightIn].every(
        (value) => finite(value) && value > 0,
      )
    ) {
      omit(
        product,
        "A specific product size or variant is required before precision placement.",
      );
    }
  }

  for (const candidate of rawPlacements) {
    if (!candidate || typeof candidate !== "object") continue;
    const item = candidate as Record<string, unknown>;
    const productId = typeof item.productId === "string" ? item.productId : "";
    const product = productMap.get(productId);
    if (!product || seen.has(productId)) continue;
    seen.add(productId);
    if (omitted.has(productId)) continue;
    const box = rect(candidate);
    if (!box) {
      omit(product, "The proposed footprint extends beyond the room boundary.");
      continue;
    }
    const surfaces = new Set(["floor", "wall", "ceiling"]);
    const orientations = new Set([
      "front-facing",
      "left-facing",
      "right-facing",
      "diagonal",
    ]);
    if (
      !surfaces.has(String(item.surface)) ||
      !orientations.has(String(item.orientation))
    ) {
      omit(product, "The proposed attachment type or orientation is invalid.");
      continue;
    }
    const surface = item.surface as PlacementSurface;
    const wallId =
      typeof item.wallId === "string" ? item.wallId.slice(0, 80) : null;
    if (requiresCeiling(product) && surface !== "ceiling") {
      omit(product, "The fixture was not attached to the ceiling plane.");
      continue;
    }
    if (requiresWall(product) && surface !== "wall") {
      omit(
        product,
        "The wall-mounted product was not attached to a detected wall plane.",
      );
      continue;
    }
    if (surface === "wall" && (!wallId || !wallIds.has(wallId))) {
      omit(
        product,
        "The wall-mounted product does not reference a detected wall.",
      );
      continue;
    }
    if (
      surface === "floor" &&
      requiresWallAnchor(product) &&
      (!wallId || !wallIds.has(wallId))
    ) {
      omit(
        product,
        "The storage footprint was not anchored to a detected wall.",
      );
      continue;
    }
    if (
      (surface === "wall" || requiresWallAnchor(product)) &&
      !usableWallSegments.some(
        (segment) =>
          segment.wallId === wallId && touchesWithTolerance(box, segment),
      )
    ) {
      omit(
        product,
        "The wall-attached product does not align with a usable wall segment.",
      );
      continue;
    }
    const frontClearanceIn = finite(item.frontClearanceIn)
      ? item.frontClearanceIn
      : -1;
    const sideClearanceIn = finite(item.sideClearanceIn)
      ? item.sideClearanceIn
      : -1;
    const mainWalkwayIn = finite(item.mainWalkwayIn) ? item.mainWalkwayIn : -1;
    const frontRequirement = requiredFrontClearance(product);
    const sideRequirement = requiresWallAnchor(product) ? 6 : 0;
    if (
      mainWalkwayIn < MIN_MAIN_WALKWAY_IN ||
      frontClearanceIn < frontRequirement ||
      sideClearanceIn < sideRequirement
    ) {
      omit(
        product,
        "The proposed location does not preserve required operating or walking clearance.",
      );
      continue;
    }
    if (
      surface === "floor" &&
      circulationZones.some((path) => overlapFraction(box, path) > 0.25)
    ) {
      omit(
        product,
        "The proposed footprint obstructs a primary circulation zone.",
      );
      continue;
    }
    if (
      blockerFeatures.some((feature) => overlaps(box, feature)) ||
      noPlacementZones.some((zone) => overlaps(box, zone))
    ) {
      omit(
        product,
        "The proposed location blocks an opening, built-in, vent, or no-placement zone.",
      );
      continue;
    }
    if (
      surface === "floor" &&
      accepted.some(
        (other) => other.surface === "floor" && overlaps(box, other),
      )
    ) {
      omit(product, "The proposed footprint overlaps another product.");
      continue;
    }
    const zoneId = typeof item.zoneId === "string" ? item.zoneId : "";
    const plannedZone = zoneMap.get(zoneId);
    if (!plannedZone || overlapFraction(box, plannedZone) < 0.8) {
      omit(
        product,
        "The product does not have a valid recommended furniture zone.",
      );
      continue;
    }
    if (roomDimensions?.widthFt && roomDimensions.lengthFt) {
      const expectedWidth = product.widthIn! / 12 / roomDimensions.widthFt;
      const expectedDepth = product.depthIn! / 12 / roomDimensions.lengthFt;
      if (
        Math.abs(box.width - expectedWidth) >
          Math.max(0.12, expectedWidth * 0.6) ||
        Math.abs(box.depth - expectedDepth) >
          Math.max(0.12, expectedDepth * 0.6)
      ) {
        omit(
          product,
          "The proposed footprint is inconsistent with the product's true dimensions.",
        );
        continue;
      }
    }
    accepted.push({
      ...box,
      productId,
      productName: product.name,
      requiredCategory: product.requiredCategory ?? product.category,
      referenceImageIndex: product.imageUrls?.length ? 0 : null,
      preserveExactProductIdentity: true,
      zoneId,
      intendedZone:
        typeof item.intendedZone === "string" && item.intendedZone.trim()
          ? item.intendedZone.slice(0, 160)
          : plannedZone.label,
      surface,
      wallId,
      orientation: item.orientation as PlacementOrientation,
      widthIn: product.widthIn!,
      depthIn: product.depthIn!,
      heightIn: product.heightIn!,
      frontClearanceIn,
      sideClearanceIn,
      mainWalkwayIn,
      reason:
        typeof item.reason === "string"
          ? item.reason.slice(0, 300)
          : "Supports the room's intended function.",
      clearanceChecks: {
        front: {
          requiredIn: frontRequirement,
          plannedIn: frontClearanceIn,
          passes: true,
        },
        side: {
          requiredIn: sideRequirement,
          plannedIn: sideClearanceIn,
          passes: true,
        },
        mainWalkway: {
          requiredIn: MIN_MAIN_WALKWAY_IN,
          plannedIn: mainWalkwayIn,
          passes: true,
        },
        boundarySafe: true,
        overlapFree: true,
        obstructionFree: true,
      },
    });
  }

  for (const product of products) {
    if (
      product.id &&
      !accepted.some((placement) => placement.productId === product.id) &&
      !omitted.has(product.id)
    ) {
      omit(
        product,
        "The planner could not find a validated, collision-free location.",
      );
    }
  }
  if (accepted.length === 0) {
    const orderedOmissions = [...omitted.values()].sort((a, b) => {
      const uncertain = (item: typeof a) =>
        /specific product size|exact catalog product identity/i.test(
          item.reason,
        )
          ? 1
          : 0;
      return uncertain(a) - uncertain(b);
    });
    throw new RoomLayoutPlanningError(
      `No selected catalog product has a validated placement: ${orderedOmissions
        .map((item) => `${item.productName}: ${item.reason}`)
        .join("; ")
        .slice(0, 800)}`,
      undefined,
      planningFailureFromOmissions(orderedOmissions, products),
    );
  }
  if (omitted.size > 0)
    notes.push(
      "The product count was reduced to preserve fit, circulation, and architectural clearances.",
    );
  const hasMeasuredFootprint = Boolean(
    roomDimensions?.widthFt && roomDimensions.lengthFt,
  );
  const hasCompleteMeasurements = Boolean(
    roomDimensions?.widthFt &&
      roomDimensions.lengthFt &&
      roomDimensions.ceilingHeightFt,
  );
  if (!hasCompleteMeasurements) {
    notes.push(
      "ESTIMATED LAYOUT: room dimensions were inferred from the source image. Conservative sizing and placement were used; this is not a verified measured fit.",
    );
  }
  const inferredArea =
    finite(summary.floorAreaSqFt) && summary.floorAreaSqFt > 0
      ? summary.floorAreaSqFt
      : null;
  return {
    version: 2,
    label: hasCompleteMeasurements ? "VERIFIED LAYOUT" : "ESTIMATED LAYOUT",
    verifiedFit: hasCompleteMeasurements,
    roomSummary: {
      floorAreaSqFt: hasMeasuredFootprint
        ? Math.round(roomDimensions!.widthFt! * roomDimensions!.lengthFt!)
        : inferredArea,
      boundaryDescription:
        typeof summary.boundaryDescription === "string"
          ? summary.boundaryDescription.slice(0, 400)
          : "Room boundaries inferred from the source photograph.",
      approximateWidthFt: roomDimensions?.widthFt ?? approximateWidthFt,
      approximateDepthFt: roomDimensions?.lengthFt ?? approximateDepthFt,
      dimensionSource: hasCompleteMeasurements ? "provided" : "vision-estimate",
      dimensionsConfidence: hasCompleteMeasurements
        ? 1
        : summary.dimensionsConfidence,
      walls,
      doors,
      windows,
      closetsBuiltIns,
      usableWallSegments,
      circulationZones,
      noPlacementZones,
      focalWall,
      recommendedFurnitureZones,
      features,
    },
    placements: accepted,
    omittedProducts: [...omitted.values()],
    validationNotes: notes,
  };
}

function extractJson(raw: string): unknown {
  const match = /\{[\s\S]*\}/.exec(raw);
  if (!match) {
    throw new RoomLayoutPlanningError(
      `Planner returned no JSON object: ${raw.slice(0, 300)}`,
    );
  }
  return JSON.parse(match[0]);
}

async function waitForPlanner(
  prediction: Record<string, unknown>,
  token: string,
): Promise<string> {
  let current = prediction;
  for (let attempt = 0; attempt < 90; attempt += 1) {
    if (current.status === "succeeded") {
      const output = current.output;
      return Array.isArray(output) ? output.join("") : String(output ?? "");
    }
    if (current.status === "failed" || current.status === "canceled") {
      throw new RoomLayoutPlanningError(
        `Room planner prediction ${String(current.status)}`,
      );
    }
    const urls = current.urls as { get?: string } | undefined;
    if (!urls?.get)
      throw new RoomLayoutPlanningError("Room planner returned no polling URL");
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const response = await fetch(urls.get, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok)
      throw new RoomLayoutPlanningError(
        `Room planner polling failed (${response.status})`,
      );
    current = (await response.json()) as Record<string, unknown>;
  }
  throw new RoomLayoutPlanningError("Room planner timed out");
}

export function buildScoutPlannerInput(
  systemPrompt: string,
  prompt: string,
  maxTokens = 4096,
): Record<string, unknown> {
  return {
    system_prompt: systemPrompt,
    prompt,
    max_tokens: maxTokens,
    temperature: 0,
    top_p: 1,
  };
}

export function buildRoomLayoutPlannerPrompt(
  roomType: string,
  products: LayoutProduct[],
  roomDimensions: PlannerDimensions | undefined,
  roomAnalysis?: RoomAnalysis | null,
): string {
  const productFacts = products.map((product) => ({
    productId: product.id ?? null,
    productName: product.name,
    category: product.category,
    requiredCategory: product.requiredCategory ?? null,
    widthIn: product.widthIn ?? null,
    depthIn: product.depthIn ?? null,
    heightIn: product.heightIn ?? null,
    precisionPlacementAllowed: Boolean(
      product.id &&
        finite(product.widthIn) &&
        finite(product.depthIn) &&
        finite(product.heightIn),
    ),
  }));
  const analysisGeometry = roomAnalysis
    ? {
        observedRoomType: roomAnalysis.observedRoomType,
        shape: roomAnalysis.shape,
        proportions: roomAnalysis.proportions,
        estimatedFloorAreaSqFt: roomAnalysis.estimatedFloorAreaSqFt,
        estimatedCeilingHeightFt: roomAnalysis.estimatedCeilingHeightFt,
        openings: roomAnalysis.openings,
        focalWall: roomAnalysis.focalWall,
        circulationPaths: roomAnalysis.circulationPaths,
        constraints: roomAnalysis.constraints,
        builtIns: roomAnalysis.fixedElements.builtIns,
        permanentFeatures: roomAnalysis.fixedElements.permanentFeatures,
      }
    : null;
  return (
    "Create a professional residential interior space plan from the supplied source-room analysis. " +
    "OUTPUT CONTRACT: Return one bare JSON object only, without markdown fences or commentary. The root object must contain " +
    'exactly these two keys: {"roomSummary": {...}, "placements": [...]}. Do not add a "summary" wrapper inside roomSummary. ' +
    "All roomSummary spatial arrays must be direct properties of roomSummary. " +
    "Return a spatial plan, not a descriptive room summary. Every detected wall must have an ID, label, plane, and normalized bounds. " +
    "Return separate normalized arrays for doors, windows, closets/built-ins, usable wall segments, circulation zones, " +
    "no-placement zones, and recommended furniture zones. Return one focal wall that references a detected wall ID. " +
    "Treat every supplied room width, room length, and ceiling height as authoritative measurements; never estimate, replace, or contradict them. " +
    "When any room measurement is absent, estimate only that missing measurement and report dimensionsConfidence conservatively. " +
    "An image-estimated layout is never a verified measured fit: use conservative, smaller catalog products, generous clearances, " +
    "perimeter placement, fewer items, and explicit open circulation rather than assuming unobserved space. " +
    "Use supplied opening widths to scale the matching door, window, or closet opening; otherwise estimate their normalized positions from the prior analysis. " +
    "Then propose a deliberate placement for each precision-eligible catalog product. Every placement must reference a " +
    "recommended furniture zone ID and include normalized coordinates, orientation, attachment surface, wall ID when relevant, " +
    "and front, side, and main-walkway clearance values. Large storage anchors to a wall; " +
    "wall items attach to a wall plane; ceiling fixtures attach to the ceiling; tables preserve chair pull-out clearance; " +
    "rugs center on a furniture zone. Never block doors, windows, closets, vents, or circulation. For a play room preserve " +
    "separate play, wall-storage, reading/lounge, and activity zones with an open center. Use fewer products rather than crowding. " +
    "Coordinates are normalized top-down room-plane coordinates from 0 to 1; x/y are top-left and width/depth are extents. " +
    "For front-facing floor products with measured rooms, calculate normalized width exactly as product widthIn / (12 * room widthFt), " +
    "and normalized depth exactly as product depthIn / (12 * room lengthFt). For left-facing or right-facing products, swap those two extents. " +
    "Each recommended furniture zone must contain at least 80 percent of its assigned product rectangle. " +
    `Every mainWalkwayIn must be at least ${MIN_MAIN_WALKWAY_IN}. Never claim a clearance passes unless the normalized rectangles actually preserve it. ` +
    "Represent walls and openings as thin rectangles whose width and depth are both strictly greater than zero; never use zero-thickness lines. " +
    "Keep every rectangle inside the 0..1 boundary. Use empty arrays when a feature type is not present in the analysis; " +
    "never omit a required field. Return strict JSON matching this JSON Schema exactly: " +
    JSON.stringify(ROOM_LAYOUT_JSON_SCHEMA) +
    ". " +
    `Room type: ${roomType}. Authoritative provided dimensions (do not override): ${JSON.stringify(roomDimensions ?? null)}. ` +
    `Previously analyzed source geometry (use as image-estimated planning context, never as verified measurements): ${JSON.stringify(analysisGeometry)}. ` +
    `Catalog facts: ${JSON.stringify(productFacts)}. Products marked precisionPlacementAllowed:false must not appear in placements.`
  );
}

async function analyzeRoomLayoutOnce(
  sourceUrl: string,
  roomType: string,
  products: LayoutProduct[],
  roomDimensions: PlannerDimensions | undefined,
  log: PipelineLogger,
  roomAnalysis?: RoomAnalysis | null,
): Promise<{ plan: RoomLayoutPlan } & PlannerProvenance> {
  const token = process.env.REPLICATE_API_TOKEN;
  const openAiToken = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const openAiBaseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  if (!token && (!openAiToken || !openAiBaseUrl)) {
    throw new RoomLayoutPlanningError(
      "No room-layout vision provider is configured",
    );
  }
  const prompt = buildRoomLayoutPlannerPrompt(
    roomType,
    products,
    roomDimensions,
    roomAnalysis,
  );

  let lastError: unknown = new RoomLayoutPlanningError(
    "No room planner returned a result",
  );
  // This Replicate deployment is text-input only. It consumes the structured
  // source-room analysis produced by the preceding vision stage; sending an
  // OpenAI-style `messages` array is ignored by the model runtime.
  if (token && roomAnalysis) {
    for (let attempt = 1; attempt <= PLANNER_ATTEMPTS; attempt += 1) {
      const systemPrompt =
        "You are a deterministic JSON planning API. Follow the user's JSON Schema exactly. Return bare JSON only: no prose, markdown, or extra wrapper keys.";
      const userPrompt =
        `${prompt}\nFINAL CHECK: The root keys must be roomSummary and placements. ` +
        `roomSummary must directly contain every required spatial array. All wall, zone, segment, feature, and placement widths and depths ` +
        `must be greater than zero. mainWalkwayIn must be at least ${MIN_MAIN_WALKWAY_IN}.`;
      const response = await fetch(PLANNER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Prefer: "wait=30",
        },
        body: JSON.stringify({
          input: buildScoutPlannerInput(systemPrompt, userPrompt),
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (response.status === 429 && attempt < PLANNER_ATTEMPTS) {
        log.info(
          { attempt },
          "Room layout planner rate-limited; waiting before serialized retry",
        );
        await new Promise((resolve) => setTimeout(resolve, 12_000));
        continue;
      }
      if (!response.ok) {
        lastError = new RoomLayoutPlanningError(
          `Replicate room planner unavailable (${response.status})`,
        );
        break;
      }
      try {
        const prediction = (await response.json()) as Record<string, unknown>;
        const raw =
          prediction.status === "succeeded"
            ? Array.isArray(prediction.output)
              ? prediction.output.join("")
              : String(prediction.output ?? "")
            : await waitForPlanner(prediction, token);
        const plan = validateRoomLayoutPlan(
          extractJson(raw),
          products,
          roomDimensions,
        );
        log.info(
          {
            provider: "replicate-llama-scout",
            runtimeModel: prediction.model ?? SCOUT_PLANNER_MODEL,
            runtimeVersion: prediction.version ?? "provider-hidden",
            attempt,
            placed: plan.placements.length,
            omitted: plan.omittedProducts.length,
          },
          "Validated professional room layout plan",
        );
        return {
          plan,
          plannerProvider: "scout",
          plannerFallbackUsed: false,
        };
      } catch (error) {
        lastError = error;
        log.info(
          { attempt, err: String(error) },
          "Replicate room layout plan was unusable",
        );
        if (attempt < PLANNER_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, 12_000));
        }
      }
    }
  } else if (token) {
    log.info(
      {
        provider: "replicate-llama-scout",
        reason: "source_room_analysis_unavailable",
      },
      "Skipping text-only Scout planner because source-room analysis is unavailable",
    );
  }

  if (openAiToken && openAiBaseUrl) {
    log.info(
      { replicateError: String(lastError) },
      "Trying backup structured room-layout vision provider",
    );
    const response = await fetch(
      `${openAiBaseUrl.replace(/\/$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openAiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-5.4-mini",
          messages: [
            { role: "system", content: prompt },
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: "Analyze this exact room photograph and return the requested strict JSON room layout plan only.",
                },
                {
                  type: "image_url",
                  image_url: { url: sourceUrl, detail: "high" },
                },
              ],
            },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "room_layout_plan",
              strict: true,
              schema: ROOM_LAYOUT_JSON_SCHEMA,
            },
          },
          max_completion_tokens: 3000,
          temperature: 0,
        }),
        signal: AbortSignal.timeout(90_000),
      },
    );
    if (!response.ok) {
      throw new RoomLayoutPlanningError(
        `Backup room planner unavailable (${response.status}); ${String(lastError)}`,
      );
    }
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = payload.choices?.[0]?.message?.content ?? "";
    const plan = validateRoomLayoutPlan(
      extractJson(raw),
      products,
      roomDimensions,
    );
    log.info(
      {
        provider: "replit-openai-gpt-5.4-mini",
        placed: plan.placements.length,
        omitted: plan.omittedProducts.length,
      },
      "Validated professional room layout plan",
    );
    return {
      plan,
      plannerProvider: "managed",
      plannerFallbackUsed: Boolean(token && roomAnalysis),
    };
  }
  throw lastError;
}

function footprint(item: LayoutProduct): number {
  return finite(item.widthIn) && finite(item.depthIn)
    ? item.widthIn * item.depthIn
    : Number.POSITIVE_INFINITY;
}

function snapshotInitialProducts(
  snapshot: FurnishingCandidateSnapshot,
): CatalogPromptItem[] {
  if (Array.isArray(snapshot.initialSelections)) {
    return snapshot.initialSelections.flatMap((selection) => {
      const requirement = snapshot.requirements.find(
        (entry) => entry.requiredCategory === selection.requiredCategory,
      );
      const item = requirement?.alternatives.find(
        (candidate) => candidate.id === selection.productId,
      );
      return item
        ? [{ ...item, requiredCategory: selection.requiredCategory }]
        : [];
    });
  }
  // Snapshots written before initialSelections used only IDs. Keep them
  // readable with the historical global lookup behavior.
  const byId = new Map(
    snapshot.requirements
      .flatMap((requirement) => requirement.alternatives)
      .filter((item) => item.id)
      .map((item) => [item.id!, item]),
  );
  return snapshot.initialProductIds.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
}

/**
 * Strictly retry an immutable catalog snapshot. A rejected product can only be
 * replaced by the next smaller item satisfying its exact furnishing requirement;
 * no category substitution, arbitrary coordinates, or weakened validation is
 * permitted. `onAttempt` is deliberately data-only so durable jobs can persist
 * diagnostics without exposing signed product image URLs in logs.
 */
export async function planCatalogSnapshotWithRecovery(
  sourceUrl: string,
  roomType: string,
  snapshot: FurnishingCandidateSnapshot,
  roomDimensions: PlannerDimensions | undefined,
  log: PipelineLogger,
  onAttempt?: (attempts: CatalogRecoveryAttempt[]) => Promise<void>,
  roomAnalysis?: RoomAnalysis | null,
): Promise<{
  layoutPlan?: RoomLayoutPlan;
  layoutOutcome?: PersistedLayoutOutcome;
  products: CatalogPromptItem[];
  attempts: CatalogRecoveryAttempt[];
  plannerProvider: PlannerProvider;
  plannerFallbackUsed: boolean;
}> {
  let selected = snapshotInitialProducts(snapshot);
  const hasCompleteMeasurements = Boolean(
    roomDimensions?.widthFt &&
      roomDimensions.lengthFt &&
      roomDimensions.ceilingHeightFt,
  );
  if (!hasCompleteMeasurements) {
    if (selected.length === 0) {
      throw new RoomLayoutPlanningError(
        `No role-compatible catalog products were selected for ${roomType}.`,
        `No compatible products found for ${roomType.replace(/-/g, " ")}.`,
      );
    }
    const reducedForEstimate = reduceProductsForSafeLayout(selected);
    const estimatedAttempt: CatalogRecoveryAttempt = {
      attemptNumber: 1,
      productIds: reducedForEstimate.flatMap((item) => (item.id ? [item.id] : [])),
      products: reducedForEstimate.map((item) => ({
        id: item.id ?? "",
        name: item.name,
        requiredCategory: item.requiredCategory,
      })),
      replacements: [],
    };
    const attempts = [estimatedAttempt];
    try {
      const plannerResult = await analyzeRoomLayoutOnce(
        sourceUrl,
        roomType,
        reducedForEstimate,
        roomDimensions,
        log,
        roomAnalysis,
      );
      const layoutPlan = plannerResult.plan;
      const placedIds = new Set(
        layoutPlan.placements.map((placement) => placement.productId),
      );
      const plannedProducts = reducedForEstimate.filter(
        (item) => item.id && placedIds.has(item.id),
      );
      if (plannedProducts.length === 0) {
        throw new RoomLayoutPlanningError(
          "Estimated planner returned no conservatively placed catalog products",
        );
      }
      await onAttempt?.(attempts);
      log.info(
        {
          roomType,
          mode: "estimated",
          dimensionSource: layoutPlan.roomSummary.dimensionSource,
          usedProducts: plannedProducts.map((item) => ({
            id: item.id,
            name: item.name,
            category: item.requiredCategory ?? item.category,
          })),
          omittedProducts: layoutPlan.omittedProducts,
        },
        "Accepted conservative image-estimated room layout",
      );
      return {
        layoutPlan,
        layoutOutcome: layoutPlan,
        products: plannedProducts,
        attempts,
        plannerProvider: plannerResult.plannerProvider,
        plannerFallbackUsed: plannerResult.plannerFallbackUsed,
      };
    } catch (error) {
      estimatedAttempt.rejectionReason =
        error instanceof Error ? error.message.slice(0, 1200) : "Estimated room-layout planning failed.";
      await onAttempt?.(attempts);
      log.info(
        {
          roomType,
          mode: "estimated",
          err: error,
          usedProducts: selected.map((item) => ({
            id: item.id,
            name: item.name,
            category: item.requiredCategory ?? item.category,
          })),
        },
        "Estimated room-layout planning failed softly; continuing without a placement plan",
      );
      return {
        layoutOutcome: {
          version: 1,
          kind: "planning-failed",
          mode: "estimated",
          dimensionSource: "vision-estimate",
          label: "ESTIMATED LAYOUT",
          verifiedFit: false,
          planningFailed: true,
          diagnostic: {
            code: "provider-or-validation-failure",
            message:
              error instanceof Error
                ? error.message.slice(0, 1200)
                : "Estimated room-layout planning failed.",
          },
        },
        products: selected,
        attempts,
        plannerProvider: "none",
        plannerFallbackUsed: false,
      };
    }
  }
  const attemptedInvalid = new Set<string>();
  const attempts: CatalogRecoveryAttempt[] = [];
  let lastPlanningError: RoomLayoutPlanningError | undefined;
  let replacements: CatalogRecoveryAttempt["replacements"] = [];
  let partialLayoutPlan: RoomLayoutPlan | undefined;
  let partialProducts: CatalogPromptItem[] = [];
  let lastPlannerProvenance: PlannerProvenance = {
    plannerProvider: "none",
    plannerFallbackUsed: false,
  };

  while (selected.length > 0) {
    const attempt: CatalogRecoveryAttempt = {
      attemptNumber: attempts.length + 1,
      productIds: selected.flatMap((item) => (item.id ? [item.id] : [])),
      products: selected.map((item) => ({
        id: item.id ?? "",
        name: item.name,
        requiredCategory: item.requiredCategory,
      })),
      replacements,
    };
    try {
      const plannerResult = await analyzeRoomLayoutOnce(
        sourceUrl,
        roomType,
        selected,
        roomDimensions,
        log,
        roomAnalysis,
      );
      const layoutPlan = plannerResult.plan;
      lastPlannerProvenance = plannerResult;
      if (
        layoutPlan.omittedProducts.length === 0 &&
        layoutPlan.placements.length === selected.length
      ) {
        attempts.push(attempt);
        await onAttempt?.(attempts);
        log.info(
          {
            attemptNumber: attempt.attemptNumber,
            products: attempt.products,
            replacements: attempt.replacements,
          },
          "Catalog layout attempt validated",
        );
        return {
          layoutPlan,
          layoutOutcome: layoutPlan,
          products: selected,
          attempts,
          ...lastPlannerProvenance,
        };
      }
      const placedIds = new Set(
        layoutPlan.placements.map((placement) => placement.productId),
      );
      partialProducts = selected.filter(
        (item) => item.id && placedIds.has(item.id),
      );
      partialLayoutPlan = partialProducts.length > 0 ? layoutPlan : undefined;
      const reasons = layoutPlan.omittedProducts;
      attempt.rejectionReason =
        reasons
          .map((item) => `${item.productName}: ${item.reason}`)
          .join("; ")
          .slice(0, 1200) ||
        "The planner did not validate every required product.";
      lastPlanningError = new RoomLayoutPlanningError(
        attempt.rejectionReason,
        "No compatible furniture combination could be validated against the provided room measurements.",
        planningFailureFromOmissions(reasons, selected),
      );
    } catch (error) {
      if (error instanceof RoomLayoutPlanningError) {
        // Missing authoritative measurements is not a catalog rejection. Do
        // not burn through candidates or mislabel this as catalog exhaustion.
        if (error.userMessage.startsWith("We need measurements")) throw error;
        lastPlanningError = error;
        attempt.rejectionReason =
          error.planningError.problemProducts
            .map((item) => `${item.name}: ${item.reason}`)
            .join("; ") || error.message.slice(0, 1200);
      } else {
        throw error;
      }
    }
    const problemIds = new Set(
      lastPlanningError.planningError.problemProducts.map((item) => item.id),
    );
    // Provider/malformed-geometry errors are not catalog evidence. Only a
    // structured, exact failed product can be invalidated or substituted.
    if (problemIds.size === 0) {
      if (partialLayoutPlan && partialProducts.length > 0) {
        attempts.push(attempt);
        await onAttempt?.(attempts);
        log.info(
          {
            attemptNumber: attempt.attemptNumber,
            usedProducts: partialProducts.map((item) => ({
              id: item.id,
              name: item.name,
              category: item.requiredCategory ?? item.category,
            })),
            rejectedProducts: partialLayoutPlan.omittedProducts.map((item) => ({
              id: item.productId,
              name: item.productName,
              reason: item.reason,
            })),
          },
          "Accepted validated partial catalog layout",
        );
        return {
          layoutPlan: partialLayoutPlan,
          layoutOutcome: partialLayoutPlan,
          products: partialProducts,
          attempts,
          ...lastPlannerProvenance,
        };
      }
      attempts.push(attempt);
      await onAttempt?.(attempts);
      throw lastPlanningError;
    }
    const rejected = selected.filter(
      (item) => item.id && problemIds.has(item.id),
    );
    const candidateReplacement = [...rejected]
      .sort((a, b) => footprint(b) - footprint(a))
      .map((current) => {
        const requirement = snapshot.requirements.find(
          (entry) => entry.requiredCategory === current.requiredCategory,
        );
        const replacement = requirement?.alternatives
          .filter(
            (candidate) =>
              candidate.id &&
              !attemptedInvalid.has(candidate.id) &&
              candidate.id !== current.id &&
              footprint(candidate) < footprint(current),
          )
          .sort((a, b) => footprint(b) - footprint(a))[0];
        return { current, replacement };
      })
      .find((entry) =>
        Boolean(
          entry.current.id &&
            entry.current.requiredCategory &&
            entry.replacement,
        ),
      );
    if (
      !candidateReplacement?.current.id ||
      !candidateReplacement.current.requiredCategory ||
      !candidateReplacement.replacement
    ) {
      attempts.push(attempt);
      await onAttempt?.(attempts);
      if (partialLayoutPlan && partialProducts.length > 0) {
        log.info(
          {
            attemptNumber: attempt.attemptNumber,
            usedProducts: partialProducts.map((item) => ({
              id: item.id,
              name: item.name,
              category: item.requiredCategory ?? item.category,
            })),
            rejectedProducts: partialLayoutPlan.omittedProducts.map((item) => ({
              id: item.productId,
              name: item.productName,
              reason: item.reason,
            })),
          },
          "Accepted validated partial catalog layout",
        );
        return {
          layoutPlan: partialLayoutPlan,
          layoutOutcome: partialLayoutPlan,
          products: partialProducts,
          attempts,
          ...lastPlannerProvenance,
        };
      }
      log.info(
        {
          attemptNumber: attempt.attemptNumber,
          products: attempt.products,
          replacements: attempt.replacements,
          rejectionReason: attempt.rejectionReason,
        },
        "Catalog layout attempt rejected",
      );
      break;
    }
    attempts.push(attempt);
    await onAttempt?.(attempts);
    log.info(
      {
        attemptNumber: attempt.attemptNumber,
        products: attempt.products,
        replacements: attempt.replacements,
        rejectionReason: attempt.rejectionReason,
      },
      "Catalog layout attempt rejected",
    );
    const current = candidateReplacement.current;
    const replacement = candidateReplacement.replacement;
    const currentId = current.id!;
    const requiredCategory = current.requiredCategory!;
    attemptedInvalid.add(currentId);
    selected = selected.map((item) =>
      item.id === current.id ? replacement : item,
    );
    replacements = [
      {
        requiredCategory,
        replacedProductId: currentId,
        replacementProductId: replacement.id!,
      },
    ];
    log.info(
      {
        attemptNumber: attempts.length + 1,
        replacedProductId: current.id,
        replacementProductId: replacement.id,
        requiredCategory,
        rejectionReason: attempt.rejectionReason,
      },
      "Replacing invalid catalog candidate with smaller same-category alternative",
    );
  }
  throw new CatalogExhaustedError(attempts, lastPlanningError?.planningError);
}

function isNonessentialDecor(product: LayoutProduct): boolean {
  return /\b(decor|accessory|art|print|painting|mirror|lamp|sconce|rug|plant|pillow|throw)\b/i.test(
    `${product.requiredCategory ?? ""} ${product.category} ${product.name}`,
  );
}

/** Keep core furnishings first; this is deterministic and never invents an item. */
export function reduceProductsForSafeLayout(
  products: LayoutProduct[],
): LayoutProduct[] {
  const essentials = products.filter(
    (product) => !isNonessentialDecor(product),
  );
  return essentials.length > 0 ? essentials : products.slice(0, 1);
}

function reduceSelectedProducts(products: LayoutProduct[]): LayoutProduct[] {
  // Preserve snapshot/catalog order and remove the tail only. This makes the
  // first recovery auditable rather than silently re-prioritizing products.
  return products.slice(0, Math.max(1, Math.ceil(products.length * 0.7)));
}

/**
 * A "variant" can only be another real item captured in this immutable job
 * snapshot, with the same stable requirement/category and a smaller footprint.
 */
export function preferSmallerSnapshotVariants(
  products: LayoutProduct[],
  snapshot = products,
): LayoutProduct[] {
  return products
    .map((product) => {
      if (!finite(product.widthIn) || !finite(product.depthIn)) return product;
      const replacement = snapshot
        .filter(
          (candidate) =>
            candidate.id &&
            candidate.id !== product.id &&
            (candidate.requiredCategory === product.requiredCategory ||
              candidate.category === product.category) &&
            finite(candidate.widthIn) &&
            finite(candidate.depthIn) &&
            candidate.widthIn! <= product.widthIn! &&
            candidate.depthIn! <= product.depthIn! &&
            (candidate.widthIn! < product.widthIn! ||
              candidate.depthIn! < product.depthIn!),
        )
        .sort((a, b) => a.widthIn! * a.depthIn! - b.widthIn! * b.depthIn!)[0];
      return replacement ?? product;
    })
    .filter(
      (product, index, selected) =>
        selected.findIndex((item) => item.id === product.id) === index,
    );
}

/**
 * Retry only with a progressively safer subset. Each attempt still uses the
 * same strict normalizer; no coordinates, products, or dimensions are made up.
 */
export async function analyzeRoomLayout(
  sourceUrl: string,
  roomType: string,
  products: LayoutProduct[],
  roomDimensions: PlannerDimensions | undefined,
  log: PipelineLogger,
): Promise<RoomLayoutPlan> {
  const reduced = reduceSelectedProducts(products);
  const smaller = preferSmallerSnapshotVariants(reduced, products);
  const minimal = reduceProductsForSafeLayout(smaller).filter(
    (product) => !isNonessentialDecor(product),
  );
  const attempts = [products, reduced, smaller, minimal].filter(
    (attempt, index, all) =>
      attempt.length > 0 &&
      all.findIndex(
        (other) =>
          other.map((item) => item.id).join(",") ===
          attempt.map((item) => item.id).join(","),
      ) === index,
  );
  let lastError: unknown;
  let concreteSafetyError: RoomLayoutPlanningError | undefined;
  for (const [index, attempt] of attempts.entries()) {
    try {
      const plannerResult = await analyzeRoomLayoutOnce(
        sourceUrl,
        roomType,
        attempt,
        roomDimensions,
        log,
      );
      const plan = plannerResult.plan;
      if (index > 0) {
        plan.validationNotes.unshift(
          index === 1
            ? "Recovery used a reduced product selection to preserve safe clearances."
            : index === 2
              ? "Recovery selected smaller compatible catalog variants from the saved product snapshot."
              : "Recovery removed nonessential decor to preserve safe clearances.",
        );
      }
      return plan;
    } catch (error) {
      lastError = error;
      if (
        error instanceof RoomLayoutPlanningError &&
        error.userMessage !==
          "The room layout could not be planned safely. Please verify the room dimensions or try a clearer room photo." &&
        !error.userMessage.startsWith("We need measurements")
      ) {
        concreteSafetyError = error;
      }
      log.info(
        { attempt: index + 1, productCount: attempt.length },
        "Safe layout attempt did not validate; trying ordered recovery",
      );
    }
  }
  // Report the actual deterministic safety
  // cause found by any recovery attempt instead of replacing it with a later
  // provider-format failure.
  if (concreteSafetyError) throw concreteSafetyError;
  if (lastError instanceof RoomLayoutPlanningError) throw lastError;
  throw new RoomLayoutPlanningError(
    "All deterministic room-layout recovery attempts failed",
  );
}

export function placementInstruction(
  plan: RoomLayoutPlan,
  productId: string,
): string {
  const placement = plan.placements.find(
    (candidate) => candidate.productId === productId,
  );
  if (!placement)
    throw new RoomLayoutPlanningError(
      `No validated placement for product ${productId}`,
    );
  const wall = placement.wallId ? ` anchored to ${placement.wallId}` : "";
  const clearanceStatus =
    plan.roomSummary.dimensionSource === "provided"
      ? "Server clearance checks passed: boundary, overlap, obstruction, front, side, and main walkway."
      : "This is a conservative image-estimated placement, not a verified measured fit; preserve generous clearance and do not claim fit verification.";
  return (
    `AUTHORITATIVE PRODUCT PLACEMENT — required role "${placement.requiredCategory}": put this exact product in zone ` +
    `${placement.zoneId} ("${placement.intendedZone}") on the ${placement.surface}${wall}, ` +
    `at normalized top-down position x=${placement.x.toFixed(3)}, y=${placement.y.toFixed(3)}, occupying ` +
    `width=${placement.width.toFixed(3)} and depth=${placement.depth.toFixed(3)}, oriented ${placement.orientation}. ` +
    `Use its true ${placement.widthIn}"W × ${placement.depthIn}"D × ${placement.heightIn}"H dimensions. Preserve at least ` +
    `${placement.frontClearanceIn}" front clearance, ${placement.sideClearanceIn}" side clearance, and a ` +
    `${placement.mainWalkwayIn}" main walkway. ${clearanceStatus} Reason: ${placement.reason} ` +
    `This placement is authoritative: do not relocate, rotate, resize, substitute, omit, duplicate, or independently redesign it. ` +
    (placement.referenceImageIndex !== null
      ? `Preserve exact product identity from catalog reference image index ${placement.referenceImageIndex}. `
      : "")
  );
}

export function describeRoomLayout(plan: RoomLayoutPlan): string {
  const placed = plan.placements.map((item) => item.productName).join(", ");
  const omitted = plan.omittedProducts
    .map((item) => item.productName)
    .join(", ");
  return (
    `AUTHORITATIVE ROOM PLACEMENT CONTRACT: ${plan.roomSummary.boundaryDescription} ` +
    `Approximate plane: ${plan.roomSummary.approximateWidthFt ?? "unknown"}ft wide × ` +
    `${plan.roomSummary.approximateDepthFt ?? "unknown"}ft deep (${plan.roomSummary.dimensionSource}). ` +
    `Walls: ${plan.roomSummary.walls.map((wall) => `${wall.id} (${wall.label})`).join(", ")}. ` +
    `Focal wall: ${plan.roomSummary.focalWall.wallId}. ` +
    `Furniture zones: ${plan.roomSummary.recommendedFurnitureZones.map((zone) => `${zone.id} (${zone.label})`).join(", ")}. ` +
    `Preserve all ${plan.roomSummary.circulationZones.length} identified circulation paths and avoid all ` +
    `${plan.roomSummary.noPlacementZones.length} no-placement zones plus every door, window, ` +
    `closet, built-in, and vent clearance. Follow each product's planned zone exactly; perspective may adjust appearance ` +
    `but not zone, mounting surface, orientation, or functional relationship. ` +
    `Render only these ${plan.roomSummary.dimensionSource === "provided" ? "validated" : "conservative image-estimated"} products: ${placed}. ` +
    (omitted ? `Do not render these omitted products: ${omitted}. ` : "") +
    `Never add duplicates or random furniture. The image model has no authority to redesign this layout. ` +
    plan.placements.map((placement) => placementInstruction(plan, placement.productId)).join(" ")
  );
}
