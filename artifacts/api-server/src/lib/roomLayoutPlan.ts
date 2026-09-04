import type { PipelineLogger } from "./interiorRestyle.js";

const PLANNER_URL = "https://api.replicate.com/v1/models/meta/llama-4-scout-instruct/predictions";
const PLANNER_ATTEMPTS = 2;
const MIN_MAIN_WALKWAY_IN = 30;

export type PlacementSurface = "floor" | "wall" | "ceiling";
export type PlacementOrientation = "front-facing" | "left-facing" | "right-facing" | "diagonal";

export interface LayoutProduct {
  id?: string;
  name: string;
  category: string;
  widthIn?: number | null;
  depthIn?: number | null;
  heightIn?: number | null;
  requiredCategory?: string;
  isPlaceholder?: boolean;
  notes?: string | null;
}

export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  depth: number;
}

export interface RoomLayoutFeature extends NormalizedRect {
  id: string;
  type: "wall" | "corner" | "door" | "window" | "closet" | "built-in" | "vent" | "focal-wall" | "other";
  label: string;
  wallId: string | null;
}

export interface ProductPlacement extends NormalizedRect {
  productId: string;
  productName: string;
  intendedZone: string;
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
}

export interface RoomLayoutPlan {
  version: 1;
  roomSummary: {
    floorAreaSqFt: number | null;
    boundaryDescription: string;
    walls: string[];
    usableWallSpace: string[];
    usableFloorSpace: string[];
    circulationPaths: NormalizedRect[];
    focalWalls: string[];
    features: RoomLayoutFeature[];
  };
  placements: ProductPlacement[];
  omittedProducts: Array<{ productId: string | null; productName: string; reason: string }>;
  validationNotes: string[];
}

export class RoomLayoutPlanningError extends Error {
  readonly userMessage =
    "The room layout could not be planned safely. Please verify the room dimensions or try a clearer room photo.";

  constructor(detail: string) {
    super(detail);
    this.name = "RoomLayoutPlanningError";
  }
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function cleanStrings(value: unknown, max = 12): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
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
    result.x < 0 || result.y < 0 || result.width <= 0 || result.depth <= 0 ||
    result.x + result.width > 1 || result.y + result.depth > 1
  ) return null;
  return result;
}

function overlaps(a: NormalizedRect, b: NormalizedRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
    a.y < b.y + b.depth && a.y + a.depth > b.y;
}

function overlapFraction(a: NormalizedRect, b: NormalizedRect): number {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const depth = Math.max(0, Math.min(a.y + a.depth, b.y + b.depth) - Math.max(a.y, b.y));
  return (width * depth) / (a.width * a.depth);
}

function requiresWall(product: LayoutProduct): boolean {
  return /\b(sconce|mirror|art|print|painting|hoop|wall-mounted|wall hanging)\b/i
    .test(`${product.category} ${product.name} ${product.notes ?? ""}`);
}

function requiresWallAnchor(product: LayoutProduct): boolean {
  return /\b(storage|cubby|bookcase|cabinet|shelf|shelving)\b/i
    .test(`${product.requiredCategory ?? ""} ${product.category} ${product.name}`);
}

function requiresCeiling(product: LayoutProduct): boolean {
  return /\b(ceiling|pendant|chandelier)\b/i.test(`${product.category} ${product.name}`);
}

