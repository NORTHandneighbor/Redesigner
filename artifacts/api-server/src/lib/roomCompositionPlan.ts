import {
  EARTHY_MODERN_STYLE_ID,
  loadRoomRulesGuidance,
  type CatalogPromptItem,
  type PipelineLogger,
} from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import type { RoomLayoutPlan } from "./roomLayoutPlan.js";
import type { RoomProgram } from "./roomProgram.js";
import {
  annotateScoutPrediction,
  runScoutPrediction,
  ScoutPredictionError,
  type ScoutPredictionContext,
} from "./scoutPrediction.js";

const COMPOSITION_ATTEMPTS = 2;
const FILLER_CATEGORIES = [
  "rug",
  "plant",
  "art",
  "books",
  "ceramic",
  "basket",
  "textile",
  "small_lighting",
  "desk_accessory",
  "floating_shelf",
  "generic_soft_seating",
] as const;
const PRIORITIES = ["low", "medium", "high"] as const;
const PRESERVATION_MODES = ["exact", "functional", "optional"] as const;
const COMPOSITION_ROLES = [
  "hero",
  "primary_support",
  "secondary_support",
  "background_anchor",
  "accent",
] as const;
const COMPOSITION_NEED_STATUSES = ["resolved", "unresolved", "not_needed"] as const;
const VISUAL_LAYERS = ["foreground", "midground", "background"] as const;
const VISUAL_ASSIGNMENT_ROLES = [
  "hero",
  "grounding",
  "softness",
  "vertical_balance",
  "background_anchor",
  "focal_accent",
  "support",
] as const;

export type DesignerFillerCategory = (typeof FILLER_CATEGORIES)[number];
export type PreservationMode = (typeof PRESERVATION_MODES)[number];
export type CompositionRole = (typeof COMPOSITION_ROLES)[number];
export type CompositionNeedStatus = (typeof COMPOSITION_NEED_STATUSES)[number];
export type VisualLayer = (typeof VISUAL_LAYERS)[number];
export type VisualAssignmentRole = (typeof VISUAL_ASSIGNMENT_ROLES)[number];
export type CompositionPlannerProvider = "scout" | "managed";

export interface DesignerFiller {
  category: DesignerFillerCategory;
  purpose: string;
  placement: string;
  visualPriority: (typeof PRIORITIES)[number];
  shoppable: false;
  state: "assigned" | "discarded";
}

export interface MaterialApplication {
  targetObjectIds: string[];
  target: string;
  material: string;
  purpose: string;
}

export interface PracticalLightingApplication {
  sourceObjectId: string;
  source: string;
  purpose: string;
}

export type CompositionDisposition = "assigned" | "subordinate" | "not_visually_relevant";
export type AssignmentRequirement = "required" | "optional";

export interface ObjectDisposition {
  objectId: string;
  assignmentRequirement: AssignmentRequirement;
  disposition: CompositionDisposition;
  rationale: string;
}

export interface CompositionObjectRef {
  objectId: string;
  label: string;
  kind: "catalog" | "preserved" | "filler" | "architecture";
  assignmentRequirement: AssignmentRequirement;
}

export interface CompositionRoleAssignment {
  item: string;
  sourceKind: "catalog_product" | "preserved_object" | "designer_filler";
  role: CompositionRole;
}

export interface VisualAssignment {
  objectId: string;
  layer: VisualLayer;
  compositionRoles: VisualAssignmentRole[];
  rationale: string;
}

export interface CompositionNeed {
  status: CompositionNeedStatus;
  evidenceObjectIds: string[];
}

export interface CompositionNeeds {
  foregroundGrounding: CompositionNeed;
  softness: CompositionNeed;
  verticalBalance: CompositionNeed;
  wallBalance: CompositionNeed;
  practicalLighting: CompositionNeed;
  materialRepetition: CompositionNeed;
}

export interface CatalogProductRequirement {
  kind: "catalog-product";
  id: string;
  label: string;
  productId: string;
  productName: string;
  placementId: string;
  shoppable: true;
}

export interface DesignerFillerRequirement {
  kind: "designer-filler";
  id: string;
  label: string;
  filler: DesignerFiller;
  shoppable: false;
}

export interface SpatialConstraint {
  kind: "spatial-constraint";
  id: string;
  instruction: string;
}

export type FurnishingRequirement =
  | CatalogProductRequirement
  | DesignerFillerRequirement
  | SpatialConstraint;

export interface PreservationRequirement {
  item: string;
  mode: PreservationMode;
}

export interface RoomCompositionPlan {
  version: 1;
  heroObjectId: string;
  heroElement: string;
  visualAssignments: VisualAssignment[];
  objectDispositions: ObjectDisposition[];
  compositionRoles: CompositionRoleAssignment[];
  compositionNeeds: CompositionNeeds;
  visualHierarchy: {
    foreground: string[];
    midground: string[];
    background: string[];
    verticalAccents: string[];
  };
  materialStrategy: {
    dominantWood?: string;
    secondaryMaterials: string[];
    textileStrategy: string[];
    darkGroundingNote?: string;
    restrainedAccent?: string;
    materialApplications: MaterialApplication[];
  };
  stylingStrategy: {
    designerFillers: DesignerFiller[];
    negativeSpaceInstructions: string[];
    focalMoments: string[];
  };
  lightingStrategy: {
    daylight: string;
    practicalLighting: PracticalLightingApplication[];
    exposureIntent: string;
    shadowIntent: string;
  };
  preservedItems: PreservationRequirement[];
  compositionSummary: string;
}

export interface RoomCompositionPlannerResult {
  plan: RoomCompositionPlan;
  plannerProvider: CompositionPlannerProvider;
  plannerFallbackUsed: boolean;
  repairUsed?: boolean;
  initialPlanRaw?: string;
  initialValidatorError?: string;
  repairedPlanRaw?: string;
  deterministicNormalizations?: string[];
  repairStatus?: "not_needed" | "changed" | "unchanged_invalid_payload";
}

export interface RoomCompositionPlannerInput {
  roomAnalysis: RoomAnalysis;
  layoutPlan: RoomLayoutPlan;
  selectedProducts: CatalogPromptItem[];
  roomProgram: RoomProgram | null;
  roomType: string;
  styleId?: string;
  requirements: FurnishingRequirement[];
  preservationRequirements: PreservationRequirement[];
}

const FILLER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["category", "purpose", "placement", "visualPriority", "shoppable", "state"],
  properties: {
    category: { type: "string", enum: FILLER_CATEGORIES },
    purpose: { type: "string" },
    placement: { type: "string" },
    visualPriority: { type: "string", enum: PRIORITIES },
    shoppable: { type: "boolean", enum: [false] },
    state: { type: "string", enum: ["assigned", "discarded"] },
  },
} as const;

const MATERIAL_APPLICATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["targetObjectIds", "material", "purpose"],
  properties: {
    targetObjectIds: {
      type: "array",
      minItems: 1,
      uniqueItems: true,
      items: { type: "string" },
    },
    material: { type: "string" },
    purpose: { type: "string" },
  },
} as const;

const PRACTICAL_LIGHTING_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["sourceObjectId", "purpose"],
  properties: {
    sourceObjectId: { type: "string" },
    purpose: { type: "string" },
  },
} as const;

const VISUAL_ASSIGNMENT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["objectId", "layer", "compositionRoles", "rationale"],
  properties: {
    objectId: { type: "string" },
    layer: { type: "string", enum: VISUAL_LAYERS },
    compositionRoles: {
      type: "array",
      minItems: 1,
      uniqueItems: true,
      items: { type: "string", enum: VISUAL_ASSIGNMENT_ROLES },
    },
    rationale: { type: "string" },
  },
} as const;

const COMPOSITION_NEED_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["status", "evidenceObjectIds"],
  properties: {
    status: { type: "string", enum: COMPOSITION_NEED_STATUSES },
    evidenceObjectIds: {
      type: "array",
      uniqueItems: true,
      items: { type: "string" },
    },
  },
} as const;

const COMPOSITION_NEEDS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "foregroundGrounding",
    "softness",
    "verticalBalance",
    "wallBalance",
    "practicalLighting",
    "materialRepetition",
  ],
  properties: {
    foregroundGrounding: COMPOSITION_NEED_SCHEMA,
    softness: COMPOSITION_NEED_SCHEMA,
    verticalBalance: COMPOSITION_NEED_SCHEMA,
    wallBalance: COMPOSITION_NEED_SCHEMA,
    practicalLighting: COMPOSITION_NEED_SCHEMA,
    materialRepetition: COMPOSITION_NEED_SCHEMA,
  },
} as const;

