import {
  loadRoomRulesGuidance,
  MOODS,
  EARTHY_MODERN_STYLE_ID,
  type PipelineLogger,
  type RoomDimensions,
} from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import {
  annotateScoutPrediction,
  runScoutPrediction,
  ScoutPredictionError,
  type ScoutPredictionContext,
} from "./scoutPrediction.js";

const PROGRAM_ATTEMPTS = 2;
const RETRY_DELAY_MS = 12_000;

export const ROOM_PROGRAM_ROLE_INTENTS = [
  "preserve_existing_function",
  "catalog_opportunity",
  "optional_catalog_upgrade",
] as const;

export type RoomProgramRoleIntent = (typeof ROOM_PROGRAM_ROLE_INTENTS)[number];

export const ROOM_PROGRAM_MATERIAL_VALUES = [
  "parchment", "bone", "mushroom", "clay", "flax", "bark", "warm taupe", "camel",
  "espresso", "charcoal", "rust", "ochre", "moss", "deep blue", "walnut", "warm oak",
  "honed stone", "travertine", "ceramic", "linen", "wool", "plaster-like finishes",
  "glass", "aged brass", "bronze", "blackened steel",
] as const;

export interface RoomProgramRole {
  id: string;
  label: string;
  priority: 1 | 2 | 3;
  rationale: string;
  matchTerms: string[];
  materialBrief: string;
  placementIntent: string;
  /** Required for newly generated programs; optional only for persisted V1 compatibility. */
  roleIntent?: RoomProgramRoleIntent;
  targetFootprintIn?: { maxWidth: number; maxDepth: number };
}

export interface RoomProgram {
  version: 1;
  styleId?: string;
  moodId: string;
  paletteAnchors: {
    floorTone: string;
    wallTreatment: string;
    dominantWood: string;
    metalFinish: string;
    accentColor: string;
    groundingValue: string;
  };
  materialStory: string[];
  roles: RoomProgramRole[];
  maxPieces: number;
  compositionNotes: string;
  excluded: Array<{ role: string; reason: string }>;
}

const ROLE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "id", "label", "priority", "rationale", "matchTerms",
    "materialBrief", "placementIntent", "roleIntent", "targetFootprintIn",
  ],
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    priority: { type: "integer", enum: [1, 2, 3] },
    rationale: { type: "string" },
    matchTerms: { type: "array", items: { type: "string" } },
    materialBrief: { type: ["string", "null"] },
    placementIntent: { type: ["string", "null"] },
    roleIntent: { type: "string", enum: ROOM_PROGRAM_ROLE_INTENTS },
    targetFootprintIn: {
      type: ["object", "null"],
      additionalProperties: false,
      required: ["maxWidth", "maxDepth"],
      properties: {
        maxWidth: { type: "number", exclusiveMinimum: 0 },
        maxDepth: { type: "number", exclusiveMinimum: 0 },
      },
    },
  },
} as const;