function requiredFrontClearance(product: LayoutProduct): number {
  const text = `${product.requiredCategory ?? ""} ${product.category} ${product.name}`.toLowerCase();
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
  roomDimensions?: { widthFt?: number; lengthFt?: number; ceilingHeightFt?: number },
): RoomLayoutPlan {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new RoomLayoutPlanningError("Planner response is not an object");
  }
  const input = raw as Record<string, unknown>;
  const summaryRaw = input.roomSummary;
  if (!summaryRaw || typeof summaryRaw !== "object" || Array.isArray(summaryRaw)) {
    throw new RoomLayoutPlanningError("Planner response has no room summary");
  }
  const summary = summaryRaw as Record<string, unknown>;
  const walls = cleanStrings(summary.walls);
  const usableFloorSpace = cleanStrings(summary.usableFloorSpace);
  if (walls.length < 2 || usableFloorSpace.length === 0) {
    throw new RoomLayoutPlanningError("Planner did not identify enough room geometry");
  }
  const circulationPaths = Array.isArray(summary.circulationPaths)
    ? summary.circulationPaths.map(rect).filter((item): item is NormalizedRect => item !== null)
    : [];
  if (circulationPaths.length === 0) {
    throw new RoomLayoutPlanningError("Planner did not identify a circulation path");
  }
  const features: RoomLayoutFeature[] = Array.isArray(summary.features)
    ? summary.features.flatMap((candidate, index) => {
        const box = rect(candidate);
        if (!box || !candidate || typeof candidate !== "object") return [];
        const item = candidate as Record<string, unknown>;
        const allowed = new Set(["wall", "corner", "door", "window", "closet", "built-in", "vent", "focal-wall", "other"]);
        const type = typeof item.type === "string" && allowed.has(item.type) ? item.type as RoomLayoutFeature["type"] : "other";
        return [{
          ...box,
          id: typeof item.id === "string" ? item.id.slice(0, 80) : `feature-${index + 1}`,
          type,
          label: typeof item.label === "string" ? item.label.slice(0, 140) : type,
          wallId: typeof item.wallId === "string" ? item.wallId.slice(0, 80) : null,
        }];
      })
    : [];

  const productMap = new Map(products.filter((item) => item.id).map((item) => [item.id!, item]));
  const rawPlacements = Array.isArray(input.placements) ? input.placements : [];
  const accepted: ProductPlacement[] = [];
  const omitted = new Map<string, { productId: string | null; productName: string; reason: string }>();
  const seen = new Set<string>();
  const notes: string[] = [];

  const omit = (product: LayoutProduct, reason: string) => {
    if (!omitted.has(product.id ?? product.name)) {
      omitted.set(product.id ?? product.name, { productId: product.id ?? null, productName: product.name, reason });
    }
  };

  for (const product of products) {
    if (product.isPlaceholder || !product.id) {
      omit(product, "No exact catalog product identity is available for precision placement.");
    } else if (![product.widthIn, product.depthIn, product.heightIn].every((value) => finite(value) && value > 0)) {
      omit(product, "A specific product size or variant is required before precision placement.");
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
    const orientations = new Set(["front-facing", "left-facing", "right-facing", "diagonal"]);
    const surface = surfaces.has(String(item.surface)) ? item.surface as PlacementSurface : "floor";
    const wallId = typeof item.wallId === "string" ? item.wallId.slice(0, 80) : null;
    if (requiresCeiling(product) && surface !== "ceiling") {
      omit(product, "The fixture was not attached to the ceiling plane.");
      continue;
    }
    if (requiresWall(product) && surface !== "wall") {
      omit(product, "The wall-mounted product was not attached to a detected wall plane.");
      continue;
    }
    if (surface === "wall" && (!wallId || !walls.includes(wallId))) {
      omit(product, "The wall-mounted product does not reference a detected wall.");
      continue;
    }
    if (surface === "floor" && requiresWallAnchor(product) && (!wallId || !walls.includes(wallId))) {
      omit(product, "The storage footprint was not anchored to a detected wall.");
      continue;
    }
    const frontClearanceIn = finite(item.frontClearanceIn) ? item.frontClearanceIn : 0;
    const sideClearanceIn = finite(item.sideClearanceIn) ? item.sideClearanceIn : 0;
    const mainWalkwayIn = finite(item.mainWalkwayIn) ? item.mainWalkwayIn : 0;
    if (mainWalkwayIn < MIN_MAIN_WALKWAY_IN || frontClearanceIn < requiredFrontClearance(product)) {
      omit(product, "The proposed location does not preserve required operating or walking clearance.");
      continue;
    }
    // Vision-estimated rectangles are approximate. Reject material occupation
    // of a path, but tolerate boundary contact when the plan also preserves
    // the deterministic minimum walkway clearance.
    if (surface === "floor" && circulationPaths.some((path) => overlapFraction(box, path) > 0.25)) {
      omit(product, "The proposed footprint obstructs a primary circulation path.");
      continue;
    }
    if (features.some((feature) =>
      ["door", "window", "closet", "built-in", "vent"].includes(feature.type) && overlaps(box, feature)
    )) {
      omit(product, "The proposed location blocks a door, window, closet, built-in, or vent.");
      continue;
    }
    if (surface === "floor" && accepted.some((other) => other.surface === "floor" && overlaps(box, other))) {
      omit(product, "The proposed footprint overlaps another product.");
      continue;
    }
    if (roomDimensions?.widthFt && roomDimensions.lengthFt) {
      const expectedWidth = (product.widthIn! / 12) / roomDimensions.widthFt;
      const expectedDepth = (product.depthIn! / 12) / roomDimensions.lengthFt;
      if (Math.abs(box.width - expectedWidth) > Math.max(0.12, expectedWidth * 0.6) ||
          Math.abs(box.depth - expectedDepth) > Math.max(0.12, expectedDepth * 0.6)) {
        omit(product, "The proposed footprint is inconsistent with the product's true dimensions.");
        continue;
      }
    }
    accepted.push({
      ...box,
      productId,
      productName: product.name,
      intendedZone: typeof item.intendedZone === "string" ? item.intendedZone.slice(0, 160) : "functional room zone",
      surface,
      wallId,
      orientation: orientations.has(String(item.orientation))
        ? item.orientation as PlacementOrientation
        : "front-facing",
      widthIn: product.widthIn!,
      depthIn: product.depthIn!,
      heightIn: product.heightIn!,
      frontClearanceIn,
      sideClearanceIn,
      mainWalkwayIn,
      reason: typeof item.reason === "string" ? item.reason.slice(0, 300) : "Supports the room's intended function.",
    });
  }

  for (const product of products) {
    if (product.id && !accepted.some((placement) => placement.productId === product.id) && !omitted.has(product.id)) {
      omit(product, "The planner could not find a validated, collision-free location.");
    }
  }
  if (accepted.length === 0) {
    const orderedOmissions = [...omitted.values()].sort((a, b) => {
      const uncertain = (item: typeof a) => /specific product size|exact catalog product identity/i.test(item.reason) ? 1 : 0;
      return uncertain(a) - uncertain(b);
    });
    throw new RoomLayoutPlanningError(
      `No selected catalog product has a validated placement: ${
        orderedOmissions.map((item) => `${item.productName}: ${item.reason}`).join("; ").slice(0, 800)
      }`,
    );
  }
  if (omitted.size > 0) notes.push("The product count was reduced to preserve fit, circulation, and architectural clearances.");

  const inferredArea = finite(summary.floorAreaSqFt) && summary.floorAreaSqFt > 0 ? summary.floorAreaSqFt : null;
  return {
    version: 1,
    roomSummary: {
      floorAreaSqFt: roomDimensions?.widthFt && roomDimensions.lengthFt
        ? Math.round(roomDimensions.widthFt * roomDimensions.lengthFt)
        : inferredArea,
      boundaryDescription: typeof summary.boundaryDescription === "string"
        ? summary.boundaryDescription.slice(0, 400)
        : "Room boundaries inferred from the source photograph.",
      walls,
      usableWallSpace: cleanStrings(summary.usableWallSpace),
      usableFloorSpace,
      circulationPaths,
      focalWalls: cleanStrings(summary.focalWalls),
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
    throw new RoomLayoutPlanningError(`Planner returned no JSON object: ${raw.slice(0, 300)}`);
  }
  return JSON.parse(match[0]);
}

async function waitForPlanner(prediction: Record<string, unknown>, token: string): Promise<string> {
  let current = prediction;
  for (let attempt = 0; attempt < 90; attempt += 1) {
    if (current.status === "succeeded") {
      const output = current.output;
      return Array.isArray(output) ? output.join("") : String(output ?? "");
    }
    if (current.status === "failed" || current.status === "canceled") {
      throw new RoomLayoutPlanningError(`Room planner prediction ${String(current.status)}`);
    }
    const urls = current.urls as { get?: string } | undefined;
    if (!urls?.get) throw new RoomLayoutPlanningError("Room planner returned no polling URL");
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const response = await fetch(urls.get, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new RoomLayoutPlanningError(`Room planner polling failed (${response.status})`);
    current = await response.json() as Record<string, unknown>;
  }
  throw new RoomLayoutPlanningError("Room planner timed out");
}

export async function analyzeRoomLayout(
  sourceUrl: string,
  roomType: string,
  products: LayoutProduct[],
  roomDimensions: { widthFt?: number; lengthFt?: number; ceilingHeightFt?: number } | undefined,
  log: PipelineLogger,
): Promise<RoomLayoutPlan> {
  const token = process.env.REPLICATE_API_TOKEN;
  const openAiToken = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const openAiBaseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  if (!token && (!openAiToken || !openAiBaseUrl)) {
    throw new RoomLayoutPlanningError("No room-layout vision provider is configured");
  }
  const productFacts = products.map((product) => ({
    productId: product.id ?? null,
    productName: product.name,
    category: product.category,
    requiredCategory: product.requiredCategory ?? null,
    widthIn: product.widthIn ?? null,
    depthIn: product.depthIn ?? null,
    heightIn: product.heightIn ?? null,
    precisionPlacementAllowed: Boolean(
      product.id && finite(product.widthIn) && finite(product.depthIn) && finite(product.heightIn),
    ),
  }));
  const prompt =
    "You are a professional residential interior space planner. Analyze the source room before rendering. " +
    "Identify room boundaries, individual walls, corners, doors and swing/clearance areas, windows, closets, " +
    "built-ins, visible vents/registers, permanent architecture, usable wall/floor space, circulation paths, and focal walls. " +
    "Then propose a deliberate placement for each precision-eligible catalog product. Large storage anchors to a wall; " +
    "wall items attach to a wall plane; ceiling fixtures attach to the ceiling; tables preserve chair pull-out clearance; " +
    "rugs center on a furniture zone. Never block doors, windows, closets, vents, or circulation. For a play room preserve " +
    "separate play, wall-storage, reading/lounge, and activity zones with an open center. Use fewer products rather than crowding. " +
    "Coordinates are normalized top-down room-plan coordinates from 0 to 1. x/y are footprint top-left. " +
    "Return strict JSON only with this shape: " +
    '{"roomSummary":{"floorAreaSqFt":number|null,"boundaryDescription":string,"walls":[string],' +
    '"usableWallSpace":[string],"usableFloorSpace":[string],"circulationPaths":[{"x":number,"y":number,"width":number,"depth":number}],' +
    '"focalWalls":[string],"features":[{"id":string,"type":"wall|corner|door|window|closet|built-in|vent|focal-wall|other",' +
    '"label":string,"wallId":string|null,"x":number,"y":number,"width":number,"depth":number}]},' +
    '"placements":[{"productId":string,"intendedZone":string,"surface":"floor|wall|ceiling","wallId":string|null,' +
    '"x":number,"y":number,"width":number,"depth":number,"orientation":"front-facing|left-facing|right-facing|diagonal",' +
    '"frontClearanceIn":number,"sideClearanceIn":number,"mainWalkwayIn":number,"reason":string}]}. ' +
    `Room type: ${roomType}. Known dimensions: ${JSON.stringify(roomDimensions ?? null)}. ` +
    `Catalog facts: ${JSON.stringify(productFacts)}. Products marked precisionPlacementAllowed:false must not appear in placements.`;

  let lastError: unknown = new RoomLayoutPlanningError("No room planner returned a result");
  if (token) {
    for (let attempt = 1; attempt <= PLANNER_ATTEMPTS; attempt += 1) {
      const response = await fetch(PLANNER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Prefer: "wait=30",
        },
        body: JSON.stringify({
          input: {
            messages: [
              { role: "system", content: prompt },
              {
                role: "user",
                content: [
                  { type: "image_url", image_url: { url: sourceUrl } },
                  {
                    type: "text",
                    text: "Analyze this exact room photograph and return the requested strict JSON room layout plan only.",
                  },
                ],
              },
            ],
            max_tokens: 1800,
          },
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (response.status === 429 && attempt < PLANNER_ATTEMPTS) {
        log.info({ attempt }, "Room layout planner rate-limited; waiting before serialized retry");
        await new Promise((resolve) => setTimeout(resolve, 12_000));
        continue;
      }
      if (!response.ok) {
        lastError = new RoomLayoutPlanningError(`Replicate room planner unavailable (${response.status})`);
        break;
      }
      try {
        const prediction = await response.json() as Record<string, unknown>;
        const raw = prediction.status === "succeeded"
          ? (Array.isArray(prediction.output) ? prediction.output.join("") : String(prediction.output ?? ""))
          : await waitForPlanner(prediction, token);
        const plan = validateRoomLayoutPlan(extractJson(raw), products, roomDimensions);
        log.info({
          provider: "replicate-llama-scout",
          attempt,
          placed: plan.placements.length,
          omitted: plan.omittedProducts.length,
        }, "Validated professional room layout plan");
        return plan;
      } catch (error) {
        lastError = error;
        log.info({ attempt, err: String(error) }, "Replicate room layout plan was unusable");
        if (attempt < PLANNER_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, 12_000));
        }
      }
    }
  }

  if (openAiToken && openAiBaseUrl) {
    log.info({ replicateError: String(lastError) }, "Trying backup structured room-layout vision provider");
    const response = await fetch(`${openAiBaseUrl.replace(/\/$/, "")}/chat/completions`, {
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
              { type: "image_url", image_url: { url: sourceUrl, detail: "high" } },
            ],
          },
        ],
        response_format: { type: "json_object" },
        max_completion_tokens: 3000,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) {
      throw new RoomLayoutPlanningError(`Backup room planner unavailable (${response.status}); ${String(lastError)}`);
    }
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = payload.choices?.[0]?.message?.content ?? "";
    const plan = validateRoomLayoutPlan(extractJson(raw), products, roomDimensions);
    log.info({
      provider: "replit-openai-gpt-5.4-mini",
      placed: plan.placements.length,
      omitted: plan.omittedProducts.length,
    }, "Validated professional room layout plan");
    return plan;
  }
  throw lastError;
}