export const ROOM_COMPOSITION_PLAN_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "version",
    "heroObjectId",
    "heroElement",
    "visualAssignments",
    "compositionNeeds",
    "materialStrategy",
    "stylingStrategy",
    "lightingStrategy",
    "preservedItems",
    "compositionSummary",
  ],
  properties: {
    version: { type: "integer", enum: [1] },
    heroObjectId: { type: "string" },
    heroElement: { type: "string" },
    visualAssignments: {
      type: "array",
      minItems: 1,
      maxItems: 32,
      items: VISUAL_ASSIGNMENT_SCHEMA,
    },
    compositionNeeds: COMPOSITION_NEEDS_SCHEMA,
    materialStrategy: {
      type: "object",
      additionalProperties: false,
      required: [
        "dominantWood",
        "secondaryMaterials",
        "textileStrategy",
        "darkGroundingNote",
        "restrainedAccent",
        "materialApplications",
      ],
      properties: {
        dominantWood: { type: ["string", "null"] },
        secondaryMaterials: { type: "array", items: { type: "string" } },
        textileStrategy: { type: "array", minItems: 1, items: { type: "string" } },
        darkGroundingNote: { type: ["string", "null"] },
        restrainedAccent: { type: ["string", "null"] },
        materialApplications: {
          type: "array",
          minItems: 1,
          maxItems: 10,
          items: MATERIAL_APPLICATION_SCHEMA,
        },
      },
    },
    stylingStrategy: {
      type: "object",
      additionalProperties: false,
      required: ["designerFillers", "negativeSpaceInstructions", "focalMoments"],
      properties: {
        designerFillers: { type: "array", maxItems: 8, items: FILLER_SCHEMA },
        negativeSpaceInstructions: {
          type: "array",
          minItems: 1,
          items: { type: "string" },
        },
        focalMoments: { type: "array", minItems: 1, items: { type: "string" } },
      },
    },
    lightingStrategy: {
      type: "object",
      additionalProperties: false,
      required: ["daylight", "practicalLighting", "exposureIntent", "shadowIntent"],
      properties: {
        daylight: { type: "string" },
        practicalLighting: { type: "array", items: PRACTICAL_LIGHTING_SCHEMA },
        exposureIntent: { type: "string" },
        shadowIntent: { type: "string" },
      },
    },
    preservedItems: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["item", "mode"],
        properties: {
          item: { type: "string" },
          mode: { type: "string", enum: PRESERVATION_MODES },
        },
      },
    },
    compositionSummary: { type: "string" },
  },
} as const;

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Room composition ${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, max = 500): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Room composition ${field} must be a non-empty string`);
  }
  return value.trim().slice(0, max);
}

function texts(
  value: unknown,
  field: string,
  minimum = 0,
  maximum = 12,
): string[] {
  if (!Array.isArray(value) || value.length < minimum) {
    throw new Error(`Room composition ${field} must contain at least ${minimum} entries`);
  }
  return value
    .slice(0, maximum)
    .map((entry, index) => text(entry, `${field}[${index}]`, 240));
}

function optionalText(value: unknown, field: string): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  return text(value, field, 240);
}

function normalized(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function referencesRejectedProduct(
  value: string,
  layoutPlan: RoomLayoutPlan,
): boolean {
  const candidate = normalized(value);
  return layoutPlan.omittedProducts.some((product) => {
    const name = normalized(product.productName);
    const id = normalized(product.productId ?? "");
    return (name.length >= 3 && candidate.includes(name)) ||
      (id.length >= 3 && candidate.includes(id));
  });
}

function looksLikeSpatialInstruction(value: string): boolean {
  return /^(preserve|keep|maintain|leave|ensure)\b.*\b(open|clear|unobstructed|circulation|walkway|doorway|negative space|visibility)\b/i
    .test(value.trim());
}

function normalizeFiller(value: unknown, index: number): DesignerFiller {
  const filler = object(value, `stylingStrategy.designerFillers[${index}]`);
  const category = text(filler.category, `designerFillers[${index}].category`, 40);
  const purpose = text(filler.purpose, `designerFillers[${index}].purpose`, 240);
  const placement = text(filler.placement, `designerFillers[${index}].placement`, 240);
  if (!FILLER_CATEGORIES.includes(category as DesignerFillerCategory)) {
    throw new Error(`Room composition designer filler category "${category}" is invalid`);
  }
  if (!PRIORITIES.includes(filler.visualPriority as DesignerFiller["visualPriority"])) {
    throw new Error("Room composition designer filler visualPriority is invalid");
  }
  if (filler.shoppable !== false) {
    throw new Error("Room composition designer fillers must never be shoppable");
  }
  const state = filler.state === "discarded" ? "discarded" : "assigned";
  if (looksLikeSpatialInstruction(purpose) || looksLikeSpatialInstruction(placement)) {
    throw new Error("Room composition spatial constraints cannot become designer fillers");
  }
  return {
    category: category as DesignerFillerCategory,
    purpose,
    placement,
    visualPriority: filler.visualPriority as DesignerFiller["visualPriority"],
    shoppable: false,
    state,
  };
}

type GroundingSource = {
  kind: "catalog-product" | "preserved-object" | "designer-filler" | "architectural-feature";
  objectId: string;
  assignmentRequirement: AssignmentRequirement;
  label: string;
  aliases: string[];
};

const GENERIC_GROUNDING_WORDS = new Set([
  "the", "a", "an", "and", "or", "of", "in", "on", "at", "to", "with",
  "existing", "accepted", "catalog", "product", "room", "zone", "area",
]);

function tokens(value: string): string[] {
  return normalized(value).split(" ").filter((token) =>
    token.length >= 3 && !GENERIC_GROUNDING_WORDS.has(token));
}

function aliasMatches(value: string, alias: string): boolean {
  const valueTokens = new Set(tokens(value));
  const aliasTokens = tokens(alias);
  if (aliasTokens.length === 0) return false;
  const shared = aliasTokens.filter((token) => valueTokens.has(token)).length;
  return shared >= Math.min(2, aliasTokens.length);
}

function groundingSources(
  input: Pick<RoomCompositionPlannerInput, "selectedProducts" | "roomAnalysis">,
  preservedItems: PreservationRequirement[],
  fillers: DesignerFiller[],
): GroundingSource[] {
  const products = input.selectedProducts
    .filter((product) => !product.isPlaceholder && product.id)
    .map((product): GroundingSource => ({
      kind: "catalog-product",
      objectId: `catalog:${product.id}`,
      assignmentRequirement: "required",
      label: product.name,
      aliases: [product.name],
    }));
  const objectNouns = new Set([
    "chair", "desk", "monitor", "lamp", "table", "basket", "art", "artwork",
    "printer", "scanner", "sofa", "bench", "shelf", "cabinet", "console",
  ]);
  const preserved = preservedItems.map((entry): GroundingSource => ({
    kind: "preserved-object",
    objectId: `preserved:${normalized(entry.item)}`,
    assignmentRequirement: entry.mode === "exact" ||
        /\b(desk|workstation|table|chair|sofa|bench|cabinet|console|bookcase|shelf)\b/i.test(entry.item)
      ? "required"
      : "optional",
    label: entry.item,
    aliases: [
      entry.item,
      ...tokens(entry.item).filter((token) => objectNouns.has(token)),
    ],
  }));
  const designerFillers = fillers.map((filler, index): GroundingSource => ({
    kind: "designer-filler",
    objectId: `designer-filler:${index + 1}`,
    assignmentRequirement: filler.visualPriority === "low" ? "optional" : "required",
    label: `${filler.category}: ${filler.purpose}`,
    aliases: [
      filler.category.replace(/_/g, " "),
      `${filler.category.replace(/_/g, " ")} ${filler.purpose}`,
    ],
  }));
  const analysis = input.roomAnalysis;
  const architecturalLabels = [
    ...analysis.fixedElements.permanentFeatures,
    ...analysis.fixedElements.builtIns,
    analysis.fixedElements.flooring.description,
    analysis.fixedElements.wallFinish.color,
    analysis.fixedElements.trimAndMillwork,
    analysis.focalWall.rationale,
    ...analysis.openings.windows.map((window) => `${window.wallId} window`),
    ...analysis.openings.doors.map((door) => `${door.wallId} door`),
  ].filter(Boolean);
  const architecture = [...new Map(
    architecturalLabels.map((label) => [normalized(label), label]),
  ).values()].map((label): GroundingSource => ({
    kind: "architectural-feature",
    objectId: `architecture:${normalized(label)}`,
    assignmentRequirement: "optional",
    label,
    aliases: [label],
  }));
  return [...products, ...preserved, ...designerFillers, ...architecture];
}

export function buildCompositionObjectRegistry(
  input: Pick<RoomCompositionPlannerInput, "selectedProducts" | "roomAnalysis">,
  preservedItems: PreservationRequirement[],
  fillers: DesignerFiller[],
): CompositionObjectRef[] {
  const kindMap: Record<GroundingSource["kind"], CompositionObjectRef["kind"]> = {
    "catalog-product": "catalog",
    "preserved-object": "preserved",
    "designer-filler": "filler",
    "architectural-feature": "architecture",
  };
  return groundingSources(input, preservedItems, fillers).map((source) => ({
    objectId: source.objectId,
    label: source.label,
    kind: kindMap[source.kind],
    assignmentRequirement: source.assignmentRequirement,
  }));
}

function matchingGroundingSources(value: string, sources: GroundingSource[]): GroundingSource[] {
  return sources.filter((source) => {
    const aliases = source.kind === "designer-filler"
      ? source.aliases.slice(0, 1)
      : source.aliases;
    return aliases.some((alias) => aliasMatches(value, alias));
  });
}

function constraintIsPreserved(instruction: string, negativeSpace: string[]): boolean {
  const commandWords = new Set([
    "keep", "leave", "preserve", "clear", "clearance", "unobstructed",
    "unoccupied", "avoid", "because", "identified", "primary",
  ]);
  const required = new Set(tokens(instruction).filter((token) => !commandWords.has(token)));
  return negativeSpace.some((candidate) => {
    const candidateTokens = new Set(tokens(candidate));
    const shared = [...required].filter((token) => candidateTokens.has(token)).length;
    return shared === required.size;
  });
}

function normalizeMaterialApplication(
  value: unknown,
  index: number,
  sources: GroundingSource[],
): MaterialApplication {
  const application = object(value, `materialStrategy.materialApplications[${index}]`);
  const targetObjectIds = texts(
    application.targetObjectIds,
    `materialApplications[${index}].targetObjectIds`,
    1,
    8,
  );
  const matches = targetObjectIds.map((objectId) => {
    const source = sources.find((candidate) => candidate.objectId === objectId);
    if (!source || source.kind === "architectural-feature") {
      throw new Error(`Room composition material target "${objectId}" is not an eligible movable object`);
    }
    return source;
  });
  const target = matches.map((match) => match.label).join(" + ");
  const material = text(application.material, `materialApplications[${index}].material`, 240);
  const rawPurpose = text(application.purpose, `materialApplications[${index}].purpose`, 240);
  const purpose = (
    tokens(rawPurpose).length >= 4 &&
    /\b(echo|repeat|soften|ground|coordinate|balance|connect|warm|contrast|reinforce|relate|tie|bridge|layer)\w*\b/i
      .test(rawPurpose)
  )
    ? rawPurpose
    : `coordinate ${material} with the room's established material palette`;
  return {
    targetObjectIds,
    target,
    material,
    purpose,
  };
}