export const ROOM_PROGRAM_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "version", "styleId", "moodId", "paletteAnchors", "materialStory",
    "roles", "maxPieces", "compositionNotes", "excluded",
  ],
  properties: {
    version: { type: "integer", enum: [1] },
    styleId: { type: ["string", "null"] },
    moodId: { type: "string" },
    paletteAnchors: {
      type: "object",
      additionalProperties: false,
      required: [
        "floorTone", "wallTreatment", "dominantWood", "metalFinish",
        "accentColor", "groundingValue",
      ],
      properties: {
        floorTone: { type: "string" },
        wallTreatment: { type: "string" },
        dominantWood: { type: "string" },
        metalFinish: { type: "string" },
        accentColor: { type: "string" },
        groundingValue: { type: "string" },
      },
    },
    materialStory: {
      type: "array",
      minItems: 3,
      maxItems: 5,
      items: { type: "string", enum: ROOM_PROGRAM_MATERIAL_VALUES },
    },
    roles: { type: "array", minItems: 3, maxItems: 12, items: ROLE_SCHEMA },
    maxPieces: { type: "integer", minimum: 3, maximum: 8 },
    compositionNotes: { type: "string" },
    excluded: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["role", "reason"],
        properties: {
          role: { type: "string" },
          reason: { type: "string" },
        },
      },
    },
  },
} as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Room program ${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, max = 500): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Room program ${field} must be a non-empty string`);
  }
  return value.trim().slice(0, max);
}

function list(value: unknown, field: string, min: number, max: number): string[] {
  if (!Array.isArray(value) || value.length < min) {
    throw new Error(`Room program ${field} must contain at least ${min} entries`);
  }
  return value.slice(0, max).map((entry, index) => text(entry, `${field}[${index}]`, 160));
}

function positive(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`Room program ${field} must be positive`);
  }
  return value;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function roomProgramMaxPieces(
  analysis: RoomAnalysis,
  dimensions?: RoomDimensions,
): number {
  if (dimensions?.widthFt && dimensions.lengthFt) {
    return clamp(Math.round((dimensions.widthFt * dimensions.lengthFt) / 30), 3, 8);
  }
  return clamp(Math.round(analysis.capacity.recommendedPieceCount.max), 3, 8);
}

function normalizedMaterial(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function materialBelongsToStyle(material: string): boolean {
  const normalized = normalizedMaterial(material);
  return ROOM_PROGRAM_MATERIAL_VALUES.some((candidate) =>
    normalized === normalizedMaterial(candidate));
}

function fixedFloorTone(analysis: RoomAnalysis): string {
  const floor = analysis.fixedElements.flooring;
  return `${floor.value} ${floor.tone} ${floor.material}: ${floor.description}`;
}

function roleMatchesFunctionCriticalItem(
  role: Pick<RoomProgramRole, "id" | "label" | "matchTerms">,
  criticalItems: string[],
): boolean {
  const roleText = normalizedMaterial(`${role.id} ${role.label} ${role.matchTerms.join(" ")}`);
  const groups = [
    ["desk", "work surface", "workstation", "writing table", "work table"],
    ["task chair", "desk chair", "office chair", "work chair"],
    ["desk lamp", "task lamp", "task light", "work light"],
    ["monitor", "computer", "screen"],
    ["bed", "mattress", "headboard"],
    ["dining table"],
    ["sofa", "sectional", "loveseat"],
  ];
  return criticalItems.some((item) => {
    const itemText = normalizedMaterial(item);
    return groups.some((group) =>
      group.some((term) => roleText.includes(term)) &&
      group.some((term) => itemText.includes(term)));
  });
}

function validateFootprint(
  role: Pick<RoomProgramRole, "id" | "label" | "matchTerms">,
  maxWidth: number,
  maxDepth: number,
): void {
  const roleText = normalizedMaterial(`${role.id} ${role.label} ${role.matchTerms.join(" ")}`);
  const ranges: Array<{ pattern: RegExp; minWidth: number; minDepth: number; example: string }> = [
    { pattern: /\b(desk|work table|writing table)\b/, minWidth: 30, minDepth: 16, example: "Example desk: 48–72 width, 24–36 depth." },
    { pattern: /\b(sofa|sectional|loveseat)\b/, minWidth: 42, minDepth: 24, example: "Example sofa: 60–100 width, 30–45 depth." },
    { pattern: /\b(dining table)\b/, minWidth: 30, minDepth: 24, example: "Example dining table: 36–96 width, 30–48 depth." },
    { pattern: /\b(bed|mattress|headboard)\b/, minWidth: 30, minDepth: 60, example: "Example bed: 38–80 width, 75–84 depth." },
    { pattern: /\b(chair|seating|stool|bench)\b/, minWidth: 14, minDepth: 14, example: "Example chair: 18–36 width, 18–40 depth." },
    { pattern: /\b(console|credenza|sideboard|cabinet|bookcase|dresser)\b/, minWidth: 18, minDepth: 8, example: "Example console: 30–84 width, 10–22 depth." },
  ];
  const range = ranges.find((candidate) => candidate.pattern.test(roleText));
  if (maxWidth > 240 || maxDepth > 144 ||
    (range && (maxWidth < range.minWidth || maxDepth < range.minDepth))) {
    throw new Error(
      `Room program targetFootprintIn values must be literal inches. ${range?.example ?? "Do not return feet."}`,
    );
  }
}

function normalizeRole(
  value: unknown,
  index: number,
  analysis: RoomAnalysis,
  freshCatalogFurnishing = false,
): RoomProgramRole {
  const role = object(value, `roles[${index}]`);
  if (![1, 2, 3].includes(Number(role.priority))) {
    throw new Error(`Room program roles[${index}].priority is invalid`);
  }
  const footprint = role.targetFootprintIn === undefined || role.targetFootprintIn === null
    ? undefined
    : object(role.targetFootprintIn, `roles[${index}].targetFootprintIn`);
  const suppliedIntent = role.roleIntent === undefined
    ? "catalog_opportunity"
    : String(role.roleIntent);
  if (!ROOM_PROGRAM_ROLE_INTENTS.includes(suppliedIntent as RoomProgramRoleIntent)) {
    throw new Error(`Room program roles[${index}].roleIntent is invalid`);
  }
  const normalizedRole = {
    id: text(role.id, `roles[${index}].id`, 80)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, ""),
    label: text(role.label, `roles[${index}].label`, 120),
    priority: Number(role.priority) as 1 | 2 | 3,
    rationale: text(role.rationale, `roles[${index}].rationale`),
    matchTerms: list(role.matchTerms, `roles[${index}].matchTerms`, 0, 16)
      .map((term) => term.toLowerCase()),
    materialBrief: typeof role.materialBrief === "string"
      ? role.materialBrief.trim().slice(0, 500)
      : "",
    placementIntent: typeof role.placementIntent === "string"
      ? role.placementIntent.trim().slice(0, 500)
      : "",
    ...(footprint
      ? {
          targetFootprintIn: {
            maxWidth: positive(footprint.maxWidth, `roles[${index}].targetFootprintIn.maxWidth`),
            maxDepth: positive(footprint.maxDepth, `roles[${index}].targetFootprintIn.maxDepth`),
          },
        }
      : {}),
  };
  const criticalItems = analysis.functionCriticalItems ?? [];
  const overlapsRequiredFunction = roleMatchesFunctionCriticalItem(normalizedRole, criticalItems);
  const materiallyImprovesDesign =
    /\bmaterial(?:ly)?\b[^.]{0,80}\b(?:design|aesthetic|visual)\b|\b(?:design|aesthetic|visual coherence)\b[^.]{0,80}\b(?:improv|upgrade|strengthen)/i
      .test(normalizedRole.rationale);
  const roleIntent: RoomProgramRoleIntent =
    freshCatalogFurnishing
      ? "catalog_opportunity"
      : overlapsRequiredFunction &&
      (suppliedIntent !== "optional_catalog_upgrade" || !materiallyImprovesDesign)
      ? "preserve_existing_function"
      : suppliedIntent as RoomProgramRoleIntent;
  if (roleIntent !== "preserve_existing_function" && normalizedRole.matchTerms.length === 0) {
    throw new Error(`Room program roles[${index}].matchTerms must contain at least 1 entry for catalog matching`);
  }
  if (roleIntent !== "preserve_existing_function" && !normalizedRole.materialBrief) {
    throw new Error(`Room program roles[${index}].materialBrief must be non-empty for catalog matching`);
  }
  if (roleIntent !== "preserve_existing_function" && !normalizedRole.placementIntent) {
    throw new Error(`Room program roles[${index}].placementIntent must be non-empty for catalog matching`);
  }
  if (normalizedRole.targetFootprintIn) {
    validateFootprint(
      normalizedRole,
      normalizedRole.targetFootprintIn.maxWidth,
      normalizedRole.targetFootprintIn.maxDepth,
    );
  }
  return {
    ...normalizedRole,
    materialBrief: normalizedRole.materialBrief || "retain existing material",
    placementIntent:
      normalizedRole.placementIntent || "retain existing placement and function",
    roleIntent,
  };
}

function validateGroundedProgramClaims(
  root: Record<string, unknown>,
  roles: RoomProgramRole[],
  analysis: RoomAnalysis,
): void {
  const anchors = object(root.paletteAnchors, "paletteAnchors");
  const excluded = Array.isArray(root.excluded) ? root.excluded : [];
  const claimText = [
    root.compositionNotes,
    anchors.wallTreatment,
    ...roles.flatMap((role) => [role.rationale, role.placementIntent]),
    ...excluded.flatMap((entry) => {
      const value = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
      return [value.role, value.reason];
    }),
  ].filter((value): value is string => typeof value === "string").join(" ");
  if (analysis.openings.windows.length === 0 && /\b(window|windowsill|fenestration)\b/i.test(claimText)) {
    throw new Error("Room program references a window, but the source analysis has no windows");
  }
  if (analysis.openings.doors.length === 0 && /\bdoor(?:way)?\b/i.test(claimText)) {
    throw new Error("Room program references a door, but the source analysis has no doors");
  }
  if (analysis.estimatedCeilingHeightFt >= 9.5 &&
    (/\b(?:low|short|compressed)\s+ceilings?\b/i.test(claimText) ||
      /\bceilings?\s+(?:is|are|feels?|reads?)\s+(?:low|short|compressed)\b/i.test(claimText))) {
    throw new Error("Room program calls the grounded 10 ft ceiling low");
  }
  const architecture = [
    analysis.fixedElements.wallFinish.color,
    analysis.fixedElements.trimAndMillwork,
    ...analysis.fixedElements.builtIns,
    ...analysis.fixedElements.permanentFeatures,
  ].join(" ");
  if (/\b(teal|green)\b/i.test(architecture) &&
    /\b(?:no|avoid|remove|replace|repaint)\b[^.]{0,80}\b(?:teal|green)\b[^.]{0,40}\b(?:panel|paneling|wall)\b/i.test(claimText)) {
    throw new Error("Room program style negatives contradict preserved teal/green wall paneling");
  }
  const floor = `${analysis.fixedElements.flooring.material} ${analysis.fixedElements.flooring.description}`;
  if (/\b(carpet|carpeted)\b/i.test(floor) && excluded.some((entry) => {
    const value = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    return /\b(rug|runner)\b/i.test(String(value.role ?? "")) &&
      /\b(carpet|carpeted)\b/i.test(String(value.reason ?? ""));
  })) {
    throw new Error("Room program cannot exclude an area rug solely because permanent carpet exists");
  }
}

export function validateRoomProgram(
  value: unknown,
  analysis: RoomAnalysis,
  styleId: string | undefined,
  moodId: string,
  dimensions?: RoomDimensions,
  freshCatalogFurnishing = false,
): RoomProgram {
  const root = object(value, "root");
  if (root.version !== 1) throw new Error("Room program version must be 1");
  if (!MOODS[moodId]) throw new Error(`Unknown room program mood "${moodId}"`);
  const anchors = object(root.paletteAnchors, "paletteAnchors");
  const materialStory = list(root.materialStory, "materialStory", 3, 5);
  if (materialStory.some((material) => !materialBelongsToStyle(material))) {
    throw new Error("Room program materialStory must use the current Earthy Modern palette and materials");
  }
  const accentColor = text(anchors.accentColor, "paletteAnchors.accentColor", 100);
  if (/^(beige|cream|ivory|white|gray|grey|greige|taupe|neutral)$/i.test(accentColor)) {
    throw new Error("Room program accentColor must provide saturated earth contrast");
  }
  const groundingValue = text(anchors.groundingValue, "paletteAnchors.groundingValue", 100);
  if (/^(white|cream|ivory|pale|light|beige)$/i.test(groundingValue)) {
    throw new Error("Room program groundingValue must be a dark value");
  }
  if (!Array.isArray(root.roles) || root.roles.length < 3) {
    throw new Error("Room program roles must contain at least three room-derived roles");
  }
  const roles = root.roles.map((role, index) =>
    normalizeRole(role, index, analysis, freshCatalogFurnishing));
  validateGroundedProgramClaims(root, roles, analysis);
  const unique = roles.filter((role, index) =>
    role.id && roles.findIndex((candidate) => candidate.id === role.id) === index);
  if (unique.length < 3) throw new Error("Room program roles must have unique IDs");
  unique.sort((a, b) => a.priority - b.priority);
  const maxPieces = roomProgramMaxPieces(analysis, dimensions);
  const preservedRoles = unique.filter((role) => role.roleIntent === "preserve_existing_function");
  const shoppingRoles = unique.filter((role) => role.roleIntent !== "preserve_existing_function");
  const included = [...preservedRoles, ...shoppingRoles.slice(0, maxPieces)]
    .sort((a, b) => a.priority - b.priority);
  const truncated = shoppingRoles.slice(maxPieces);
  const rawExcluded = Array.isArray(root.excluded)
    ? root.excluded.map((entry, index) => {
        const excluded = object(entry, `excluded[${index}]`);
        return {
          role: text(excluded.role, `excluded[${index}].role`, 120),
          reason: text(excluded.reason, `excluded[${index}].reason`),
        };
      })
    : [];
  return {
    version: 1,
    styleId: EARTHY_MODERN_STYLE_ID,
    moodId,
    paletteAnchors: {
      // The observed floor is immutable context; never trust a freely chosen model value here.
      floorTone: fixedFloorTone(analysis),
      wallTreatment: freshCatalogFurnishing
        ? `Preserve the observed ${analysis.fixedElements.wallFinish.color} ${analysis.fixedElements.wallFinish.value} ${analysis.fixedElements.wallFinish.undertone} wall finish unchanged.`
        : text(anchors.wallTreatment, "paletteAnchors.wallTreatment", 160),
      dominantWood: text(anchors.dominantWood, "paletteAnchors.dominantWood", 100),
      metalFinish: text(anchors.metalFinish, "paletteAnchors.metalFinish", 100),
      accentColor,
      groundingValue,
    },
    materialStory,
    roles: included,
    maxPieces,
    compositionNotes: text(root.compositionNotes, "compositionNotes"),
    excluded: [
      ...rawExcluded,
      ...truncated.map((role) => ({
        role: role.label,
        reason: `Excluded because the room capacity is limited to ${maxPieces} movable pieces.`,
      })),
    ],
  };
}

export function parseRoomProgramResponse(
  raw: string,
  analysis: RoomAnalysis,
  styleId: string | undefined,
  moodId: string,
  dimensions?: RoomDimensions,
  freshCatalogFurnishing = false,
): RoomProgram {
  const trimmed = raw.trim();
  if (/my name is meta ai/i.test(trimmed)) {
    throw new Error("Room program provider returned its canned identity response");
  }
  const json = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return validateRoomProgram(
    JSON.parse(json), analysis, styleId, moodId, dimensions, freshCatalogFurnishing,
  );
}

function joinedOutput(output: unknown): string {
  if (Array.isArray(output)) {
    return output.map((chunk) =>
      typeof chunk === "string"
        ? chunk
        : chunk && typeof chunk === "object" && typeof (chunk as { text?: unknown }).text === "string"
          ? String((chunk as { text: string }).text)
          : "",
    ).join("");
  }
  return typeof output === "string" ? output : "";
}

function programPrompt(
  analysis: RoomAnalysis,
  selectedRoomType: string,
  styleId: string | undefined,
  moodId: string,
  dimensions?: RoomDimensions,
  freshCatalogFurnishing = false,
): string {
  const rules = loadRoomRulesGuidance();
  const measuredArea = dimensions?.widthFt && dimensions.lengthFt
    ? dimensions.widthFt * dimensions.lengthFt
    : null;
  const maxPieces = roomProgramMaxPieces(analysis, dimensions);
  const architectureText = [
    analysis.fixedElements.wallFinish.color,
    analysis.fixedElements.trimAndMillwork,
    ...analysis.fixedElements.builtIns,
    ...analysis.fixedElements.permanentFeatures,
  ].join(" ");
  const applicableStyleAvoid = rules.styleAvoid.filter((avoid) =>
    !(/\b(teal|green)\b/i.test(architectureText) &&
      /\b(teal|green)\b.*\b(panel|paneling|wall)\b/i.test(avoid)));
  return (
    "You are North + Neighbor's senior residential interior designer. Produce a room-specific design program before " +
    "catalog matching. " +
    (freshCatalogFurnishing
      ? "Treat the source photograph as authority for camera pose/framing, fixed architecture, openings, layout, floor, and fixed finishes only. All photographed movable furniture and decor will be removed. Plan an empty-room furnishing using catalog products only; do not preserve existing movable function, infer furniture palette anchors from the photograph, or invent non-catalog fillers. "
      : "Given what already exists and must remain functional, identify only additional or replacement catalog furniture that would materially improve this exact room; do not use a generic room-type furnishing checklist. ") +
    (freshCatalogFurnishing
      ? "Every role must be a new empty-room catalog furnishing opportunity with roleIntent catalog_opportunity. Do not declare preserve_existing_function or use photographed movable objects as function, palette, or placement anchors. Every role must include concrete catalog match terms, a material brief, and placement intent. "
      : "Every role must declare roleIntent. Existing functionCriticalItems default to preserve_existing_function and must not " +
        "become shopping roles. Use optional_catalog_upgrade only when replacement materially improves the design, and explain " +
        "that improvement in the rationale. Use catalog_opportunity for genuinely additive furniture. Preservation roles may " +
        "return an empty matchTerms array and null targetFootprintIn because they never enter catalog matching; catalog opportunities " +
        "and optional upgrades must return concrete match terms. " +
        "Preservation roles may use 'retain existing material' for materialBrief because no catalog material is being matched. ") +
    "do not target a fixed count of six. Roles must be ordered by priority, with 1 as hero/must-exist, 2 as supporting, " +
    "and 3 only when capacity allows. Return more candidate roles than capacity when useful; the server will truncate " +
    "them and diagnose exclusions. Give each role concrete catalog match terms, a material brief, placement intent, and " +
    "a conservative maximum footprint when useful. targetFootprintIn values are literal inches, never feet; for example, " +
    "a desk is commonly 48–72 inches wide and 24–36 inches deep. Preserve openings, focal wall, fixed elements, and circulation. " +
    `The source has ${analysis.openings.windows.length} windows, ${analysis.openings.doors.length} doors, and an estimated ` +
    `${analysis.estimatedCeilingHeightFt} ft ceiling. Never invent an opening or contradict the ceiling height. ` +
    "Permanent flooring preservation does not prohibit a removable area rug; exclude a rug only for a room-specific fit or design reason. " +
    `The final maxPieces is ${maxPieces}; ${measuredArea
      ? `the authoritative measured floor area is ${measuredArea} sq ft and overrides the vision estimate`
      : `use the analysis capacity; its floor area is only a visual estimate`}. ` +
    `The floor anchor must remain ${fixedFloorTone(analysis)}. ` +
    (freshCatalogFurnishing
      ? `Preserve the observed ${analysis.fixedElements.wallFinish.color} ${analysis.fixedElements.wallFinish.value} ` +
        `${analysis.fixedElements.wallFinish.undertone} wall treatment unchanged; all fixed finishes are locked. `
      : `Wall treatment must either keep the observed ${analysis.fixedElements.wallFinish.color} ` +
        `${analysis.fixedElements.wallFinish.value} ${analysis.fixedElements.wallFinish.undertone} wall or name one specific compatible repaint color. `) +
    "Require one saturated earth accent and one dark grounding value so the result cannot become all-neutral beige. " +
    "Honor anti-sameness: do not default every room to olive, greige, brass, vintage rugs, linen curtains, or muted " +
    "landscapes. Choose art only when this room needs it and rotate among botanicals, abstracts, architectural drawings, " +
    "photography, antique sketches, textile art, landscapes, sculpture, and intentional negative space. " +
    `House style: ${rules.houseStyle} Visual standard: ${rules.visualQuality} Avoid: ${rules.avoidList} ` +
    `Earthy Modern: ${rules.designThesis} Allowed materialStory values must be drawn only from this exact ` +
      `Palette and materials list: ${JSON.stringify(ROOM_PROGRAM_MATERIAL_VALUES)}. Forms: ${rules.forms.join(", ")}. Avoid: ${applicableStyleAvoid.join(", ")}. ` +
    `Mood ${MOODS[moodId]?.label ?? moodId}: ${MOODS[moodId]?.direction ?? rules.moodFragment} ` +
    `Selected room type: ${selectedRoomType}. Source analysis: ${JSON.stringify(analysis)}. ` +
    `Provided measurements: ${JSON.stringify(dimensions ?? null)}. ` +
    "Return strict JSON only, matching this schema exactly: " +
    JSON.stringify(ROOM_PROGRAM_JSON_SCHEMA)
  );
}

async function generateProgramOnce(
  analysis: RoomAnalysis,
  selectedRoomType: string,
  styleId: string | undefined,
  moodId: string,
  dimensions: RoomDimensions | undefined,
  log: PipelineLogger,
  predictionContext?: ScoutPredictionContext,
  freshCatalogFurnishing = false,
): Promise<RoomProgram> {
  const replicateToken = process.env.REPLICATE_API_TOKEN;
  const managedToken = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const managedBaseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  const prompt = programPrompt(
    analysis, selectedRoomType, styleId, moodId, dimensions, freshCatalogFurnishing,
  );
  let lastError: unknown = new Error("No room program provider is configured");

  if (replicateToken) {
    for (let attempt = 1; attempt <= PROGRAM_ATTEMPTS; attempt += 1) {
      const input = {
        system_prompt:
          "You are North + Neighbor's deterministic room-program planning API. Return valid JSON only.",
        prompt: `${prompt}\nReturn the strict JSON room program only.`,
        temperature: 0,
        top_p: 1,
        max_tokens: 2200,
      };
      try {
        const result = await runScoutPrediction({
          stage: "room-program",
          attempt,
          input,
          token: replicateToken,
          context: predictionContext ?? { log },
        });
        const raw = joinedOutput(result.output);
        return parseRoomProgramResponse(
          raw, analysis, styleId, moodId, dimensions, freshCatalogFurnishing,
        );
      } catch (error) {
        lastError = error;
        await annotateScoutPrediction(
          predictionContext,
          "room-program",
          attempt,
          input,
          { retryReason: attempt < PROGRAM_ATTEMPTS ? String(error) : undefined },
        );
        log.info({ attempt, err: String(error) }, "Replicate room program was unusable");
        if (error instanceof ScoutPredictionError && !error.retryable) {
          throw error;
        }
        if (attempt < PROGRAM_ATTEMPTS) await sleep(RETRY_DELAY_MS);
      }
    }
  }

  if (managedToken && managedBaseUrl) {
    if (replicateToken) {
      const input = {
        system_prompt:
          "You are North + Neighbor's deterministic room-program planning API. Return valid JSON only.",
        prompt: `${prompt}\nReturn the strict JSON room program only.`,
        temperature: 0,
        top_p: 1,
        max_tokens: 2200,
      };
      await annotateScoutPrediction(
        predictionContext,
        "room-program",
        PROGRAM_ATTEMPTS,
        input,
        { fallbackReason: String(lastError) },
      );
    }
    log.info({ replicateError: String(lastError) }, "Trying backup structured room-program provider");
    const response = await fetch(`${managedBaseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${managedToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-5.4-mini",
        messages: [
          { role: "system", content: prompt },
          { role: "user", content: "Return the strict JSON room program only." },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: "room_program", strict: true, schema: ROOM_PROGRAM_JSON_SCHEMA },
        },
        max_completion_tokens: 3500,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) throw new Error(`Backup room program unavailable (${response.status})`);
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    return parseRoomProgramResponse(
      joinedOutput(payload.choices?.[0]?.message?.content),
      analysis,
      styleId,
      moodId,
      dimensions,
      freshCatalogFurnishing,
    );
  }
  throw lastError;
}