export function placementInstruction(plan: RoomLayoutPlan, productId: string): string {
  const placement = plan.placements.find((candidate) => candidate.productId === productId);
  if (!placement) throw new RoomLayoutPlanningError(`No validated placement for product ${productId}`);
  const wall = placement.wallId ? ` anchored to ${placement.wallId}` : "";
  return (
    `MANDATORY PLACEMENT: put this product in the "${placement.intendedZone}" zone on the ${placement.surface}${wall}, ` +
    `at normalized top-down position x=${placement.x.toFixed(3)}, y=${placement.y.toFixed(3)}, occupying ` +
    `width=${placement.width.toFixed(3)} and depth=${placement.depth.toFixed(3)}, oriented ${placement.orientation}. ` +
    `Use its true ${placement.widthIn}"W × ${placement.depthIn}"D × ${placement.heightIn}"H dimensions. Preserve at least ` +
    `${placement.frontClearanceIn}" front clearance, ${placement.sideClearanceIn}" side clearance, and a ` +
    `${placement.mainWalkwayIn}" main walkway. Reason: ${placement.reason} Do not relocate it to another zone. `
  );
}

export function describeRoomLayout(plan: RoomLayoutPlan): string {
  const placed = plan.placements.map((item) => item.productName).join(", ");
  const omitted = plan.omittedProducts.map((item) => item.productName).join(", ");
  return (
    `MANDATORY ROOM LAYOUT PLAN: ${plan.roomSummary.boundaryDescription} ` +
    `Walls: ${plan.roomSummary.walls.join(", ")}. Usable floor: ${plan.roomSummary.usableFloorSpace.join("; ")}. ` +
    `Focal walls: ${plan.roomSummary.focalWalls.join(", ") || "none identified"}. ` +
    `Preserve all ${plan.roomSummary.circulationPaths.length} identified circulation paths and every door, window, ` +
    `closet, built-in, and vent clearance. Follow each product's planned zone exactly; perspective may adjust appearance ` +
    `but not zone, mounting surface, orientation, or functional relationship. ` +
    `Render only these validated products: ${placed}. ` +
    (omitted ? `Do not render these omitted products: ${omitted}. ` : "") +
    `Never add duplicates or random furniture.`
  );
}