function normalizePracticalLighting(
  value: unknown,
  index: number,
  sources: GroundingSource[],
): PracticalLightingApplication {
  const lighting = object(value, `lightingStrategy.practicalLighting[${index}]`);
  const sourceObjectId = text(
    lighting.sourceObjectId,
    `practicalLighting[${index}].sourceObjectId`,
    240,
  );
  const source = sources.find((candidate) => candidate.objectId === sourceObjectId);
  if (!source || source.kind === "architectural-feature") {
    throw new Error(`Room composition lighting source "${sourceObjectId}" is not a grounded movable object`);
  }
  return {
    sourceObjectId,
    source: source.label,
    purpose: text(lighting.purpose, `practicalLighting[${index}].purpose`, 240),
  };
}

function preservationMap(
  requirements: PreservationRequirement[],
): Map<string, PreservationMode> {
  return new Map(requirements.map((entry) => [normalized(entry.item), entry.mode]));
}

function sourceKindForRole(kind: GroundingSource["kind"]): CompositionRoleAssignment["sourceKind"] | null {
  if (kind === "catalog-product") return "catalog_product";
  if (kind === "preserved-object") return "preserved_object";
  if (kind === "designer-filler") return "designer_filler";
  return null;
}

function normalizeCompositionNeed(
  value: unknown,
  field: keyof CompositionNeeds,
  assignments: VisualAssignment[],
  sources: GroundingSource[],
  materialApplications: MaterialApplication[],
  practicalLighting: PracticalLightingApplication[],
): CompositionNeed {
  const raw = object(value, `compositionNeeds.${field}`);
  const status = text(raw.status, `compositionNeeds.${field}.status`, 20) as CompositionNeedStatus;
  if (!COMPOSITION_NEED_STATUSES.includes(status)) {
    throw new Error(`Room composition need "${field}" has invalid status "${status}"`);
  }
  const evidenceObjectIds = texts(
    raw.evidenceObjectIds,
    `compositionNeeds.${field}.evidenceObjectIds`,
  );
  if (status !== "resolved") {
    if (status === "unresolved") {
      throw new Error(`Room composition cannot pass with unresolved high-value need "${field}"`);
    }
    if (evidenceObjectIds.length > 0) {
      throw new Error(`Room composition need "${field}" cannot cite evidence when not needed`);
    }
    return { status, evidenceObjectIds: [] };
  }
  if (evidenceObjectIds.length === 0) {
    throw new Error(`Room composition need "${field}" is resolved without evidence`);
  }
  const evidenceAssignments = evidenceObjectIds.map((objectId) => {
    const assignment = assignments.find((entry) => entry.objectId === objectId);
    if (!assignment) {
      throw new Error(`Room composition need "${field}" cites ineligible object "${objectId}"`);
    }
    return assignment;
  });
  const expectedRole: Partial<Record<keyof CompositionNeeds, VisualAssignmentRole[]>> = {
    foregroundGrounding: ["grounding"],
    softness: ["softness"],
    verticalBalance: ["vertical_balance"],
    wallBalance: ["background_anchor", "focal_accent"],
  };
  const roles = expectedRole[field];
  if (roles && !evidenceAssignments.some((assignment) =>
    assignment.compositionRoles.some((role) => roles.includes(role)))) {
    throw new Error(`Room composition need "${field}" lacks a compatible visual assignment`);
  }
  if (field === "practicalLighting") {
    const lightingSourceIds = sources
      .filter((source) => practicalLighting.some((entry) =>
        matchingGroundingSources(entry.source, [source]).length > 0))
      .map((source) => source.objectId);
    if (!evidenceObjectIds.some((objectId) => lightingSourceIds.includes(objectId))) {
      throw new Error("Room composition practical lighting evidence is not a grounded light source");
    }
  }
  if (field === "materialRepetition") {
    const materialSourceIds = sources
      .filter((source) => materialApplications.some((entry) =>
        matchingGroundingSources(entry.target, [source]).length > 0))
      .map((source) => source.objectId);
    if (!evidenceObjectIds.some((objectId) => materialSourceIds.includes(objectId))) {
      throw new Error("Room composition material repetition evidence is not a material target");
    }
  }
  return { status, evidenceObjectIds };
}

function legacyCompositionRole(assignment: VisualAssignment): CompositionRole {
  if (assignment.compositionRoles.includes("hero")) return "hero";
  if (assignment.compositionRoles.includes("background_anchor")) return "background_anchor";
  if (assignment.compositionRoles.includes("focal_accent") ||
    assignment.compositionRoles.includes("vertical_balance")) return "accent";
  if (assignment.layer === "foreground" || assignment.compositionRoles.includes("grounding")) {
    return "primary_support";
  }
  return "secondary_support";
}