/**
 * Generate one immutable room program from the source analysis. This remains
 * fail-soft so provider downtime falls back to the established static plan.
 */
export async function generateRoomProgram(
  analysis: RoomAnalysis | null,
  selectedRoomType: string,
  styleId: string | undefined,
  moodId: string,
  dimensions: RoomDimensions | undefined,
  log: PipelineLogger,
  predictionContext?: ScoutPredictionContext,
  freshCatalogFurnishing = false,
): Promise<RoomProgram | null> {
  if (!analysis) return null;
  try {
    const program = await generateProgramOnce(
      analysis,
      selectedRoomType,
      styleId,
      moodId,
      dimensions,
      log,
      predictionContext,
      freshCatalogFurnishing,
    );
    log.info({ selectedRoomType, roomProgram: program }, "Completed immutable room design program");
    return program;
  } catch (error) {
    log.info(
      { selectedRoomType, err: String(error) },
      "Room program unavailable; using the established static furnishing fallback",
    );
    return null;
  }
}

export function describeRoomProgram(program: RoomProgram): string {
  const anchors = program.paletteAnchors;
  return (
    `ROOM DESIGN PROGRAM: max ${program.maxPieces} movable pieces. Palette anchors: floor ${anchors.floorTone}; ` +
    `walls ${anchors.wallTreatment}; dominant wood ${anchors.dominantWood}; metal ${anchors.metalFinish}; required ` +
    `accent ${anchors.accentColor}; required dark grounding value ${anchors.groundingValue}. Material story: ` +
    `${program.materialStory.join(", ")}. Composition: ${program.compositionNotes} Roles: ` +
    program.roles.map((role) =>
      `${role.label} (${role.roleIntent ?? "legacy_catalog_opportunity"}; priority ${role.priority}; ${role.materialBrief}; place ${role.placementIntent})`,
    ).join("; ") +
    (program.excluded.length
      ? `. Deliberately excluded: ${program.excluded.map((item) => `${item.role} — ${item.reason}`).join("; ")}`
      : "")
  );
}