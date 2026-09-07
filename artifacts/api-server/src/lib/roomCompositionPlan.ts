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
const SUPPORTING_FILLER_CATEGORIES = [
  "plant", "books", "ceramic", "textile", "small_lighting", "desk_accessory", "floating_shelf",
] as const;
const PRIORITIES = ["low", "medium", "high"] as const;
const RENDER_EXPECTATIONS = ["required_visible", "composition_support", "supporting", "optional"] as const;
const INTERVENTION_TIERS = ["primary", "supporting", "micro"] as const;
const SCALE_CLASSES = ["large", "medium", "small"] as const;
const COVERAGE_STATUSES = ["resolved", "weak", "missing", "not_needed"] as const;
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
export type RenderExpectation = (typeof RENDER_EXPECTATIONS)[number];
export type InterventionTier = (typeof INTERVENTION_TIERS)[number];
export type ScaleClass = (typeof SCALE_CLASSES)[number];
export type CoverageStatus = (typeof COVERAGE_STATUSES)[number];

export interface DesignerFiller {
  /** Code-owned stable identity. Legacy persisted plans may omit this. */
  id?: string;
  category: DesignerFillerCategory;
  purpose: string;
  placement: string;
  visualPriority: (typeof PRIORITIES)[number];
  shoppable: false;
  state: "assigned" | "discarded";
  /** Whether this intervention must be legible in the rendered composition. */
  /** Legacy payloads may use prose/hyphenated values; validation normalizes them. */
  renderExpectation?: RenderExpectation | string;
  /** Natural-language style contribution used by the renderer compiler. */
  styleSignal?: string;
  /** Natural-language explanation of what off-style signal this offsets. */
  counterbalanceRole?: string;
  interventionTier?: InterventionTier;
  scaleClass?: ScaleClass;
}

export interface CompositionRichness {
  foregroundAnchor: CoverageStatus;
  functionalHero: CoverageStatus;
  backgroundAnchor: CoverageStatus;
  verticalLayer: CoverageStatus;
  softnessLayer: CoverageStatus;
  supportingDecorLayer: CoverageStatus;
  materialRepetition: CoverageStatus;
  scaleVariation: CoverageStatus;
  asymmetry: CoverageStatus;
}

export interface SurfaceStylingPlan {
  surfaceObjectId: string;
  stylingDensity: "minimal" | "restrained" | "layered";
  arrangement: "asymmetric" | "balanced";
  elements: string[];
}

export interface ScaleDistribution {
  large: number;
  medium: number;
  small: number;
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
    styleCounterbalance?: {
      dominantRisk: "none" | (typeof STYLE_RISKS)[number];
      strength: "none" | "light" | "moderate" | "strong";
      rationale: string;
    };
    /** Required for newly assembled plans; legacy persisted plans may omit these. */
    styleRiskSignals?: StyleRiskSignal[];
    styleResponse?: StyleResponse;
  };
  lightingStrategy: {
    daylight: string;
    practicalLighting: PracticalLightingApplication[];
    exposureIntent: string;
    shadowIntent: string;
  };
  preservedItems: PreservationRequirement[];
  compositionSummary: string;
  compositionRichnessBefore?: CompositionRichness;
  compositionRichnessAfter?: CompositionRichness;
  supportingInterventionsAdded?: DesignerFiller[];
  surfaceStylingPlans?: SurfaceStylingPlan[];
  scaleDistribution?: ScaleDistribution;
  functionalClutterRefinements?: string[];
}

export interface RoomCompositionPlannerResult {
  plan: RoomCompositionPlan;
  /** Small Scout-authored input retained for audit; the final plan is code assembled. */
  designDecisions?: CompositionDesignDecisions;
  rawDesignDecisions?: string;
  strategyResolutions?: StrategyResolutionRecord[];
  plannerProvider: CompositionPlannerProvider;
  plannerFallbackUsed: boolean;
  repairUsed?: boolean;
  initialPlanRaw?: string;
  initialValidatorError?: string;
  repairedPlanRaw?: string;
  deterministicNormalizations?: string[];
  repairStatus?: "not_needed" | "changed" | "unchanged_invalid_payload";
}