export function validateRoomCompositionPlan(
  value: unknown,
  input: RoomCompositionPlannerInput,
): RoomCompositionPlan {
  const root = object(value, "root");
  if (root.version !== 1) throw new Error("Room composition version must be 1");
  const materials = object(root.materialStrategy, "materialStrategy");
  const styling = object(root.stylingStrategy, "stylingStrategy");
  const lighting = object(root.lightingStrategy, "lightingStrategy");
  const needs = object(root.compositionNeeds, "compositionNeeds");
  const proposedHeroElement = text(root.heroElement, "heroElement");
  const proposedHeroObjectId = text(root.heroObjectId, "heroObjectId");
  const compositionSummary = text(root.compositionSummary, "compositionSummary", 1000);
  const validationErrors: string[] = [];
  const authoritativePreservation = input.preservationRequirements.filter(
    (entry) => entry.mode === "exact" || entry.mode === "functional",
  );
  const allowedPreservation = preservationMap(authoritativePreservation);
  const proposedPreservedItems = Array.isArray(root.preservedItems)
    ? root.preservedItems.flatMap((entry, index): PreservationRequirement[] => {
      try {
        const preserved = object(entry, `preservedItems[${index}]`);
        const item = text(preserved.item, `preservedItems[${index}].item`, 160);
        const mode = text(preserved.mode, `preservedItems[${index}].mode`, 20) as PreservationMode;
        if (!PRESERVATION_MODES.includes(mode)) {
          validationErrors.push(`Room composition preservation mode "${mode}" is invalid`);
          return [];
        }
        const allowedMode = allowedPreservation.get(normalized(item));
        if (!allowedMode || allowedMode !== mode) {
          validationErrors.push(
            `Room composition preserved item "${item}" contradicts preservation requirements`,
          );
          return [];
        }
        return [{ item, mode }];
      } catch (error) {
        validationErrors.push(String(error));
        return [];
      }
    })
    : [];
  for (const required of authoritativePreservation) {
    if (!proposedPreservedItems.some((entry) =>
      normalized(entry.item) === normalized(required.item) && entry.mode === required.mode)) {
      validationErrors.push(
        `Room composition omitted authoritative preserved item "${required.item}"`,
      );
    }
  }
  if (proposedPreservedItems.length !== authoritativePreservation.length) {
    validationErrors.push(
      "Room composition preservedItems must exactly match the authoritative preservation map",
    );
  }
  const designerFillers = Array.isArray(styling.designerFillers)
    ? styling.designerFillers.map(normalizeFiller)
    : [];
  const preservedItems = authoritativePreservation;
  const sources = groundingSources(input, authoritativePreservation, designerFillers);
  const eligibleSources = sources.filter((source) => source.kind !== "architectural-feature");
  if (!Array.isArray(root.visualAssignments)) {
    throw new Error("Room composition visualAssignments must be an array");
  }
  const visualAssignments = root.visualAssignments.flatMap(
    (entry, index): VisualAssignment[] => {
      try {
        const assignment = object(entry, `visualAssignments[${index}]`);
        const objectId = text(assignment.objectId, `visualAssignments[${index}].objectId`, 240);
        const source = sources.find((candidate) => candidate.objectId === objectId);
        if (!source) {
          throw new Error(`Room composition assignment uses ineligible object "${objectId}"`);
        }
        const layer = text(assignment.layer, `visualAssignments[${index}].layer`, 20) as VisualLayer;
        if (!VISUAL_LAYERS.includes(layer)) {
          throw new Error(`Room composition assignment layer "${layer}" is invalid`);
        }
        const compositionRoles = texts(
          assignment.compositionRoles,
          `visualAssignments[${index}].compositionRoles`,
          1,
          7,
        ) as VisualAssignmentRole[];
        if (compositionRoles.some((role) => !VISUAL_ASSIGNMENT_ROLES.includes(role))) {
          throw new Error(`Room composition assignment for "${objectId}" has an invalid role`);
        }
        if (new Set(compositionRoles).size !== compositionRoles.length) {
          throw new Error(`Room composition assignment for "${objectId}" repeats a role`);
        }
        if (compositionRoles.length > 3) {
          throw new Error(`Room composition assignment for "${objectId}" satisfies too many composition needs`);
        }
        const rationale = text(assignment.rationale, `visualAssignments[${index}].rationale`, 500);
        if (tokens(rationale).length < Math.max(4, compositionRoles.length * 2)) {
          throw new Error(`Room composition assignment for "${objectId}" lacks distinct role rationale`);
        }
        if (source.kind === "designer-filler" && /\brug\b/i.test(source.label) &&
          compositionRoles.includes("vertical_balance")) {
          throw new Error("Room composition cannot use a rug for vertical balance");
        }
        if (source.kind === "architectural-feature" && layer === "foreground" &&
          compositionRoles.includes("grounding")) {
          throw new Error("Room composition cannot use architecture as foreground grounding");
        }
        return [{ objectId, layer, compositionRoles, rationale }];
      } catch (error) {
        validationErrors.push(String(error));
        return [];
      }
    },
  );
  if (new Set(visualAssignments.map((entry) => entry.objectId)).size !== visualAssignments.length) {
    validationErrors.push("Room composition cannot assign one object to multiple spatial layers");
  }
  const missingRequired = eligibleSources.filter((source) => {
    const fillerIndex = source.kind === "designer-filler"
      ? Number(source.objectId.split(":")[1]) - 1
      : -1;
    const filler = fillerIndex >= 0 ? designerFillers[fillerIndex] : undefined;
    return (source.assignmentRequirement === "required" || filler?.state === "assigned") &&
      !visualAssignments.some((entry) => entry.objectId === source.objectId);
  });
  if (missingRequired.length > 0) {
    validationErrors.push(
      `Room composition omitted required assignments: ${missingRequired
        .map((source) => `${source.objectId} (${source.label})`).join(", ")}`,
    );
  }
  for (const [index, filler] of designerFillers.entries()) {
    const objectId = `designer-filler:${index + 1}`;
    const assigned = visualAssignments.some((entry) => entry.objectId === objectId);
    if (filler.state === "discarded" && assigned) {
      validationErrors.push(`Discarded filler "${objectId}" cannot have a visual assignment`);
    }
    if (filler.state === "assigned" && !assigned) {
      validationErrors.push(`Assigned filler "${objectId}" requires a visual assignment`);
    }
  }
  const objectDispositions: ObjectDisposition[] = eligibleSources.map((source) => {
    const assigned = visualAssignments.some((entry) => entry.objectId === source.objectId);
    const fillerIndex = source.kind === "designer-filler"
      ? Number(source.objectId.split(":")[1]) - 1
      : -1;
    const discarded = fillerIndex >= 0 && designerFillers[fillerIndex]?.state === "discarded";
    return {
      objectId: source.objectId,
      assignmentRequirement: source.assignmentRequirement,
      disposition: assigned
        ? "assigned"
        : discarded
          ? "not_visually_relevant"
          : "subordinate",
      rationale: assigned
        ? "Accounted for by a normalized visual assignment."
        : discarded
          ? "Discarded from the final composition and renderer prompt."
          : "Retained as a visually subordinate technical object.",
    };
  });
  const isHomeOffice = /home[\s-]*office|office/i.test(
    `${input.roomType} ${input.roomAnalysis.observedRoomType}`,
  );
  const workstation = preservedItems.find((entry) => /\b(desk|workstation)\b/i.test(entry.item));
  const heroAssignments = visualAssignments.filter((entry) =>
    entry.compositionRoles.includes("hero"));
  if (heroAssignments.length !== 1) {
    validationErrors.push("Room composition must assign exactly one hero");
  }
  const heroSource = heroAssignments.length === 1
    ? sources.find((source) => source.objectId === heroAssignments[0].objectId)
    : undefined;
  const heroObjectId = heroSource?.objectId ?? proposedHeroObjectId;
  const heroElement = heroSource?.label ?? proposedHeroElement;
  if (heroSource && proposedHeroObjectId !== heroSource.objectId) {
    validationErrors.push("Room composition heroObjectId must match the hero visual assignment");
  }
  if (heroSource && proposedHeroElement !== heroSource.label) {
    validationErrors.push("Room composition heroElement must match the hero visual assignment label");
  }
  if (
    isHomeOffice &&
    workstation &&
    normalized(heroElement) !== normalized(workstation.item)
  ) {
    validationErrors.push(
      `Room composition must default to the preserved ${workstation.item} as the home-office hero`,
    );
  }
  const sourceLabel = (assignment: VisualAssignment) =>
    sources.find((source) => source.objectId === assignment.objectId)!.label;
  const foreground = visualAssignments.filter((entry) => entry.layer === "foreground").map(sourceLabel);
  const midground = visualAssignments.filter((entry) => entry.layer === "midground").map(sourceLabel);
  const background = visualAssignments.filter((entry) => entry.layer === "background").map(sourceLabel);
  const verticalAccents = visualAssignments
    .filter((entry) => entry.compositionRoles.includes("vertical_balance"))
    .map(sourceLabel);
  const focalMoments = visualAssignments
    .filter((entry) => entry.compositionRoles.includes("focal_accent"))
    .map(sourceLabel);
  const materialApplications = Array.isArray(materials.materialApplications)
    ? materials.materialApplications.flatMap((entry, index): MaterialApplication[] => {
        try {
          return [normalizeMaterialApplication(entry, index, sources)];
        } catch (error) {
          validationErrors.push(String(error));
          return [];
        }
      })
    : [];
  if (materialApplications.length === 0) {
    validationErrors.push("Room composition materialApplications must contain grounded applications");
  }
  const practicalLighting = Array.isArray(lighting.practicalLighting)
    ? lighting.practicalLighting.flatMap((entry, index): PracticalLightingApplication[] => {
        try {
          return [normalizePracticalLighting(entry, index, sources)];
        } catch (error) {
          validationErrors.push(String(error));
          return [];
        }
      })
    : [];
  const discardedFillerIds = new Set(designerFillers.flatMap((filler, index) =>
    filler.state === "discarded" ? [`designer-filler:${index + 1}`] : []));
  for (const application of materialApplications) {
    for (const objectId of application.targetObjectIds) {
      if (discardedFillerIds.has(objectId)) {
        validationErrors.push(`Discarded filler "${objectId}" cannot be a material target`);
      }
    }
  }
  for (const application of practicalLighting) {
    if (discardedFillerIds.has(application.sourceObjectId)) {
      validationErrors.push(
        `Discarded filler "${application.sourceObjectId}" cannot provide practical lighting`,
      );
    }
  }
  void needs;
  const evidenceFor = (
    field: keyof CompositionNeeds,
    predicate: (assignment: VisualAssignment) => boolean,
  ): CompositionNeed => {
    const evidenceObjectIds = visualAssignments.filter(predicate).map((entry) => entry.objectId);
    if (evidenceObjectIds.length === 0) {
      validationErrors.push(`Room composition has no compatible evidence for "${field}"`);
      return { status: "unresolved", evidenceObjectIds: [] };
    }
    return { status: "resolved", evidenceObjectIds };
  };
  const materialEvidence = [...new Set(materialApplications.flatMap(
    (application) => application.targetObjectIds,
  ))];
  if (materialEvidence.length < 2) {
    validationErrors.push(
      "Room composition material repetition requires at least two grounded material targets",
    );
  }
  const compositionNeeds: CompositionNeeds = {
    foregroundGrounding: evidenceFor(
      "foregroundGrounding",
      (assignment) =>
        assignment.layer === "foreground" &&
        assignment.compositionRoles.includes("grounding"),
    ),
    softness: evidenceFor(
      "softness",
      (assignment) => assignment.compositionRoles.includes("softness"),
    ),
    verticalBalance: evidenceFor(
      "verticalBalance",
      (assignment) => assignment.compositionRoles.includes("vertical_balance"),
    ),
    wallBalance: evidenceFor(
      "wallBalance",
      (assignment) =>
        assignment.compositionRoles.includes("background_anchor") ||
        assignment.compositionRoles.includes("focal_accent"),
    ),
    practicalLighting: {
      status: "resolved",
      evidenceObjectIds: [...new Set(practicalLighting.map((entry) => entry.sourceObjectId))],
    },
    materialRepetition: {
      status: "resolved",
      evidenceObjectIds: materialEvidence,
    },
  };
  if (compositionNeeds.practicalLighting.evidenceObjectIds.length === 0) {
    validationErrors.push("Room composition has no grounded practical-lighting assignment");
  }
  const roleEntries = visualAssignments
    .filter((assignment) =>
      sources.find((source) => source.objectId === assignment.objectId)?.kind !== "architectural-feature")
    .map((assignment): CompositionRoleAssignment => {
      const source = sources.find((candidate) => candidate.objectId === assignment.objectId)!;
      return {
        item: source.label,
        sourceKind: sourceKindForRole(source.kind)!,
        role: legacyCompositionRole(assignment),
      };
    });
  const negativeSpaceInstructions = texts(
    styling.negativeSpaceInstructions,
    "stylingStrategy.negativeSpaceInstructions",
    1,
  );
  const spatialConstraints = input.requirements.filter(
    (requirement): requirement is SpatialConstraint => requirement.kind === "spatial-constraint",
  );
  for (const constraint of spatialConstraints) {
    if (!constraintIsPreserved(constraint.instruction, negativeSpaceInstructions)) {
      validationErrors.push(
        `Room composition negative space must preserve validated constraint "${constraint.instruction}" precisely`,
      );
    }
  }
  if (validationErrors.length > 0) {
    throw new Error(`Room composition validation failed:\n- ${validationErrors.join("\n- ")}`);
  }

  return {
    version: 1,
    heroObjectId,
    heroElement,
    visualAssignments,
    objectDispositions,
    compositionRoles: roleEntries,
    compositionNeeds,
    visualHierarchy: { foreground, midground, background, verticalAccents },
    materialStrategy: {
      ...(optionalText(materials.dominantWood, "materialStrategy.dominantWood")
        ? { dominantWood: optionalText(materials.dominantWood, "materialStrategy.dominantWood") }
        : {}),
      secondaryMaterials: texts(materials.secondaryMaterials, "materialStrategy.secondaryMaterials"),
      textileStrategy: texts(materials.textileStrategy, "materialStrategy.textileStrategy", 1),
      ...(optionalText(materials.darkGroundingNote, "materialStrategy.darkGroundingNote")
        ? { darkGroundingNote: optionalText(materials.darkGroundingNote, "materialStrategy.darkGroundingNote") }
        : {}),
      ...(optionalText(materials.restrainedAccent, "materialStrategy.restrainedAccent")
        ? { restrainedAccent: optionalText(materials.restrainedAccent, "materialStrategy.restrainedAccent") }
        : {}),
      materialApplications,
    },
    stylingStrategy: {
      designerFillers,
      negativeSpaceInstructions,
      focalMoments,
    },
    lightingStrategy: {
      daylight: text(
        lighting.daylight ?? lighting.daylightIntent,
        "lightingStrategy.daylight",
      ),
      practicalLighting,
      exposureIntent: text(lighting.exposureIntent, "lightingStrategy.exposureIntent"),
      shadowIntent: text(
        lighting.shadowIntent ?? "Soft dimensional shadows that reveal material depth",
        "lightingStrategy.shadowIntent",
      ),
    },
    preservedItems,
    compositionSummary,
  };
}

export function buildPreservationRequirements(
  analysis: RoomAnalysis,
): PreservationRequirement[] {
  const critical = new Set((analysis.functionCriticalItems ?? []).map(normalized));
  const isHomeOffice = /home[\s-]*office|office/i.test(analysis.observedRoomType);
  const result: PreservationRequirement[] = [];
  for (const item of analysis.functionCriticalItems ?? []) {
    result.push({ item, mode: "functional" });
  }
  for (const item of analysis.existingFurnishings) {
    if (!critical.has(normalized(item))) {
      result.push({
        item,
        mode: isHomeOffice && /\b(desk|workstation)\b/i.test(item)
          ? "functional"
          : "optional",
      });
    }
  }
  return result;
}

export function buildCompositionRequirements(
  layoutPlan: RoomLayoutPlan,
  selectedProducts: CatalogPromptItem[],
): FurnishingRequirement[] {
  const byId = new Map(selectedProducts.flatMap((product) =>
    product.id ? [[product.id, product] as const] : []));
  const products: CatalogProductRequirement[] = layoutPlan.placements.map((placement) => {
    const product = byId.get(placement.productId);
    return {
      kind: "catalog-product",
      id: placement.requiredCategory,
      label: product?.requiredCategory ?? placement.requiredCategory,
      productId: placement.productId,
      productName: placement.productName,
      placementId: placement.zoneId,
      shoppable: true,
    };
  });
  const constraints: SpatialConstraint[] = [
    ...layoutPlan.roomSummary.circulationZones.map((zone) => ({
      kind: "spatial-constraint" as const,
      id: `circulation:${zone.id}`,
      instruction: `Preserve clear circulation in ${zone.label}: ${zone.reason}`,
    })),
    ...layoutPlan.roomSummary.noPlacementZones.map((zone) => ({
      kind: "spatial-constraint" as const,
      id: `no-placement:${zone.id}`,
      instruction: `Keep ${zone.label} unobstructed: ${zone.reason}`,
    })),
  ];
  return [...products, ...constraints];
}

export function compositionPlanRequirements(
  plan: RoomCompositionPlan,
  baseRequirements: FurnishingRequirement[],
): FurnishingRequirement[] {
  const fillers: DesignerFillerRequirement[] = plan.stylingStrategy.designerFillers.flatMap(
    (filler, index) => filler.state === "assigned" ? [{
      kind: "designer-filler",
      id: `designer-filler:${index + 1}`,
      label: filler.category.replace(/_/g, " "),
      filler,
      shoppable: false,
    }] : [],
  );
  return [...baseRequirements, ...fillers];
}