export interface StrategyResolutionRecord {
  strategy: "foregroundStrategy" | "softnessStrategy" | "verticalBalanceStrategy" | "wallBalanceStrategy";
  original: string;
  resolved: string;
  reason: string;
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
    id: { type: "string" },
    category: { type: "string", enum: FILLER_CATEGORIES },
    purpose: { type: "string" },
    placement: { type: "string" },
    visualPriority: { type: "string", enum: PRIORITIES },
    shoppable: { type: "boolean", enum: [false] },
    state: { type: "string", enum: ["assigned", "discarded"] },
    renderExpectation: { type: "string", enum: RENDER_EXPECTATIONS },
    styleSignal: { type: "string" },
    counterbalanceRole: { type: "string" },
    interventionTier: { type: "string", enum: INTERVENTION_TIERS },
    scaleClass: { type: "string", enum: SCALE_CLASSES },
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
    heroObjectId: { type: "string", minLength: 1 },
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
        styleCounterbalance: {
          type: "object",
          additionalProperties: false,
          required: ["dominantRisk", "strength", "rationale"],
          properties: {
            dominantRisk: {
              type: "string",
              enum: ["none", "farmhouse", "rustic", "traditional", "boho", "generic_beige", "cold_minimal"],
            },
            strength: {
              type: "string",
              enum: ["none", "light", "moderate", "strong"],
            },
            rationale: { type: "string", minLength: 1 },
          },
        },
        styleRiskSignals: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["source", "risk", "strength", "rationale"],
            properties: {
              source: {
                type: "string",
                enum: ["architecture", "catalog", "preserved_furniture", "finishes"],
              },
              risk: {
                type: "string",
                enum: ["farmhouse", "rustic", "traditional", "boho", "generic_beige", "cold_minimal"],
              },
              strength: { type: "string", enum: ["light", "moderate", "strong"] },
              rationale: { type: "string", minLength: 1 },
            },
          },
        },
        styleResponse: {
          type: "object",
          additionalProperties: false,
          required: ["forms", "artDirection", "textileDirection", "objectDirection", "greeneryDirection"],
          properties: {
            forms: { type: "string", minLength: 1 },
            artDirection: { type: "string", minLength: 1 },
            textileDirection: { type: "string", minLength: 1 },
            objectDirection: { type: "string", minLength: 1 },
            greeneryDirection: { type: "string", minLength: 1 },
          },
        },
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
  const id = filler.id === undefined ? undefined : text(filler.id, `designerFillers[${index}].id`, 80);
  const category = text(filler.category, `designerFillers[${index}].category`, 40);
  const purpose = text(filler.purpose, `designerFillers[${index}].purpose`, 240);
  const placement = text(filler.placement, `designerFillers[${index}].placement`, 240);
  const styleSignal = optionalText(filler.styleSignal, `designerFillers[${index}].styleSignal`);
  const counterbalanceRole = optionalText(
    filler.counterbalanceRole,
    `designerFillers[${index}].counterbalanceRole`,
  );
  if (!FILLER_CATEGORIES.includes(category as DesignerFillerCategory)) {
    throw new Error(`Room composition designer filler category "${category}" is invalid`);
  }
  if (!PRIORITIES.includes(filler.visualPriority as DesignerFiller["visualPriority"])) {
    throw new Error("Room composition designer filler visualPriority is invalid");
  }
  if (filler.shoppable !== false) {
    throw new Error("Room composition designer fillers must never be shoppable");
  }
  const renderExpectation = filler.renderExpectation === undefined
    ? (filler.state === "assigned" &&
      ["art", "plant", "rug", "textile", "small_lighting", "generic_soft_seating"]
        .includes(category)
        ? "required_visible"
        : "supporting")
    : text(filler.renderExpectation, `designerFillers[${index}].renderExpectation`, 40);
  if (!RENDER_EXPECTATIONS.includes(renderExpectation as RenderExpectation)) {
    throw new Error("Room composition designer filler renderExpectation is invalid");
  }
  const state = filler.state === "discarded" ? "discarded" : "assigned";
  const interventionTier = filler.interventionTier === undefined
    ? (renderExpectation === "required_visible" ? "primary" : "supporting")
    : text(filler.interventionTier, `designerFillers[${index}].interventionTier`, 20);
  const scaleClass = filler.scaleClass === undefined
    ? (interventionTier === "primary" ? "large" : "small")
    : text(filler.scaleClass, `designerFillers[${index}].scaleClass`, 20);
  if (!INTERVENTION_TIERS.includes(interventionTier as InterventionTier)) {
    throw new Error("Room composition designer filler interventionTier is invalid");
  }
  if (!SCALE_CLASSES.includes(scaleClass as ScaleClass)) {
    throw new Error("Room composition designer filler scaleClass is invalid");
  }
  if (looksLikeSpatialInstruction(purpose) || looksLikeSpatialInstruction(placement)) {
    throw new Error("Room composition spatial constraints cannot become designer fillers");
  }
  return {
    ...(id ? { id } : {}),
    category: category as DesignerFillerCategory,
    purpose,
    placement,
    visualPriority: filler.visualPriority as DesignerFiller["visualPriority"],
    shoppable: false,
    state,
    renderExpectation: renderExpectation as RenderExpectation,
    interventionTier: interventionTier as InterventionTier,
    scaleClass: scaleClass as ScaleClass,
    ...(styleSignal ? { styleSignal } : {}),
    ...(counterbalanceRole ? { counterbalanceRole } : {}),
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

function isMajorPreservedFurnishing(label: string): boolean {
  if (/\b(desk lamp|monitor arm|computer monitor|desktop monitor|laptop)\b/i.test(label)) {
    return false;
  }
  return /\b(desk|workstation|table|chair|sofa|bench|cabinet|console|bookcase|shelf)\b/i
    .test(label);
}

function aliasMatches(value: string, alias: string): boolean {
  const valueTokens = new Set(tokens(value));
  const aliasTokens = tokens(alias);
  if (aliasTokens.length === 0) return false;
  const shared = aliasTokens.filter((token) => valueTokens.has(token)).length;
  return shared >= Math.min(2, aliasTokens.length);
}

function groundingSources(
  input: Pick<RoomCompositionPlannerInput, "selectedProducts" | "roomAnalysis"> &
    Partial<Pick<RoomCompositionPlannerInput, "layoutPlan">>,
  preservedItems: PreservationRequirement[],
  fillers: DesignerFiller[],
): GroundingSource[] {
  const acceptedProductIds = input.layoutPlan
    ? new Set(input.layoutPlan.placements.map((placement) => placement.productId))
    : undefined;
  const products = input.selectedProducts
    .filter((product) => !product.isPlaceholder && product.id &&
      (!acceptedProductIds || acceptedProductIds.has(product.id)))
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
        isMajorPreservedFurnishing(entry.item)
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
    objectId: `designer-filler:${filler.id ?? index + 1}`,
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
  const normalizedStyleCounterbalance = styling.styleCounterbalance
    ? (() => {
        const value = object(styling.styleCounterbalance, "stylingStrategy.styleCounterbalance");
        const dominantRisk = text(
          value.dominantRisk,
          "stylingStrategy.styleCounterbalance.dominantRisk",
          40,
        );
        const strength = text(
          value.strength,
          "stylingStrategy.styleCounterbalance.strength",
          40,
        );
        if (!(dominantRisk === "none" || STYLE_RISKS.includes(
          dominantRisk as StyleRiskSignal["risk"],
        ))) {
          throw new Error("Room composition style counterbalance risk is invalid");
        }
        if (!["none", "light", "moderate", "strong"].includes(
          strength,
        )) {
          throw new Error("Room composition style counterbalance strength is invalid");
        }
        return {
          dominantRisk:
            dominantRisk as "none" | StyleRiskSignal["risk"],
          strength:
            strength as "none" | "light" | "moderate" | "strong",
          rationale: text(
            value.rationale,
            "stylingStrategy.styleCounterbalance.rationale",
            500,
          ),
        };
      })()
    : undefined;
  const styleRiskSignals = styling.styleRiskSignals === undefined
    ? undefined
    : (() => {
        if (!Array.isArray(styling.styleRiskSignals)) {
          throw new Error("Room composition stylingStrategy.styleRiskSignals must be an array");
        }
        return styling.styleRiskSignals.map((entry, index): StyleRiskSignal => {
          const signal = object(entry, `stylingStrategy.styleRiskSignals[${index}]`);
          const keys = Object.keys(signal);
          if (keys.length !== 4 || keys.some((key) => !["source", "risk", "strength", "rationale"].includes(key))) {
            throw new Error(`Room composition stylingStrategy.styleRiskSignals[${index}] has unsupported fields`);
          }
          const source = text(signal.source, `stylingStrategy.styleRiskSignals[${index}].source`, 80);
          const risk = text(signal.risk, `stylingStrategy.styleRiskSignals[${index}].risk`, 80);
          if (!STYLE_RISK_SOURCES.includes(source as StyleRiskSignal["source"]) ||
            !STYLE_RISKS.includes(risk as StyleRiskSignal["risk"]) ||
            !STYLE_RISK_STRENGTHS.includes(signal.strength as StyleRiskSignal["strength"])) {
            throw new Error(`Room composition stylingStrategy.styleRiskSignals[${index}] is invalid`);
          }
          return { source: source as StyleRiskSignal["source"], risk: risk as StyleRiskSignal["risk"],
            strength: signal.strength as StyleRiskSignal["strength"],
            rationale: text(signal.rationale, `stylingStrategy.styleRiskSignals[${index}].rationale`, 500) };
        });
      })();
  const styleResponse = styling.styleResponse === undefined ? undefined : (() => {
    const response = object(styling.styleResponse, "stylingStrategy.styleResponse");
    const fields = ["forms", "artDirection", "textileDirection", "objectDirection", "greeneryDirection"] as const;
    if (Object.keys(response).length !== fields.length || Object.keys(response).some((key) => !fields.includes(key as typeof fields[number]))) {
      throw new Error("Room composition stylingStrategy.styleResponse has unsupported fields");
    }
    return Object.fromEntries(fields.map((field) => [field, text(response[field], `stylingStrategy.styleResponse.${field}`, 240)])) as unknown as StyleResponse;
  })();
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
    const filler = source.kind === "designer-filler"
      ? designerFillers.find((entry, index) =>
        `designer-filler:${entry.id ?? index + 1}` === source.objectId)
      : undefined;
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
    const objectId = `designer-filler:${filler.id ?? index + 1}`;
    const assigned = visualAssignments.some((entry) => entry.objectId === objectId);
    if (filler.id) {
      const floorOrSurfaceFiller = [
        "rug", "plant", "generic_soft_seating", "small_lighting",
      ].includes(filler.category);
      if (
        floorOrSurfaceFiller &&
        !/\b(clear|outside|contained|without obstruct\w*)\b/i.test(filler.placement)
      ) {
        validationErrors.push(
          `Code-owned filler "${objectId}" lacks an explicit safe-placement constraint`,
        );
      }
      if (
        ["art", "floating_shelf"].includes(filler.category) &&
        !filler.placement.includes(input.layoutPlan.roomSummary.focalWall.wallId)
      ) {
        validationErrors.push(
          `Code-owned wall filler "${objectId}" is not tied to the validated focal wall`,
        );
      }
      if (filler.category === "rug") {
        const safeRegion = findSafeRugRegion(input);
        if (
          !safeRegion ||
          !filler.placement.includes(safeRegion.id) ||
          filler.placement !== safeRugPlacement(safeRegion)
        ) {
          validationErrors.push(
            `Code-owned rug filler "${objectId}" is not tied to the validated rug-safe region`,
          );
        }
      }
    }
    if (filler.state === "discarded" && assigned) {
      validationErrors.push(`Discarded filler "${objectId}" cannot have a visual assignment`);
    }
    if (filler.state === "assigned" && !assigned) {
      validationErrors.push(`Assigned filler "${objectId}" requires a visual assignment`);
    }
  }
  const objectDispositions: ObjectDisposition[] = eligibleSources.map((source) => {
    const assigned = visualAssignments.some((entry) => entry.objectId === source.objectId);
    const filler = source.kind === "designer-filler"
      ? designerFillers.find((entry, index) =>
        `designer-filler:${entry.id ?? index + 1}` === source.objectId)
      : undefined;
    const discarded = filler?.state === "discarded";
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
    filler.state === "discarded" ? [`designer-filler:${filler.id ?? index + 1}`] : []));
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
  const needDeclaredNotNeeded = (field: keyof CompositionNeeds): boolean => {
    const rawNeed = needs[field];
    return Boolean(
      rawNeed &&
      typeof rawNeed === "object" &&
      !Array.isArray(rawNeed) &&
      (rawNeed as Record<string, unknown>).status === "not_needed",
    );
  };
  const evidenceFor = (
    field: keyof CompositionNeeds,
    predicate: (assignment: VisualAssignment) => boolean,
  ): CompositionNeed => {
    const evidenceObjectIds = visualAssignments.filter(predicate).map((entry) => entry.objectId);
    if (evidenceObjectIds.length === 0) {
      if (needDeclaredNotNeeded(field)) {
        return { status: "not_needed", evidenceObjectIds: [] };
      }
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
      status: practicalLighting.length > 0 ? "resolved" : "not_needed",
      evidenceObjectIds: [...new Set(practicalLighting.map((entry) => entry.sourceObjectId))],
    },
    materialRepetition: {
      status: "resolved",
      evidenceObjectIds: materialEvidence,
    },
  };
  if (
    compositionNeeds.practicalLighting.evidenceObjectIds.length === 0 &&
    !needDeclaredNotNeeded("practicalLighting")
  ) {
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
      ...(normalizedStyleCounterbalance
        ? { styleCounterbalance: normalizedStyleCounterbalance }
        : {}),
      ...(styleRiskSignals ? { styleRiskSignals } : {}),
      ...(styleResponse ? { styleResponse } : {}),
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
      id: `designer-filler:${filler.id ?? index + 1}`,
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

async function legacyPlanRoomComposition(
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

const FOREGROUND_STRATEGIES = [
  "rug_grounding", "soft_seating", "rug_and_soft_seating", "existing_foreground", "none_needed",
] as const;
const BALANCE_STRATEGIES = [
  "plant", "art", "shelf_styling", "existing_architecture", "none_needed",
] as const;
const WALL_STRATEGIES = [
  "art", "shelf_styling", "console_styling", "existing_architecture", "none_needed",
] as const;
const SOFTNESS_STRATEGIES = [
  "rug", "upholstered_seating", "textiles", "existing_softness", "none_needed",
] as const;
const STYLING_INTENSITIES = ["minimal", "restrained", "layered"] as const;
const TRANSFORMATION_OPPORTUNITIES = ["low", "moderate", "high"] as const;
const STYLE_RISKS = [
  "farmhouse", "rustic", "traditional", "boho", "generic_beige", "cold_minimal",
] as const;
const STYLE_RISK_SOURCES = ["architecture", "catalog", "preserved_furniture", "finishes"] as const;
const STYLE_RISK_STRENGTHS = ["light", "moderate", "strong"] as const;

export interface StyleRiskSignal {
  source: (typeof STYLE_RISK_SOURCES)[number];
  risk: (typeof STYLE_RISKS)[number];
  strength: (typeof STYLE_RISK_STRENGTHS)[number];
  rationale: string;
}

export interface StyleResponse {
  forms: string;
  artDirection: string;
  textileDirection: string;
  objectDirection: string;
  greeneryDirection: string;
}

export interface CompositionDesignDecisions {
  heroObjectId: string;
  transformationOpportunity: (typeof TRANSFORMATION_OPPORTUNITIES)[number];
  transformationRationale?: string;
  styleRiskSignals: StyleRiskSignal[];
  styleResponse: StyleResponse;
  foregroundStrategy: (typeof FOREGROUND_STRATEGIES)[number];
  verticalBalanceStrategy: (typeof BALANCE_STRATEGIES)[number];
  wallBalanceStrategy: (typeof WALL_STRATEGIES)[number];
  softnessStrategy: (typeof SOFTNESS_STRATEGIES)[number];
  materialIntent: {
    dominantWoodRelationship: string;
    textileIntent: string;
    groundingMaterialIntent: string;
    accentMaterialIntent?: string;
  };
  lightingIntent: {
    useExistingDeskLamp: boolean;
    addSmallLighting: boolean;
    exposureIntent: string;
    shadowIntent: string;
  };
  stylingIntensity: (typeof STYLING_INTENSITIES)[number];
  supportingLayerNeeded: boolean;
  supportingLayerRationale: string;
  supportingInterventions: Array<{
    category: DesignerFillerCategory;
    purpose: string;
    scaleClass: ScaleClass;
  }>;
  functionalClutterRefinements: string[];
  rationale: string;
}

export const COMPOSITION_DESIGN_DECISIONS_JSON_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["heroObjectId", "transformationOpportunity", "styleRiskSignals", "styleResponse", "foregroundStrategy", "verticalBalanceStrategy", "wallBalanceStrategy",
    "softnessStrategy", "materialIntent", "lightingIntent", "stylingIntensity", "supportingLayerNeeded",
    "supportingLayerRationale", "supportingInterventions", "functionalClutterRefinements", "rationale"],
  properties: {
    heroObjectId: { type: "string" },
    transformationOpportunity: { type: "string", enum: TRANSFORMATION_OPPORTUNITIES },
    transformationRationale: { type: "string", minLength: 1 },
    styleRiskSignals: { type: "array", items: { type: "object", additionalProperties: false,
      required: ["source", "risk", "strength", "rationale"],
      properties: { source: { type: "string", enum: STYLE_RISK_SOURCES }, risk: { type: "string", enum: STYLE_RISKS },
        strength: { type: "string", enum: STYLE_RISK_STRENGTHS }, rationale: { type: "string", minLength: 1 } } } },
    styleResponse: { type: "object", additionalProperties: false,
      required: ["forms", "artDirection", "textileDirection", "objectDirection", "greeneryDirection"],
      properties: { forms: { type: "string", minLength: 1 }, artDirection: { type: "string", minLength: 1 },
        textileDirection: { type: "string", minLength: 1 }, objectDirection: { type: "string", minLength: 1 },
        greeneryDirection: { type: "string", minLength: 1 } } },
    foregroundStrategy: { type: "string", enum: FOREGROUND_STRATEGIES },
    verticalBalanceStrategy: { type: "string", enum: BALANCE_STRATEGIES },
    wallBalanceStrategy: { type: "string", enum: WALL_STRATEGIES },
    softnessStrategy: { type: "string", enum: SOFTNESS_STRATEGIES },
    materialIntent: { type: "object", additionalProperties: false,
      required: ["dominantWoodRelationship", "textileIntent", "groundingMaterialIntent"],
      properties: {
        dominantWoodRelationship: { type: "string", minLength: 1 },
        textileIntent: { type: "string", minLength: 1 },
        groundingMaterialIntent: { type: "string", minLength: 1 },
        accentMaterialIntent: { type: "string", minLength: 1 },
      } },
    lightingIntent: { type: "object", additionalProperties: false,
      required: ["useExistingDeskLamp", "addSmallLighting", "exposureIntent", "shadowIntent"],
      properties: { useExistingDeskLamp: { type: "boolean" }, addSmallLighting: { type: "boolean" },
        exposureIntent: { type: "string", minLength: 1 },
        shadowIntent: { type: "string", minLength: 1 } } },
    stylingIntensity: { type: "string", enum: STYLING_INTENSITIES },
    supportingLayerNeeded: { type: "boolean" },
    supportingLayerRationale: { type: "string", minLength: 1 },
    supportingInterventions: {
      type: "array", maxItems: 4,
      items: {
        type: "object", additionalProperties: false,
        required: ["category", "purpose", "scaleClass"],
        properties: {
          category: { type: "string", enum: SUPPORTING_FILLER_CATEGORIES },
          purpose: { type: "string", minLength: 1 },
          scaleClass: { type: "string", enum: SCALE_CLASSES },
        },
      },
    },
    functionalClutterRefinements: {
      type: "array", maxItems: 4, items: { type: "string", minLength: 1 },
    },
    rationale: { type: "string", minLength: 1 },
  },
} as const;

function decision(
  value: unknown,
  eligibleHeroes: string[],
  requiredHeroObjectId?: string,
): CompositionDesignDecisions {
  const root = object(value, "design decisions");
  const assertOnlyKeys = (
    record: Record<string, unknown>,
    allowed: string[],
    field: string,
  ) => {
    const unexpected = Object.keys(record).filter((key) => !allowed.includes(key));
    if (unexpected.length > 0) {
      throw new Error(`Composition decision ${field} has unexpected fields: ${unexpected.join(", ")}`);
    }
  };
  assertOnlyKeys(root, [
    "heroObjectId", "transformationOpportunity", "transformationRationale", "styleRiskSignals", "styleResponse",
    "foregroundStrategy", "verticalBalanceStrategy",
    "wallBalanceStrategy", "softnessStrategy", "materialIntent",
    "lightingIntent", "stylingIntensity", "supportingLayerNeeded",
    "supportingLayerRationale", "supportingInterventions", "functionalClutterRefinements", "rationale",
  ], "root");
  const choice = <T extends readonly string[]>(value: unknown, field: string, options: T): T[number] => {
    const selected = text(value, field, 80);
    if (!options.includes(selected)) throw new Error(`Composition decision ${field} is invalid`);
    return selected as T[number];
  };
  const materials = object(root.materialIntent, "materialIntent");
  const lighting = object(root.lightingIntent, "lightingIntent");
  assertOnlyKeys(materials, [
    "dominantWoodRelationship", "textileIntent",
    "groundingMaterialIntent", "accentMaterialIntent",
  ], "materialIntent");
  assertOnlyKeys(lighting, [
    "useExistingDeskLamp", "addSmallLighting", "exposureIntent", "shadowIntent",
  ], "lightingIntent");
  if (!Array.isArray(root.styleRiskSignals)) {
    throw new Error("Composition decision styleRiskSignals must be an array");
  }
  const styleRiskSignals = root.styleRiskSignals.map((entry, index): StyleRiskSignal => {
    const signal = object(entry, `styleRiskSignals[${index}]`);
    assertOnlyKeys(signal, ["source", "risk", "strength", "rationale"], `styleRiskSignals[${index}]`);
    const source = choice(signal.source, `styleRiskSignals[${index}].source`, STYLE_RISK_SOURCES);
    const risk = choice(signal.risk, `styleRiskSignals[${index}].risk`, STYLE_RISKS);
    const strength = choice(
      signal.strength,
      `styleRiskSignals[${index}].strength`,
      STYLE_RISK_STRENGTHS,
    );
    return { source, risk, strength,
      rationale: text(signal.rationale, `styleRiskSignals[${index}].rationale`, 500) };
  });
  const styleResponse = object(root.styleResponse, "styleResponse");
  assertOnlyKeys(styleResponse, [
    "forms", "artDirection", "textileDirection", "objectDirection", "greeneryDirection",
  ], "styleResponse");
  const heroObjectId = text(root.heroObjectId, "heroObjectId", 240);
  if (!eligibleHeroes.includes(heroObjectId)) throw new Error("Composition decision heroObjectId is not eligible");
  if (requiredHeroObjectId && heroObjectId !== requiredHeroObjectId) {
    throw new Error(`Composition decision heroObjectId must be ${requiredHeroObjectId}`);
  }
  if (typeof lighting.useExistingDeskLamp !== "boolean" || typeof lighting.addSmallLighting !== "boolean") {
    throw new Error("Composition decision lighting booleans are invalid");
  }
  if (typeof root.supportingLayerNeeded !== "boolean" ||
    !Array.isArray(root.supportingInterventions) ||
    !Array.isArray(root.functionalClutterRefinements)) {
    throw new Error("Composition decision supporting-layer fields are invalid");
  }
  const supportingInterventions = root.supportingInterventions.slice(0, 4).map((entry, index) => {
    const intervention = object(entry, `supportingInterventions[${index}]`);
    assertOnlyKeys(intervention, ["category", "purpose", "scaleClass"], `supportingInterventions[${index}]`);
    return {
      category: choice(
        intervention.category,
        `supportingInterventions[${index}].category`,
        SUPPORTING_FILLER_CATEGORIES,
      ),
      purpose: text(intervention.purpose, `supportingInterventions[${index}].purpose`, 240),
      scaleClass: choice(intervention.scaleClass, `supportingInterventions[${index}].scaleClass`, SCALE_CLASSES),
    };
  });
  if (!root.supportingLayerNeeded && supportingInterventions.length > 0) {
    throw new Error("Composition decision cannot add supporting interventions when supportingLayerNeeded is false");
  }
  return {
    heroObjectId,
    transformationOpportunity: choice(
      root.transformationOpportunity,
      "transformationOpportunity",
      TRANSFORMATION_OPPORTUNITIES,
    ),
    ...(root.transformationRationale === undefined
      ? {}
      : {
          transformationRationale: text(
            root.transformationRationale,
            "transformationRationale",
            500,
          ),
        }),
    styleRiskSignals,
    styleResponse: {
      forms: text(styleResponse.forms, "styleResponse.forms", 240),
      artDirection: text(styleResponse.artDirection, "styleResponse.artDirection", 240),
      textileDirection: text(styleResponse.textileDirection, "styleResponse.textileDirection", 240),
      objectDirection: text(styleResponse.objectDirection, "styleResponse.objectDirection", 240),
      greeneryDirection: text(styleResponse.greeneryDirection, "styleResponse.greeneryDirection", 240),
    },
    foregroundStrategy: choice(root.foregroundStrategy, "foregroundStrategy", FOREGROUND_STRATEGIES),
    verticalBalanceStrategy: choice(root.verticalBalanceStrategy, "verticalBalanceStrategy", BALANCE_STRATEGIES),
    wallBalanceStrategy: choice(root.wallBalanceStrategy, "wallBalanceStrategy", WALL_STRATEGIES),
    softnessStrategy: choice(root.softnessStrategy, "softnessStrategy", SOFTNESS_STRATEGIES),
    materialIntent: {
      dominantWoodRelationship: text(materials.dominantWoodRelationship, "dominantWoodRelationship", 240),
      textileIntent: text(materials.textileIntent, "textileIntent", 240),
      groundingMaterialIntent: text(materials.groundingMaterialIntent, "groundingMaterialIntent", 240),
      ...(materials.accentMaterialIntent ? { accentMaterialIntent: text(materials.accentMaterialIntent, "accentMaterialIntent", 240) } : {}),
    },
    lightingIntent: { useExistingDeskLamp: lighting.useExistingDeskLamp, addSmallLighting: lighting.addSmallLighting,
      exposureIntent: text(lighting.exposureIntent, "exposureIntent", 240), shadowIntent: text(lighting.shadowIntent, "shadowIntent", 240) },
    stylingIntensity: choice(root.stylingIntensity, "stylingIntensity", STYLING_INTENSITIES),
    supportingLayerNeeded: root.supportingLayerNeeded,
    supportingLayerRationale: text(root.supportingLayerRationale, "supportingLayerRationale", 500),
    supportingInterventions,
    functionalClutterRefinements: root.functionalClutterRefinements.slice(0, 4)
      .map((entry, index) => text(entry, `functionalClutterRefinements[${index}]`, 180)),
    rationale: text(root.rationale, "rationale", 500),
  };
}

function addFiller(fillers: DesignerFiller[], id: string, category: DesignerFillerCategory, purpose: string, placement: string, priority: DesignerFiller["visualPriority"]) {
  if (!fillers.some((entry) => entry.id === id)) fillers.push({
    id, category, purpose, placement, visualPriority: priority, shoppable: false, state: "assigned",
    renderExpectation: ["art", "plant", "rug", "textile", "small_lighting", "generic_soft_seating"].includes(category)
      ? "required_visible" : "composition_support",
  });
}

interface SafeRugRegion {
  id: "deterministic-rug-safe-region";
  x: number;
  y: number;
  width: number;
  depth: number;
}

function normalizedRectsOverlap(
  left: { x: number; y: number; width: number; depth: number },
  right: { x: number; y: number; width: number; depth: number },
): boolean {
  return left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.depth &&
    left.y + left.depth > right.y;
}

function findSafeRugRegion(input: RoomCompositionPlannerInput): SafeRugRegion | null {
  const blocked = [
    ...input.layoutPlan.roomSummary.circulationZones,
    ...input.layoutPlan.roomSummary.noPlacementZones,
    ...input.layoutPlan.roomSummary.doors,
    ...input.layoutPlan.roomSummary.closetsBuiltIns,
  ];
  const safe = (candidate: SafeRugRegion) =>
    candidate.x >= 0 &&
    candidate.y >= 0 &&
    candidate.x + candidate.width <= 1 &&
    candidate.y + candidate.depth <= 1 &&
    !blocked.some((region) => normalizedRectsOverlap(candidate, region));
  for (const zone of input.layoutPlan.roomSummary.recommendedFurnitureZones) {
    if (zone.width < 0.24 || zone.depth < 0.18) continue;
    const candidate: SafeRugRegion = {
      id: "deterministic-rug-safe-region",
      x: zone.x,
      y: zone.y,
      width: Math.min(zone.width, 0.36),
      depth: Math.min(zone.depth, 0.28),
    };
    if (safe(candidate)) return candidate;
  }
  for (let y = 0.05; y <= 0.7; y += 0.05) {
    for (let x = 0.05; x <= 0.65; x += 0.05) {
      const candidate: SafeRugRegion = {
        id: "deterministic-rug-safe-region",
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        width: 0.3,
        depth: 0.24,
      };
      if (safe(candidate)) return candidate;
    }
  }
  return null;
}

function safeRugPlacement(region: SafeRugRegion): string {
  return `within ${region.id} at normalized x=${region.x.toFixed(2)}, y=${region.y.toFixed(2)}, ` +
    `width=${region.width.toFixed(2)}, depth=${region.depth.toFixed(2)}, contained clear of circulation, openings, and no-placement zones`;
}

export function resolveCompositionStrategies(
  input: RoomCompositionPlannerInput,
  choices: CompositionDesignDecisions,
): { decisions: CompositionDesignDecisions; records: StrategyResolutionRecord[] } {
  const decisions = structuredClone(choices);
  const records: StrategyResolutionRecord[] = [];
  const preserved = input.preservationRequirements.filter((entry) => entry.mode !== "optional");
  const roomSupportsRug = /office|living|bedroom|dining|play/i
    .test(`${input.roomType} ${input.roomAnalysis.observedRoomType}`);
  const safeRugRegion = findSafeRugRegion(input);
  const roomAllowsRug = roomSupportsRug && Boolean(safeRugRegion);
  const layoutFocalWallId = input.layoutPlan.roomSummary.focalWall.wallId;
  const hasValidatedFocalWall = Boolean(layoutFocalWallId) &&
    input.roomAnalysis.focalWall.wallId === layoutFocalWallId;
  const resolve = (strategy: StrategyResolutionRecord["strategy"], resolved: string, reason: string) => {
    const original = decisions[strategy] as string;
    if (original !== resolved) {
      records.push({ strategy, original, resolved, reason });
      (decisions as unknown as Record<string, unknown>)[strategy] = resolved;
    }
  };
  const observedForegroundRug = input.roomAnalysis.existingFurnishings.some((item) =>
    /\bforeground\b/i.test(item) && /\b(rug|runner|mat)\b/i.test(item));
  const foregroundObject = observedForegroundRug
    ? preserved.find((entry) => /\b(rug|runner|mat)\b/i.test(entry.item))
    : undefined;
  if (decisions.foregroundStrategy === "existing_foreground" && !foregroundObject) {
    if (!roomAllowsRug) throw new Error("Strategy feasibility error: existing_foreground has no compatible existing foreground grounding evidence and no safe rug fallback");
    resolve("foregroundStrategy", "rug_grounding", "no compatible existing foreground grounding evidence");
  }
  const softnessObject = preserved.find((entry) => /\b(rug|upholstered|cushioned|textile|sofa|bench|ottoman)\b/i.test(entry.item));
  if (decisions.softnessStrategy === "existing_softness" && !softnessObject) {
    if (!roomAllowsRug) throw new Error("Strategy feasibility error: existing_softness has no explicit softness evidence and no safe fallback");
    resolve("softnessStrategy", "rug", "no explicit eligible existing softness evidence");
  }
  const focal = input.roomAnalysis.focalWall.rationale;
  const verticalArchitecture = hasValidatedFocalWall &&
    /\b(vertical|full[- ]height|tall|paneled|panelled|high ceiling)\b/i.test(focal);
  const wallArchitecture = hasValidatedFocalWall &&
    /\b(feature|architectural|paneled|panelled|molding|millwork|built[- ]in|fireplace|brick|stone|wood cap)\b/i
      .test(focal);
  if (decisions.verticalBalanceStrategy === "existing_architecture" && !verticalArchitecture) {
    if (layoutFocalWallId) {
      resolve("verticalBalanceStrategy", "art", "validated room lacks genuine existing vertical-balance evidence");
    } else if (input.layoutPlan.roomSummary.recommendedFurnitureZones.length > 0) {
      resolve("verticalBalanceStrategy", "plant", "validated room lacks genuine existing vertical-balance evidence");
    } else {
      throw new Error("Strategy feasibility error: existing_architecture has no genuine vertical evidence or safe deterministic fallback");
    }
  }
  if (decisions.wallBalanceStrategy === "existing_architecture" && !wallArchitecture) {
    const hasConsole = input.selectedProducts.some((product) => /\b(console|foyer)\b/i.test(`${product.name} ${product.category}`));
    if (layoutFocalWallId) {
      resolve("wallBalanceStrategy", "art", "no compatible existing wall/background evidence");
    } else if (hasConsole) {
      resolve("wallBalanceStrategy", "console_styling", "no compatible existing wall/background evidence");
    } else {
      throw new Error("Strategy feasibility error: existing_architecture has no compatible wall evidence or safe deterministic fallback");
    }
  }
  if (decisions.verticalBalanceStrategy === "art" && decisions.wallBalanceStrategy === "art") {
    resolve(
      "verticalBalanceStrategy",
      "plant",
      "one major artwork already owns wall balance; a plant supplies distinct vertical layering",
    );
  }
  return { decisions, records };
}

export function assembleRoomCompositionPlan(input: RoomCompositionPlannerInput, choices: CompositionDesignDecisions): RoomCompositionPlan {
  choices = resolveCompositionStrategies(input, choices).decisions;
  const preserved = input.preservationRequirements.filter((entry) => entry.mode !== "optional");
  const office = /home[\s-]*office|office/i.test(`${input.roomType} ${input.roomAnalysis.observedRoomType}`);
  const desk = preserved.find((entry) => /\b(desk|workstation)\b/i.test(entry.item));
  const heroObjectId = office && desk ? `preserved:${normalized(desk.item)}` : choices.heroObjectId;
  const fillers: DesignerFiller[] = [];
  const strengthRank: Record<StyleRiskSignal["strength"], number> = {
    light: 1,
    moderate: 2,
    strong: 3,
  };
  const weightedRisks = [...choices.styleRiskSignals].sort(
    (left, right) => strengthRank[right.strength] - strengthRank[left.strength],
  );
  const fillerStyle = (category: DesignerFillerCategory): Pick<
    DesignerFiller,
    "styleSignal" | "counterbalanceRole"
  > => {
    const textileTone = choices.styleResponse.textileDirection
      .match(/\bin\s+(.+)$/i)?.[1]
      ?.replace(/[.;]+$/g, "");
    const signals: Partial<Record<DesignerFillerCategory, string>> = {
      art: "one large tonal abstract artwork in a simple narrow frame",
      plant: "one tall loose-branched sculptural plant in a simple stoneware vessel",
      rug: `a tailored natural wool rug with subtle woven texture${textileTone ? ` in ${textileTone}` : ""}`,
      small_lighting: `${choices.styleResponse.objectDirection.replace(/[.;]+$/g, "")} as a simple sculptural light`,
      generic_soft_seating: `${choices.styleResponse.forms.replace(/[.;]+$/g, "")} with tailored natural upholstery`,
      textile: `${choices.styleResponse.textileDirection.replace(/[.;]+$/g, "")} as a tailored natural linen or wool textile`,
      floating_shelf: choices.styleResponse.objectDirection,
    };
    const styleSignal = signals[category] ??
      choices.styleResponse.objectDirection;
    return {
      styleSignal,
      ...(weightedRisks.length
        ? {
            counterbalanceRole:
              `counterbalance ${weightedRisks.map((signal) =>
                signal.risk.replace(/_/g, " ")).join(", ")} cues`,
          }
        : {}),
    };
  };
  const fillerPolicies = new Map<string, {
    layer: VisualLayer;
    roles: VisualAssignmentRole[];
  }>();
  const createFiller = (
    id: string,
    category: DesignerFillerCategory,
    purpose: string,
    placement: string,
    priority: DesignerFiller["visualPriority"],
    layer: VisualLayer,
    roles: VisualAssignmentRole[],
  ) => {
    addFiller(fillers, id, category, purpose, placement, priority);
    const filler = fillers.find((entry) => entry.id === id);
    if (filler) Object.assign(filler, fillerStyle(category), {
      interventionTier: "primary",
      scaleClass: ["rug", "plant", "art", "generic_soft_seating"].includes(category)
        ? "large"
        : "medium",
    });
    const current = fillerPolicies.get(id);
    fillerPolicies.set(id, {
      layer: current?.layer ?? layer,
      roles: [...new Set([...(current?.roles ?? []), ...roles])].slice(0, 3),
    });
  };
  const focalWallId = input.layoutPlan.roomSummary.focalWall.wallId;
  const taskChair = preserved.find((entry) => /\b(task )?chair\b/i.test(entry.item));
  const rugRegion = findSafeRugRegion(input);
  const requiresRug = choices.foregroundStrategy === "rug_grounding" ||
    choices.foregroundStrategy === "rug_and_soft_seating" ||
    choices.softnessStrategy === "rug";
  if (requiresRug && !rugRegion) {
    throw new Error("Strategy feasibility error: selected rug strategy has no validated region clear of circulation, openings, and no-placement zones");
  }
  const rugPlacement = rugRegion ? safeRugPlacement(rugRegion) : "";
  if (choices.foregroundStrategy === "rug_grounding" ||
    choices.foregroundStrategy === "rug_and_soft_seating") {
    createFiller("rug-1", "rug", "ground the foreground", rugPlacement, "medium",
      "foreground", ["grounding"]);
  }
  if (choices.foregroundStrategy === "soft_seating" ||
    choices.foregroundStrategy === "rug_and_soft_seating") {
    createFiller(
      "soft-seating-1",
      "generic_soft_seating",
      "ground the foreground with restrained upholstered seating",
      "at the camera-side edge outside every circulation zone",
      "low",
      "foreground",
      ["grounding", "softness"],
    );
  }
  if (choices.softnessStrategy === "rug") {
    createFiller("rug-1", "rug", "add grounded textile softness", rugPlacement, "medium",
      "foreground", ["softness"]);
  }
  if (choices.softnessStrategy === "upholstered_seating" && !taskChair) {
    createFiller(
      "soft-seating-1",
      "generic_soft_seating",
      "provide restrained upholstered softness",
      "at the camera-side edge outside every circulation zone",
      "low",
      "foreground",
      ["softness"],
    );
  }
  if (choices.softnessStrategy === "textiles") {
    createFiller(
      "textile-1",
      "textile",
      "add a controlled textile layer",
      "on the functional workstation seating",
      "low",
      "midground",
      ["softness"],
    );
  }
  if (choices.verticalBalanceStrategy === "plant") {
    createFiller(
      "plant-1",
      "plant",
      "provide vertical balance",
      `against ${focalWallId} clear of openings and circulation`,
      "medium",
      "background",
      ["vertical_balance"],
    );
  }
  if (choices.verticalBalanceStrategy === "art") {
    createFiller("art-1", "art", "provide vertical balance", `on an unobstructed segment of ${focalWallId}`,
      "medium", "background", ["vertical_balance"]);
  }
  if (choices.verticalBalanceStrategy === "shelf_styling") {
    createFiller(
      "shelf-1",
      "floating_shelf",
      "provide vertical balance",
      `on an unobstructed segment of ${focalWallId}`,
      "low",
      "background",
      ["vertical_balance"],
    );
  }
  if (choices.wallBalanceStrategy === "art") {
    createFiller(
      "wall-art-1",
      "art",
      "balance the focal wall",
      `on an unobstructed segment of ${focalWallId}`,
      "medium",
      "background",
      ["focal_accent", "background_anchor"],
    );
  }
  if (choices.wallBalanceStrategy === "shelf_styling") {
    createFiller(
      "wall-shelf-1",
      "floating_shelf",
      "balance the focal wall",
      `on an unobstructed segment of ${focalWallId}`,
      "low",
      "background",
      ["background_anchor"],
    );
  }
  const existingLamp = preserved.find((entry) => /\b(desk )?lamp\b/i.test(entry.item));
  if (choices.lightingIntent.addSmallLighting) {
    createFiller(
      "small-lighting-1",
      "small_lighting",
      "provide grounded practical lighting",
      "on the workstation surface without obstructing equipment",
      "low",
      "midground",
      ["support"],
    );
  }
  const primaryFillers = [...fillers];
  const acceptedProducts = input.selectedProducts.filter((product) =>
    product.id && input.layoutPlan.placements.some((placement) => placement.productId === product.id));
  const catalogSurface = acceptedProducts.find((product) =>
    /\b(console|foyer|coffee table|side table|dining table|desk|shelf|bookcase)\b/i
      .test(`${product.name} ${product.category}`));
  const preservedSurface = preserved.find((entry) =>
    /\b(console|table|desk|shelf|bookcase|nightstand|dresser)\b/i.test(entry.item));
  const surfaceObjectId = catalogSurface?.id
    ? `catalog:${catalogSurface.id}`
    : preservedSurface
      ? `preserved:${normalized(preservedSurface.item)}`
      : undefined;
  const surfaceLabel = catalogSurface?.name ?? preservedSurface?.item;
  const supportingInterventionsAdded: DesignerFiller[] = [];
  if (choices.supportingLayerNeeded) {
    choices.supportingInterventions.forEach((intervention, index) => {
      const id = `support-${intervention.category}-${index + 1}`;
      const surfaceAppropriate = ["books", "ceramic", "desk_accessory", "small_lighting", "plant"]
        .includes(intervention.category);
      const placement = surfaceAppropriate && surfaceLabel
        ? `as restrained asymmetric styling on ${surfaceLabel}, leaving substantial exposed surface and clear of circulation`
        : "within an eligible supporting area, clear of circulation and primary product silhouettes";
      createFiller(
        id,
        intervention.category,
        intervention.purpose,
        placement,
        "low",
        surfaceObjectId?.startsWith("catalog:") ? "background" : "midground",
        ["support"],
      );
      const filler = fillers.find((entry) => entry.id === id);
      if (filler) {
        Object.assign(filler, {
          interventionTier: "supporting",
          scaleClass: intervention.scaleClass,
          renderExpectation: "composition_support",
          ...(intervention.category === "plant"
            ? { styleSignal: "one smaller organic greenery accent in a simple ceramic vessel" }
            : {}),
        });
        supportingInterventionsAdded.push(filler);
      }
    });
  }
  const surfaceStylingPlans: SurfaceStylingPlan[] =
    supportingInterventionsAdded.length > 0 && surfaceObjectId
      ? [{
          surfaceObjectId,
          stylingDensity: choices.stylingIntensity === "layered" ? "layered" : "restrained",
          arrangement: "asymmetric",
          elements: supportingInterventionsAdded
            .filter((filler) => ["plant", "books", "ceramic", "desk_accessory", "small_lighting"]
              .includes(filler.category))
            .map((filler) => filler.styleSignal ?? filler.category.replace(/_/g, " ")),
        }]
      : [];
  const scaleDistribution = (entries: DesignerFiller[]): ScaleDistribution => ({
    large: entries.filter((entry) => entry.scaleClass === "large").length,
    medium: entries.filter((entry) => entry.scaleClass === "medium").length,
    small: entries.filter((entry) => entry.scaleClass === "small").length,
  });
  const richness = (
    entries: DesignerFiller[],
    supportingCount: number,
    plans: SurfaceStylingPlan[],
  ): CompositionRichness => {
    const scales = new Set(entries.map((entry) => entry.scaleClass).filter(Boolean));
    const has = (...categories: DesignerFillerCategory[]) =>
      entries.some((entry) => categories.includes(entry.category));
    return {
      foregroundAnchor: has("rug", "generic_soft_seating") ? "resolved" : "not_needed",
      functionalHero: "resolved",
      backgroundAnchor: has("art") || acceptedProducts.some((product) =>
        /\b(console|foyer|bookcase|shelf)\b/i.test(`${product.name} ${product.category}`))
        ? "resolved" : "weak",
      verticalLayer: has("plant", "art", "floating_shelf") ? "resolved" : "weak",
      softnessLayer: has("rug", "textile", "generic_soft_seating") ? "resolved" : "weak",
      supportingDecorLayer: supportingCount > 0
        ? "resolved"
        : surfaceObjectId ? "missing" : "not_needed",
      materialRepetition: entries.length > 0 ? "resolved" : "weak",
      scaleVariation: scales.size >= 2 ? "resolved" : entries.length > 1 ? "weak" : "not_needed",
      asymmetry: plans.some((plan) => plan.arrangement === "asymmetric")
        ? "resolved"
        : surfaceObjectId ? "weak" : "not_needed",
    };
  };
  const compositionRichnessBefore = richness(primaryFillers, 0, []);
  const compositionRichnessAfter = richness(
    fillers,
    supportingInterventionsAdded.length,
    surfaceStylingPlans,
  );
  const assignmentMap = new Map<string, VisualAssignment>();
  const assign = (
    objectId: string,
    layer: VisualLayer,
    roles: VisualAssignmentRole[],
    rationale: string,
  ) => {
    const current = assignmentMap.get(objectId);
    assignmentMap.set(objectId, {
      objectId,
      layer: current?.layer ?? layer,
      compositionRoles: [...new Set([
        ...(current?.compositionRoles ?? []),
        ...roles,
      ])].slice(0, 3),
      rationale: current ? `${current.rationale} ${rationale}` : rationale,
    });
  };
  const acceptedProductIds = new Set(input.layoutPlan.placements.map((placement) => placement.productId));
  for (const product of input.selectedProducts.filter((product) =>
    product.id && !product.isPlaceholder && acceptedProductIds.has(product.id))) {
    const id = `catalog:${product.id!}`;
    const consoleLike = /\b(console|foyer)\b/i.test(`${product.name} ${product.category}`);
    assign(id, id === heroObjectId ? "midground" : consoleLike ? "background" : "midground",
      id === heroObjectId ? ["hero"] : consoleLike ? ["background_anchor", "support"] : ["support"],
      id === heroObjectId ? "This accepted furnishing leads the composed room function." : consoleLike ? "The Everett console remains a background support anchor." : "This furnishing supports the established workstation composition.");
  }
  for (const item of preserved) {
    const id = `preserved:${normalized(item.item)}`;
    if (id === heroObjectId) {
      assign(id, "midground", ["hero"], "The preserved workstation leads the home-office composition.");
    } else if (isMajorPreservedFurnishing(item.item)) {
      assign(
        id,
        "midground",
        /\bchair\b/i.test(item.item) ? ["support"] : ["support"],
        "The preserved functional furnishing remains visually subordinate.",
      );
    }
  }
  const existingForeground = input.roomAnalysis.existingFurnishings.some((item) =>
    /\bforeground\b/i.test(item) && /\b(rug|runner|mat)\b/i.test(item))
    ? preserved.find((entry) => /\b(rug|runner|mat)\b/i.test(entry.item))
    : undefined;
  if (choices.foregroundStrategy === "existing_foreground" && existingForeground) {
    assign(`preserved:${normalized(existingForeground.item)}`, "foreground", ["grounding"],
      "The preserved foreground rug grounds the camera-side composition.");
  }
  const existingSoftness = preserved.find((entry) =>
    /\b(rug|upholstered|cushioned|textile|sofa|bench|ottoman)\b/i.test(entry.item));
  if (choices.softnessStrategy === "existing_softness" && existingSoftness) {
    assign(`preserved:${normalized(existingSoftness.item)}`, "midground", ["softness"],
      "The preserved upholstered or textile furnishing supplies restrained softness.");
  }
  for (const filler of fillers) {
    const policy = fillerPolicies.get(filler.id!);
    if (!policy) continue;
    assign(
      `designer-filler:${filler.id!}`,
      policy.layer,
      policy.roles,
      `${filler.purpose} while remaining subordinate to the room function.`,
    );
  }
  const architectureId = `architecture:${normalized(input.roomAnalysis.focalWall.rationale)}`;
  if (choices.wallBalanceStrategy === "existing_architecture") {
    assign(architectureId, "background", ["background_anchor"], "The existing focal-wall architecture anchors the background.");
  }
  if (choices.verticalBalanceStrategy === "existing_architecture") {
    assign(architectureId, "background", ["vertical_balance", "background_anchor"], "The existing architecture provides vertical and wall balance.");
  }
  if (choices.wallBalanceStrategy === "console_styling") {
    const consoleAssignment = [...assignmentMap.values()].find((entry) => {
      if (!entry.objectId.startsWith("catalog:")) return false;
      const product = input.selectedProducts.find((candidate) =>
        `catalog:${candidate.id}` === entry.objectId);
      return /\b(console|foyer)\b/i.test(`${product?.name ?? ""} ${product?.category ?? ""}`);
    });
    if (consoleAssignment) {
      assign(consoleAssignment.objectId, "background", ["background_anchor"],
        "The accepted console supports restrained wall balance.");
    } else {
      assign(
        architectureId,
        "background",
        ["background_anchor"],
        "The validated focal-wall architecture safely provides wall balance when no console is available.",
      );
    }
  }
  const assignments = [...assignmentMap.values()];
  const movableAssignmentIds = assignments
    .map((assignment) => assignment.objectId)
    .filter((objectId) => !objectId.startsWith("architecture:"));
  const woodTargets = [...new Set([
    heroObjectId,
    ...assignments.filter((assignment) => {
      if (!assignment.objectId.startsWith("catalog:")) return false;
      const product = input.selectedProducts.find((candidate) =>
        `catalog:${candidate.id}` === assignment.objectId);
      return /\b(wood|oak|desk|table|console|foyer)\b/i
        .test(`${product?.name ?? ""} ${product?.category ?? ""}`);
    }).map((assignment) => assignment.objectId),
  ])].filter((objectId) => movableAssignmentIds.includes(objectId));
  const rugId = fillers.find((filler) => filler.id === "rug-1")
    ? "designer-filler:rug-1"
    : undefined;
  const softnessTarget = taskChair
    ? `preserved:${normalized(taskChair.item)}`
    : rugId ?? movableAssignmentIds.find((objectId) => !woodTargets.includes(objectId));
  const materialApplications: MaterialApplication[] = [{
    targetObjectIds: woodTargets.length > 0 ? woodTargets : [movableAssignmentIds[0]],
    target: "",
    material: choices.materialIntent.dominantWoodRelationship,
    purpose: "coordinate the dominant wood relationship across grounded furnishings",
  }];
  const secondaryTarget = rugId ?? softnessTarget ??
    movableAssignmentIds.find((objectId) => !materialApplications[0].targetObjectIds.includes(objectId));
  if (secondaryTarget) {
    materialApplications.push({
      targetObjectIds: [secondaryTarget],
      target: "",
      material: rugId === secondaryTarget
        ? choices.materialIntent.groundingMaterialIntent
        : choices.materialIntent.textileIntent,
      purpose: "repeat a supporting tactile material across the composed room",
    });
  }
  const practicalLighting: PracticalLightingApplication[] = [];
  if (existingLamp && choices.lightingIntent.useExistingDeskLamp) {
    practicalLighting.push({
      sourceObjectId: `preserved:${normalized(existingLamp.item)}`,
      source: "",
      purpose: "provide grounded work-surface lighting",
    });
  }
  if (fillers.some((filler) => filler.id === "small-lighting-1")) {
    practicalLighting.push({
      sourceObjectId: "designer-filler:small-lighting-1",
      source: "",
      purpose: "provide a restrained warm practical light",
    });
  }
  const constraints = input.requirements.filter((r): r is SpatialConstraint => r.kind === "spatial-constraint").map((r) => r.instruction);
  const noNeed = (notNeeded: boolean): CompositionNeed => ({
    status: notNeeded ? "not_needed" : "unresolved",
    evidenceObjectIds: [],
  });
  const raw: RoomCompositionPlan = {
    version: 1, heroObjectId, heroElement: assignments.find((a) => a.objectId === heroObjectId) ? (preserved.find((p) => `preserved:${normalized(p.item)}` === heroObjectId)?.item ?? input.selectedProducts.find((p) => `catalog:${p.id}` === heroObjectId)?.name ?? heroObjectId) : heroObjectId,
    visualAssignments: assignments, objectDispositions: [], compositionRoles: [], compositionNeeds: {
      foregroundGrounding: noNeed(
        choices.foregroundStrategy === "none_needed",
      ),
      softness: noNeed(
        choices.softnessStrategy === "none_needed",
      ),
      verticalBalance: noNeed(choices.verticalBalanceStrategy === "none_needed"),
      wallBalance: noNeed(choices.wallBalanceStrategy === "none_needed"),
      practicalLighting: noNeed(practicalLighting.length === 0),
      materialRepetition: noNeed(false),
    },
    visualHierarchy: { foreground: [], midground: [], background: [], verticalAccents: [] },
    materialStrategy: { dominantWood: choices.materialIntent.dominantWoodRelationship, secondaryMaterials: choices.materialIntent.accentMaterialIntent ? [choices.materialIntent.accentMaterialIntent] : [], textileStrategy: [choices.materialIntent.textileIntent], darkGroundingNote: choices.materialIntent.groundingMaterialIntent, materialApplications },
    stylingStrategy: {
      designerFillers: fillers,
      negativeSpaceInstructions: constraints.length ? constraints : ["Maintain clear circulation."],
      focalMoments: [choices.rationale],
      styleRiskSignals: choices.styleRiskSignals,
      styleResponse: choices.styleResponse,
    },
    lightingStrategy: { daylight: `Preserve ${input.roomAnalysis.naturalLight.direction} daylight.`, practicalLighting, exposureIntent: choices.lightingIntent.exposureIntent, shadowIntent: choices.lightingIntent.shadowIntent },
    preservedItems: preserved, compositionSummary: choices.rationale,
  };
  const validated = validateRoomCompositionPlan(raw, input);
  return {
    ...validated,
    compositionRichnessBefore,
    compositionRichnessAfter,
    supportingInterventionsAdded,
    surfaceStylingPlans,
    scaleDistribution: scaleDistribution(fillers),
    functionalClutterRefinements: choices.functionalClutterRefinements,
  };
}

function designDecisionPrompt(input: RoomCompositionPlannerInput, heroIds: string[]): string {
  const rules = loadRoomRulesGuidance();
  const decisionSchema = {
    ...COMPOSITION_DESIGN_DECISIONS_JSON_SCHEMA,
    properties: {
      ...COMPOSITION_DESIGN_DECISIONS_JSON_SCHEMA.properties,
      heroObjectId: { type: "string", enum: heroIds },
    },
  };
  return ["Return only CompositionDesignDecisions JSON; do not return a RoomCompositionPlan, visualAssignments, fillers, needs, material targets, lighting source IDs, or any other plan fields.",
    `Choose heroObjectId exactly from this enum: ${JSON.stringify(heroIds)}.`,
    /home[\s-]*office|office/i.test(`${input.roomType} ${input.roomAnalysis.observedRoomType}`) ? "For this home office strongly prefer the preserved desk as hero." : "",
    "Use only the exact strategy enums in the schema. Code will deterministically assemble and validate the plan.",
    "Judge design opportunity before choosing strategies. First distinguish an element being technically present from being design-quality sufficient in a professionally finished room. Assess whether the uploaded room is sparse, flat, under-layered, or overly functional, and whether a supporting rug, soft seating element, plant, artwork, textile, or practical light would materially improve depth, softness, vertical balance, or visual hierarchy without clutter. Select interventions from actual room needs; do not hard-code any object category into every room.",
    "Set transformationOpportunity to low, moderate, or high for how much visual intervention the room needs while preserving its architecture and required function. Attractive architecture does not imply low opportunity, and a sparse or highly functional room may be high. Transformation does not mean replacing architecture. Optionally provide transformationRationale only when it adds a concise, room-specific explanation; if provided it must be non-empty.",
    "Before choosing strategies, evaluate existing architecture, room finishes, preserved furniture, and every accepted catalog product for style signals. Ask: if we simply coordinate with what is already here, will the final room drift away from North + Neighbor Earthy Modern? Distinguish requestedStyleSignals, existingStyleSignals, and catalogStyleSignals in your reasoning, then budget enough requested-style signals for Earthy Modern to remain unmistakable.",
    "Return one styleRiskSignal for every meaningful off-style cue, with source (architecture, catalog, preserved_furniture, or finishes), risk, strength (light, moderate, or strong), and a non-empty room-specific rationale. Return [] only when there are no meaningful risks. Then provide every styleResponse direction as concrete non-shoppable visual language: forms, artDirection, textileDirection, objectDirection, and greeneryDirection. A strong off-style catalog item must remain exact and fully visible; never alter, suppress, demote, or reject product fidelity. Counterbalance through surrounding forms, art, textiles, greenery, lighting, material contrast, and asymmetry instead.",
    "Do not choose existing_foreground merely because any object appears near the camera, existing_softness merely because seating is upholstered, or existing_architecture for vertical or wall balance merely because a feature wall exists. Choose an existing_* strategy only when that existing condition makes a strong enough contribution to the finished composition; otherwise select the most useful feasible intervention.",
    "Interpret stylingIntensity as follows: minimal means an intentionally spare but finished design; restrained means selective objects in a fully layered and complete composition, never 'add almost nothing'; layered means richer styling that remains edited and sophisticated.",
    "After choosing the primary strategies, decide whether the room already feels visually resolved across foreground anchor, functional hero, background anchor, vertical layer, softness, supporting decor, material repetition, scale variation, and asymmetry. Set supportingLayerNeeded from design-role coverage, never an object-count target. If true, return only purposeful supportingInterventions with varied medium or small scale and concise purposes; if false return an empty array. Use functionalClutterRefinements for visually quieter technology, orderly but believable cable presentation, restrained work-surface accessories, and coordinated task lighting without removing required function.",
    "For Earthy Modern, favor clean architectural forms; organic but contemporary silhouettes; warm natural woods; stone and ceramic texture; tailored linen and wool; muted olive, clay, parchment, mushroom, and charcoal; restrained asymmetry; sculptural greenery; abstract, tonal, or minimally figurative art; and quiet handcrafted irregularity. Do not default to traditional landscapes, distressed farmhouse accessories, woven baskets, rustic stacks, cottage-style lamps, matching rustic wood, or symmetrical console styling. Use those only when explicitly justified, never as automatic accessory vocabulary.",
    `AUTHORITATIVE PRESERVED OBJECTS: ${JSON.stringify(
      input.preservationRequirements.filter((entry) => entry.mode !== "optional"),
    )}.`,
    `ACCEPTED CATALOG PRODUCTS: ${JSON.stringify(
      input.selectedProducts.filter((product) =>
        product.id &&
        input.layoutPlan.placements.some((placement) => placement.productId === product.id))
        .map((product) => ({ objectId: `catalog:${product.id}`, name: product.name })),
    )}.`,
    `FOCAL WALL: ${JSON.stringify(input.layoutPlan.roomSummary.focalWall)}.`,
    `OBSERVED ROOM CONDITION: ${JSON.stringify(input.roomAnalysis)}.`,
    "All material-intent, lighting-intent, and rationale strings must contain concise, room-specific design language; never return empty strings.",
    'Example intent language: dominantWoodRelationship="coordinate the existing desk with warm natural oak"; textileIntent="restrained low-pile wool"; groundingMaterialIntent="charcoal wool grounding"; exposureIntent="balanced warm daylight"; shadowIntent="soft dimensional shadows".',
    `ROOM: ${input.roomType}. STYLE: ${rules.styleName}. VALIDATED LAYOUT: ${JSON.stringify(input.layoutPlan)}.`,
    `DECISION SCHEMA: ${JSON.stringify(decisionSchema)}.`].filter(Boolean).join(" ");
}

function designDecisionContext(input: RoomCompositionPlannerInput): {
  heroIds: string[];
  requiredHeroObjectId?: string;
} {
  const preserved = input.preservationRequirements.filter((entry) => entry.mode !== "optional");
  const heroIds = groundingSources(input, preserved, [])
    .filter((source) =>
      source.kind === "catalog-product" ||
      (source.kind === "preserved-object" && source.assignmentRequirement === "required"))
    .map((source) => source.objectId);
  const office = /home[\s-]*office|office/i.test(
    `${input.roomType} ${input.roomAnalysis.observedRoomType}`,
  );
  const requiredHeroObjectId = office
    ? heroIds.find((objectId) =>
        objectId.startsWith("preserved:") &&
        /\b(desk|workstation)\b/i.test(objectId.slice("preserved:".length)))
    : undefined;
  return { heroIds, requiredHeroObjectId };
}

/** Strictly parse a saved Scout decision without creating another prediction. */
export function parseCompositionDesignDecisionsOutput(
  input: RoomCompositionPlannerInput,
  raw: string,
): CompositionDesignDecisions {
  const { heroIds, requiredHeroObjectId } = designDecisionContext(input);
  return decision(jsonObjectFromOutput(raw), heroIds, requiredHeroObjectId);
}

export async function planRoomComposition(input: RoomCompositionPlannerInput, log: PipelineLogger, predictionContext?: ScoutPredictionContext): Promise<RoomCompositionPlannerResult> {
  const { heroIds, requiredHeroObjectId } = designDecisionContext(input);
  let prompt = designDecisionPrompt(input, heroIds);
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error("No room composition planner is configured");
  let firstRaw: string | undefined;
  let firstError: string | undefined;
  let lastError: unknown;
  let acceptedDecisions: CompositionDesignDecisions | undefined;
  let acceptedRaw: string | undefined;
  let acceptedAttempt = 0;
  for (let attempt = 1; attempt <= COMPOSITION_ATTEMPTS; attempt++) {
    const scoutInput = { system_prompt: "Return valid CompositionDesignDecisions JSON only.", prompt, temperature: 0, top_p: 1, max_tokens: 1400 };
    let raw = "";
    try {
      const result = await runScoutPrediction({ stage: "composition-plan", attempt, input: scoutInput, token, context: predictionContext ?? { log } });
      raw = joinedOutput(result.output);
      acceptedDecisions = parseCompositionDesignDecisionsOutput(input, raw);
      acceptedRaw = raw;
      acceptedAttempt = attempt;
      break;
    } catch (error) {
      lastError = error;
      if (attempt === 1) {
        firstRaw = raw || undefined;
        firstError = String(error);
        prompt = `${prompt} PREVIOUS DECISION JSON WAS INVALID: ${String(error)}. ` +
          "Return a complete replacement decision object. Correct the malformed field and keep every required intent and rationale string non-empty.";
      }
      await annotateScoutPrediction(predictionContext, "composition-plan", attempt, scoutInput, { retryReason: attempt < COMPOSITION_ATTEMPTS ? String(error) : undefined });
      log.info({ attempt, err: String(error) }, "Scout composition decisions were unusable");
      if (error instanceof ScoutPredictionError && !error.retryable) throw error;
    }
  }
  if (!acceptedDecisions || !acceptedRaw) throw lastError;
  const strategyResolution = resolveCompositionStrategies(input, acceptedDecisions);
  const plan = assembleRoomCompositionPlan(input, strategyResolution.decisions);
  return {
    plan,
    designDecisions: acceptedDecisions,
    rawDesignDecisions: acceptedRaw,
    strategyResolutions: strategyResolution.records,
    plannerProvider: "scout",
    plannerFallbackUsed: false,
    repairUsed: acceptedAttempt === 2,
    initialPlanRaw: firstRaw,
    initialValidatorError: firstError,
    ...(acceptedAttempt === 2
      ? { repairedPlanRaw: acceptedRaw, repairStatus: "changed" as const }
      : { repairStatus: "not_needed" as const }),
  };
}

export function compositionLogSummary(
  result: RoomCompositionPlannerResult,
): Record<string, unknown> {
  const plan = result.plan;
  return {
    plannerProvider: result.plannerProvider,
    plannerFallbackUsed: result.plannerFallbackUsed,
    strategyResolutions: result.strategyResolutions ?? [],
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