export function selectShoppableRequirements(
  requirements: FurnishingRequirement[],
): CatalogProductRequirement[] {
  return requirements.filter(
    (requirement): requirement is CatalogProductRequirement =>
      requirement.kind === "catalog-product" && requirement.shoppable === true,
  );
}

function compositionPrompt(
  input: RoomCompositionPlannerInput,
  repair?: { invalidPlan: string; validatorError: string },
): string {
  const rules = loadRoomRulesGuidance();
  const rejected = input.layoutPlan.omittedProducts.map((product) => ({
    productId: product.productId,
    productName: product.productName,
    reason: product.reason,
  }));
  const authoritativePreservation = input.preservationRequirements.filter(
    (entry) => entry.mode === "exact" || entry.mode === "functional",
  );
  const baseSources = groundingSources(input, authoritativePreservation, []);
  const eligibleRoomAnalysis = {
    ...input.roomAnalysis,
    existingFurnishings: authoritativePreservation.map((entry) => entry.item),
    functionCriticalItems: authoritativePreservation
      .filter((entry) => entry.mode === "functional")
      .map((entry) => entry.item),
  };
  const eligibleObjects = baseSources.map((source) => ({
    objectId: source.objectId,
    kind: source.kind,
    label: source.label,
    ...(source.kind === "preserved-object"
      ? {
          preservationMode: authoritativePreservation.find(
            (entry) => normalized(entry.item) === normalized(source.label),
          )?.mode,
        }
      : {}),
  }));
  const groundingAllowlist = {
    acceptedCatalogProducts: input.selectedProducts
      .filter((product) => !product.isPlaceholder && product.id)
      .map((product) => product.name),
    preservedExistingObjects: authoritativePreservation.map((entry) => entry.item),
    architecturalFeatures: [
      ...input.roomAnalysis.fixedElements.permanentFeatures,
      ...input.roomAnalysis.fixedElements.builtIns,
      input.roomAnalysis.fixedElements.flooring.description,
      input.roomAnalysis.fixedElements.wallFinish.color,
      input.roomAnalysis.fixedElements.trimAndMillwork,
      input.roomAnalysis.focalWall.rationale,
    ].filter(Boolean),
  };
  const officeWorkstation = /home[\s-]*office|office/i.test(
    `${input.roomType} ${input.roomAnalysis.observedRoomType}`,
  )
    ? authoritativePreservation.find((entry) => /\b(desk|workstation)\b/i.test(entry.item))
    : undefined;
  return (
    "Create one intentional, professionally finished North + Neighbor room composition plan as strict JSON. " +
    "This is visual composition planning only. The validated layout is authoritative for product placement, fit, scale, " +
    "orientation, protected zones, and circulation. Never move a catalog product, invent a catalog product, restore an " +
    "omitted product, or contradict a no-placement zone. Spatial constraints are instructions, never physical objects. " +
    "Designer fillers must be real, renderable supporting objects, must remain restrained and unbranded, and must always " +
    "set shoppable to false. Do not turn phrases such as preserve circulation, open floor, walkway, doorway clearance, " +
    "negative space, or feature-wall visibility into fillers. Use the minimum number of approved fillers necessary for a " +
    "complete room; evaluate foreground grounding, softness, vertical balance, wall balance, practical lighting, and material " +
    "repetition independently. Do not mark a need resolved unless an authorized object, filler, material relationship, or light " +
    "actually resolves it. No unresolved need may pass. When catalog selection is sparse, use restrained rug, plant, art, books, ceramic, basket, textile, " +
    "small_lighting, desk_accessory, floating_shelf, or generic_soft_seating fillers rather than leaving the room unfinished. " +
    "Choose heroElement by primary room function first, then visual importance, architectural context, an explicit user focal " +
    "request, and only then catalog importance. Never make a catalog item the hero merely because it is the only selected product. " +
    "For a home office with an existing desk or workstation, preserve it functionally and default to it as hero; supporting catalog " +
    "products remain subordinate unless the room program explicitly requires otherwise. visualAssignments is the only source of " +
    "truth for spatial layers and composition roles. Assign each eligible catalog product, authoritative preserved object, and " +
    "designer filler exactly once, with one spatial layer and no more than three compatible semantic roles. Architecture may be " +
    "assigned only when it performs a real background or focal function. Use only exact objectId values from ELIGIBLE COMPOSITION " +
    "OBJECTS, plus designer-filler:N IDs matching the one-based designerFillers order. Omitted optional objects, rejected products, " +
    "legacy placeholders, and objects removed by layout validation are ineligible and absent from context. Never invent them. " +
    "A workstation may validly be midground + hero. A console may be background + background_anchor + support. A rug may be " +
    "foreground + grounding. A guest chair may be foreground + softness + support. A tall plant may be background + vertical_balance. " +
    "Never assign one object to multiple layers, use a rug for vertical balance, use architecture for foreground grounding, or make " +
    "one object satisfy most composition needs. Give a concrete rationale supporting every assigned role. " +
    "Every resolved composition need must cite one or more exact evidenceObjectIds whose assignments actually resolve that need. " +
    "heroObjectId must be the exact registered ID; heroElement must be that object's exact display label. " +
    "Every material application must use targetObjectIds with exact registered IDs, never free-text target identity. " +
    "Every created designer filler must set state assigned or discarded. Assigned fillers require an assignment; discarded fillers " +
    "must not appear in assignments, evidence, materials, lighting, hierarchy, or the renderer prompt. " +
    "Every material application must target eligible movable objects—not a sentence " +
    "copied from room analysis—and must name an accepted product, preserved object, or approved filler. Existing fixed materials " +
    "are coordination context, not new material applications. Explain how each new material repeats, softens, grounds, or coordinates. " +
    "Distinguish daylight, practicalLighting, exposureIntent, and shadowIntent. Every practical light must name an existing or " +
    "approved lighting object and its purpose; never invent architectural light sources. " +
    "Copy every validated spatial constraint into negativeSpaceInstructions with its specific path/feature wording; do not " +
    "replace it with a vague summary or place it in hierarchy, fillers, materials, or focal moments. " +
    "PRESERVATION MODES ARE AUTHORITATIVE. Copy authoritative preservedItems exactly and never reinterpret or regenerate a mode. " +
    `House style: ${rules.houseStyle}. Earthy Modern thesis: ${rules.designThesis}. ` +
    `Style ID: ${input.styleId ?? EARTHY_MODERN_STYLE_ID}. Room type: ${input.roomType}. ` +
    `GROUNDING ALLOWLIST: ${JSON.stringify(groundingAllowlist)}. Use these exact object/feature names in heroElement, ` +
    "heroElement, materialApplications targets, and practicalLighting sources. A newly proposed designer filler may be referenced " +
    "only by its exact category and purpose from designerFillers. " +
    `ELIGIBLE COMPOSITION OBJECTS: ${JSON.stringify(eligibleObjects)}. This list intentionally excludes omitted optional objects. ` +
    `Room analysis limited to eligible existing furnishings: ${JSON.stringify(eligibleRoomAnalysis)}. ` +
    `Validated layout: ${JSON.stringify(input.layoutPlan)}. ` +
    `Selected products: ${JSON.stringify(input.selectedProducts
      .filter((product) => !product.isPlaceholder && product.id)
      .map((product) => ({
      id: product.id,
      name: product.name,
      category: product.category,
      requiredCategory: product.requiredCategory,
    })))}. Legacy AI placeholders are not products and are not authorized composition objects; satisfy real design needs only with preserved objects or approved designerFillers. ` +
    `Current room program: ${JSON.stringify(input.roomProgram)}. ` +
    `Requirement classes: ${JSON.stringify(input.requirements)}. ` +
    `AUTHORITATIVE PRESERVATION MAP: ${JSON.stringify(Object.fromEntries(
      authoritativePreservation.map((entry) => [entry.item, entry.mode]),
    ))}. preservedItems must copy this map exactly. ` +
    (officeWorkstation
      ? `MANDATORY HOME-OFFICE HERO: heroElement must be "${officeWorkstation.item}", and its preserved_object role must be hero. No catalog product may be hero in this plan. `
      : "") +
    "COMPLETENESS CHECK: a sparse catalog product cannot by itself resolve foreground grounding, softness, vertical balance, wall balance, " +
    "practical lighting, and material repetition. Authorize only the restrained designer fillers actually needed, but add a rug or textile " +
    "when softness/foreground grounding is otherwise absent, a plant when vertical balance is otherwise absent, and grounded small lighting " +
    "when no preserved practical light resolves that need. " +
    `Rejected products that must remain absent: ${JSON.stringify(rejected)}. ` +
    (repair
      ? `BOUNDED REPAIR PASS: Correct the full invalid plan below using the exact validator error. Do not introduce any object absent from ELIGIBLE COMPOSITION OBJECTS except approved designer fillers. Validator error: ${repair.validatorError}. Invalid plan: ${repair.invalidPlan}. `
      : "") +
    "Return only JSON matching this schema exactly: " +
    JSON.stringify(ROOM_COMPOSITION_PLAN_JSON_SCHEMA)
  );
}

function compositionRepairPrompt(
  input: RoomCompositionPlannerInput,
  invalidPlan: string,
  validatorError: string,
): string {
  const authoritativePreservation = input.preservationRequirements.filter(
    (entry) => entry.mode === "exact" || entry.mode === "functional",
  );
  const eligibleObjects = groundingSources(input, authoritativePreservation, []).map((source) => ({
    objectId: source.objectId,
    kind: source.kind,
    assignmentRequirement: source.assignmentRequirement,
    label: source.label,
  }));
  let fillerRepairContext: unknown[] = [];
  try {
    const parsed = JSON.parse(invalidPlan) as Record<string, unknown>;
    const styling = parsed.stylingStrategy as Record<string, unknown> | undefined;
    const assignments = Array.isArray(parsed.visualAssignments)
      ? parsed.visualAssignments as Array<Record<string, unknown>>
      : [];
    fillerRepairContext = Array.isArray(styling?.designerFillers)
      ? styling.designerFillers.map((entry, index) => {
          const filler = entry as Record<string, unknown>;
          const objectId = `designer-filler:${index + 1}`;
          return {
            objectId,
            category: filler.category,
            purpose: filler.purpose,
            state: filler.state,
            currentlyAssigned: assignments.some((assignment) =>
              assignment.objectId === objectId),
          };
        })
      : [];
  } catch {
    fillerRepairContext = [];
  }
  return [
    "Return a complete replacement RoomCompositionPlan as JSON only.",
    "This is a bounded repair, not a review. Do not repeat the invalid plan.",
    "Change every field implicated by the validator error.",
    `VALIDATOR ERROR: ${validatorError}`,
    `ALLOWED visual assignment roles, exactly and only: ${JSON.stringify(VISUAL_ASSIGNMENT_ROLES)}.`,
    "practicalLighting, practical_lighting, lighting, and task_lighting are never visual composition roles.",
    "A lamp uses support or focal_accent visually; its lighting function belongs only in lightingStrategy.practicalLighting.",
    "Each practicalLighting item must use sourceObjectId and purpose.",
    `ELIGIBLE OBJECTS: ${JSON.stringify(eligibleObjects)}.`,
    "Every required object needs a visualAssignment. Optional technical objects may remain unassigned and subordinate.",
    "Accepted catalog products cannot be omitted or declared not visually relevant.",
    `CREATED FILLERS: ${JSON.stringify(fillerRepairContext)}.`,
    "Every created filler must end assigned or discarded. If assigned, add its visual assignment. If discarded, remove every reference to it.",
    "If an existing rug filler is used for foreground grounding, assign it to foreground with grounding; otherwise discard it and resolve foreground grounding legitimately.",
    "If no assignment satisfies vertical_balance, assign an eligible object or filler that legitimately provides vertical balance.",
    `AUTHORITATIVE PRESERVATION MAP: ${JSON.stringify(Object.fromEntries(
      authoritativePreservation.map((entry) => [entry.item, entry.mode]),
    ))}.`,
    "Designer filler IDs are designer-filler:1, designer-filler:2, and so on in designerFillers order.",
    "Foreground grounding requires foreground + grounding. Softness requires softness. Vertical balance requires vertical_balance.",
    "Wall balance requires background_anchor or focal_accent. Practical lighting uses practicalLighting sourceObjectId.",
    "Material repetition requires at least two grounded material targets.",
    `INVALID PLAN: ${invalidPlan}`,
    `OUTPUT SCHEMA: ${JSON.stringify(ROOM_COMPOSITION_PLAN_JSON_SCHEMA)}`,
  ].join(" ");
}

function joinedOutput(output: unknown): string {
  if (Array.isArray(output)) {
    return output.map((chunk) =>
      typeof chunk === "string"
        ? chunk
        : chunk && typeof chunk === "object" &&
            typeof (chunk as { text?: unknown }).text === "string"
          ? String((chunk as { text: string }).text)
          : "",
    ).join("");
  }
  return typeof output === "string" ? output : "";
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) =>
      `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function jsonObjectFromOutput(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (/my name is meta ai/i.test(trimmed)) {
    throw new Error("Room composition provider returned its canned identity response");
  }
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const objectMatch = /\{[\s\S]*\}/.exec(unwrapped);
  if (!objectMatch) {
    throw new Error("Room composition provider returned no JSON object");
  }
  return object(JSON.parse(objectMatch[0]), "root");
}

function mechanicallyNormalizeCompositionPayload(
  root: Record<string, unknown>,
  input: RoomCompositionPlannerInput,
): string[] {
  const normalizations: string[] = [];
  const authoritative = input.preservationRequirements.filter(
    (entry) => entry.mode === "exact" || entry.mode === "functional",
  );
  const assignmentIds = new Set(
    Array.isArray(root.visualAssignments)
      ? root.visualAssignments.flatMap((entry) =>
          entry && typeof entry === "object" && !Array.isArray(entry) &&
            typeof (entry as Record<string, unknown>).objectId === "string"
            ? [String((entry as Record<string, unknown>).objectId)]
            : [])
      : [],
  );
  const styling = root.stylingStrategy;
  const rawFillers = styling && typeof styling === "object" && !Array.isArray(styling) &&
      Array.isArray((styling as Record<string, unknown>).designerFillers)
    ? (styling as Record<string, unknown>).designerFillers as unknown[]
    : [];
  const fillers = rawFillers.flatMap((entry, index): DesignerFiller[] => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const filler = entry as Record<string, unknown>;
    const objectId = `designer-filler:${index + 1}`;
    if (filler.state !== "assigned" && filler.state !== "discarded") {
      filler.state = assignmentIds.has(objectId) ? "assigned" : "discarded";
      normalizations.push(`derived ${objectId} state as ${String(filler.state)}`);
    }
    try {
      return [normalizeFiller(filler, index)];
    } catch {
      return [];
    }
  });
  const sources = groundingSources(input, authoritative, fillers);
  if (Array.isArray(root.visualAssignments)) {
    for (const rawAssignment of root.visualAssignments) {
      if (!rawAssignment || typeof rawAssignment !== "object" || Array.isArray(rawAssignment)) continue;
      const assignment = rawAssignment as Record<string, unknown>;
      if (Array.isArray(assignment.compositionRoles)) {
        const original = assignment.compositionRoles.filter((role): role is string =>
          typeof role === "string");
        const lightingAliases = new Set([
          "practicallighting", "practical_lighting", "lighting", "task_lighting",
        ]);
        const valid = [...new Set(original.filter((role) =>
          VISUAL_ASSIGNMENT_ROLES.includes(role as VisualAssignmentRole)))];
        const removedLightingAlias = original.some((role) =>
          lightingAliases.has(role.replace(/\s+/g, "").toLowerCase()));
        if (removedLightingAlias) {
          if (valid.length === 0) valid.push("support");
          assignment.compositionRoles = valid;
          normalizations.push(
            `removed lighting-only role alias from ${String(assignment.objectId)}`,
          );
        } else if (valid.length !== original.length &&
          original.every((role) => VISUAL_ASSIGNMENT_ROLES.includes(role as VisualAssignmentRole))) {
          assignment.compositionRoles = valid;
          normalizations.push(`removed duplicate roles from ${String(assignment.objectId)}`);
        }
      }
    }
  }
  const heroElement = typeof root.heroElement === "string" ? root.heroElement : undefined;
  const heroObjectId = typeof root.heroObjectId === "string" ? root.heroObjectId : undefined;
  const heroFromId = heroObjectId
    ? sources.find((source) => source.objectId === heroObjectId)
    : undefined;
  const heroElementMatches = heroElement
    ? sources.filter((source) =>
        source.objectId === heroElement || source.label === heroElement)
    : [];
  const heroFromElement = heroElementMatches.length === 1
    ? heroElementMatches[0]
    : undefined;
  const heroSource = heroFromId ?? heroFromElement;
  if (heroSource) {
    if (root.heroObjectId !== heroSource.objectId) {
      root.heroObjectId = heroSource.objectId;
      normalizations.push(`derived heroObjectId ${heroSource.objectId}`);
    }
    if (heroFromId && root.heroElement !== heroSource.label) {
      root.heroElement = heroSource.label;
      normalizations.push(`normalized heroElement to ${heroSource.label}`);
    } else if (
      !heroFromId &&
      (root.heroElement === undefined || root.heroElement === heroSource.objectId)
    ) {
      root.heroElement = heroSource.label;
      normalizations.push(`normalized heroElement to ${heroSource.label}`);
    }
  }
  const materialStrategy = root.materialStrategy;
  if (materialStrategy && typeof materialStrategy === "object" &&
    !Array.isArray(materialStrategy)) {
    const applications = (materialStrategy as Record<string, unknown>).materialApplications;
    if (Array.isArray(applications)) {
      for (const rawApplication of applications) {
        if (!rawApplication || typeof rawApplication !== "object" ||
          Array.isArray(rawApplication)) continue;
        const application = rawApplication as Record<string, unknown>;
        if (!Array.isArray(application.targetObjectIds) &&
          typeof application.target === "string") {
          const matches = sources.filter((candidate) =>
            candidate.objectId === application.target ||
            candidate.label === application.target);
          const source = matches.length === 1 ? matches[0] : undefined;
          if (source && source.kind !== "architectural-feature") {
            application.targetObjectIds = [source.objectId];
            delete application.target;
            normalizations.push(`normalized material target to ${source.objectId}`);
          }
        }
      }
    }
  }
  const lighting = root.lightingStrategy;
  if (lighting && typeof lighting === "object" && !Array.isArray(lighting)) {
    const practical = (lighting as Record<string, unknown>).practicalLighting;
    if (Array.isArray(practical)) {
      for (const rawLight of practical) {
        if (!rawLight || typeof rawLight !== "object" || Array.isArray(rawLight)) continue;
        const light = rawLight as Record<string, unknown>;
        if (!light.sourceObjectId && typeof light.source === "string") {
          const matches = sources.filter((source) =>
            source.label === light.source);
          if (matches.length === 1) {
            light.sourceObjectId = matches[0].objectId;
            delete light.source;
            normalizations.push(`mapped practical light ${matches[0].label} to its objectId`);
          }
        }
      }
    }
  }
  return normalizations;
}

function parseCompositionResponse(
  raw: string,
  input: RoomCompositionPlannerInput,
  normalizations: string[] = [],
): RoomCompositionPlan {
  const parsed = jsonObjectFromOutput(raw);
  normalizations.push(...mechanicallyNormalizeCompositionPayload(parsed, input));
  return validateRoomCompositionPlan(parsed, input);
}

export async function planRoomComposition(
  input: RoomCompositionPlannerInput,
  log: PipelineLogger,
  predictionContext?: ScoutPredictionContext,
): Promise<RoomCompositionPlannerResult> {
  let prompt = compositionPrompt(input);
  const replicateToken = process.env.REPLICATE_API_TOKEN;
  const managedToken = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const managedBaseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  let lastError: unknown = new Error("No room composition planner is configured");
  let initialPlanRaw: string | undefined;
  let initialValidatorError: string | undefined;
  const deterministicNormalizations: string[] = [];
  let repairStatus: RoomCompositionPlannerResult["repairStatus"] = "not_needed";
  let scoutProducedPayload = false;

  if (replicateToken) {
    for (let attempt = 1; attempt <= COMPOSITION_ATTEMPTS; attempt += 1) {
      const scoutInput = {
        system_prompt:
          "You are North + Neighbor's deterministic room-composition planning API. Return valid JSON only.",
        prompt,
        temperature: 0,
        top_p: 1,
        max_tokens: 3200,
      };
      let raw = "";
      const attemptNormalizations: string[] = [];
      try {
        const result = await runScoutPrediction({
          stage: "composition-plan",
          attempt,
          input: scoutInput,
          token: replicateToken,
          context: predictionContext ?? { log },
        });
        raw = joinedOutput(result.output);
        scoutProducedPayload = raw.trim().length > 0;
        if (attempt === 2 && initialPlanRaw) {
          const repairedObject = jsonObjectFromOutput(raw);
          mechanicallyNormalizeCompositionPayload(repairedObject, input);
          if (canonicalJson(repairedObject) === canonicalJson(JSON.parse(initialPlanRaw))) {
            repairStatus = "unchanged_invalid_payload";
            throw new Error("Room composition repair returned unchanged invalid payload");
          }
          repairStatus = "changed";
        }
        return {
          plan: parseCompositionResponse(raw, input, attemptNormalizations),
          plannerProvider: "scout",
          plannerFallbackUsed: false,
          repairUsed: attempt === 2,
          deterministicNormalizations: [
            ...deterministicNormalizations,
            ...attemptNormalizations,
          ],
          repairStatus,
          ...(attempt === 2 ? { repairedPlanRaw: raw } : {}),
          ...(initialPlanRaw ? { initialPlanRaw } : {}),
          ...(initialValidatorError ? { initialValidatorError } : {}),
          ...(attempt === 2 ? { repairedPlanRaw: raw } : {}),
        };
      } catch (error) {
        lastError = error;
        if (attempt === 1 && raw) {
          const invalidObject = jsonObjectFromOutput(raw);
          deterministicNormalizations.push(
            ...mechanicallyNormalizeCompositionPayload(invalidObject, input),
          );
          initialPlanRaw = JSON.stringify(invalidObject);
          initialValidatorError = String(error);
          prompt = compositionRepairPrompt(input, initialPlanRaw, String(error));
        }
        await annotateScoutPrediction(
          predictionContext,
          "composition-plan",
          attempt,
          scoutInput,
          { retryReason: attempt < COMPOSITION_ATTEMPTS ? String(error) : undefined },
        );
        log.info(
          { attempt, err: String(error) },
          "Scout room-composition plan was unusable",
        );
        if (error instanceof ScoutPredictionError && !error.retryable) {
          throw error;
        }
      }
    }
  }
  if (replicateToken && scoutProducedPayload) {
    throw lastError;
  }

  if (managedToken && managedBaseUrl) {
    if (replicateToken) {
      const scoutInput = {
        system_prompt:
          "You are North + Neighbor's deterministic room-composition planning API. Return valid JSON only.",
        prompt,
        temperature: 0,
        top_p: 1,
        max_tokens: 3200,
      };
      await annotateScoutPrediction(
        predictionContext,
        "composition-plan",
        COMPOSITION_ATTEMPTS,
        scoutInput,
        { fallbackReason: String(lastError) },
      );
    }
    const response = await fetch(
      `${managedBaseUrl.replace(/\/$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${managedToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-5.4-mini",
          messages: [
            {
              role: "system",
              content:
                "You are North + Neighbor's deterministic room-composition planning API.",
            },
            { role: "user", content: prompt },
          ],
          response_format: { type: "json_object" },
          max_completion_tokens: 4000,
        }),
        signal: AbortSignal.timeout(90_000),
      },
    );
    if (!response.ok) {
      const responseBody = (await response.text()).slice(0, 2000);
      log.info({
        fallbackProvider: "managed",
        requestSchemaKeys: Object.keys(ROOM_COMPOSITION_PLAN_JSON_SCHEMA.properties),
        responseFormat: "json_object",
        httpStatus: response.status,
        responseBody,
      }, "Managed room-composition fallback rejected the request");
      throw new Error(
        `Managed room composition unavailable (${response.status}): ${responseBody}`,
      );
    }
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    return {
      plan: parseCompositionResponse(
        joinedOutput(payload.choices?.[0]?.message?.content),
        input,
      ),
      plannerProvider: "managed",
      plannerFallbackUsed: Boolean(replicateToken),
      deterministicNormalizations,
      repairStatus,
    };
  }

  throw lastError;
}

export function compositionLogSummary(
  result: RoomCompositionPlannerResult,
): Record<string, unknown> {
  const plan = result.plan;
  return {
    plannerProvider: result.plannerProvider,
    plannerFallbackUsed: result.plannerFallbackUsed,
    heroElement: plan.heroElement,
    compositionRoles: plan.compositionRoles,
    compositionNeeds: plan.compositionNeeds,
    foreground: plan.visualHierarchy.foreground,
    midground: plan.visualHierarchy.midground,
    background: plan.visualHierarchy.background,
    verticalAccents: plan.visualHierarchy.verticalAccents,
    selectedDesignerFillers: plan.stylingStrategy.designerFillers.map((filler) => ({
      category: filler.category,
      purpose: filler.purpose,
      placement: filler.placement,
    })),
    negativeSpaceInstructions: plan.stylingStrategy.negativeSpaceInstructions,
    preservationModes: plan.preservedItems,
    lightingStrategy: plan.lightingStrategy,
  };
}