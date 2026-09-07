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
}

export interface MaterialApplication {
  target: string;
  material: string;
  purpose: string;
}

export interface PracticalLightingApplication {
  source: string;
  purpose: string;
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
  heroElement: string;
  visualAssignments: VisualAssignment[];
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
  required: ["category", "purpose", "placement", "visualPriority", "shoppable"],
  properties: {
    category: { type: "string", enum: FILLER_CATEGORIES },
    purpose: { type: "string" },
    placement: { type: "string" },
    visualPriority: { type: "string", enum: PRIORITIES },
    shoppable: { type: "boolean", enum: [false] },
  },
} as const;

const MATERIAL_APPLICATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["target", "material", "purpose"],
  properties: {
    target: { type: "string" },
    material: { type: "string" },
    purpose: { type: "string" },
  },
} as const;

const PRACTICAL_LIGHTING_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["source", "purpose"],
  properties: {
    source: { type: "string" },
    purpose: { type: "string" },
  },
} as const;

const COMPOSITION_ROLE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["item", "sourceKind", "role"],
  properties: {
    item: { type: "string" },
    sourceKind: {
      type: "string",
      enum: ["catalog_product", "preserved_object", "designer_filler"],
    },
    role: { type: "string", enum: COMPOSITION_ROLES },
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
    foregroundGrounding: { type: "string", enum: COMPOSITION_NEED_STATUSES },
    softness: { type: "string", enum: COMPOSITION_NEED_STATUSES },
    verticalBalance: { type: "string", enum: COMPOSITION_NEED_STATUSES },
    wallBalance: { type: "string", enum: COMPOSITION_NEED_STATUSES },
    practicalLighting: { type: "string", enum: COMPOSITION_NEED_STATUSES },
    materialRepetition: { type: "string", enum: COMPOSITION_NEED_STATUSES },
  },
} as const;

export const ROOM_COMPOSITION_PLAN_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "version",
    "heroElement",
    "compositionRoles",
    "compositionNeeds",
    "visualHierarchy",
    "materialStrategy",
    "stylingStrategy",
    "lightingStrategy",
    "preservedItems",
    "compositionSummary",
  ],
  properties: {
    version: { type: "integer", enum: [1] },
    heroElement: { type: "string" },
    compositionRoles: {
      type: "array",
      minItems: 1,
      maxItems: 24,
      items: COMPOSITION_ROLE_SCHEMA,
    },
    compositionNeeds: COMPOSITION_NEEDS_SCHEMA,
    visualHierarchy: {
      type: "object",
      additionalProperties: false,
      required: ["foreground", "midground", "background", "verticalAccents"],
      properties: {
        foreground: { type: "array", minItems: 1, items: { type: "string" } },
        midground: { type: "array", minItems: 1, items: { type: "string" } },
        background: { type: "array", minItems: 1, items: { type: "string" } },
        verticalAccents: { type: "array", items: { type: "string" } },
      },
    },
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
  if (looksLikeSpatialInstruction(purpose) || looksLikeSpatialInstruction(placement)) {
    throw new Error("Room composition spatial constraints cannot become designer fillers");
  }
  return {
    category: category as DesignerFillerCategory,
    purpose,
    placement,
    visualPriority: filler.visualPriority as DesignerFiller["visualPriority"],
    shoppable: false,
  };
}

type GroundingSource = {
  kind: "catalog-product" | "preserved-object" | "designer-filler" | "architectural-feature";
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
      label: product.name,
      aliases: [product.name],
    }));
  const objectNouns = new Set([
    "chair", "desk", "monitor", "lamp", "table", "basket", "art", "artwork",
    "printer", "scanner", "sofa", "bench", "shelf", "cabinet", "console",
  ]);
  const preserved = preservedItems.map((entry): GroundingSource => ({
    kind: "preserved-object",
    label: entry.item,
    aliases: [
      entry.item,
      ...tokens(entry.item).filter((token) => objectNouns.has(token)),
    ],
  }));
  const designerFillers = fillers.map((filler): GroundingSource => ({
    kind: "designer-filler",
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
    label,
    aliases: [label],
  }));
  return [...products, ...preserved, ...designerFillers, ...architecture];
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
  const target = text(application.target, `materialApplications[${index}].target`, 240);
  const matches = matchingGroundingSources(target, sources);
  if (matches.length === 0) {
    throw new Error(`Room composition material target "${target}" is not grounded in an authorized object or surface`);
  }
  if (
    /[;.!?]/.test(target) ||
    tokens(target).length > 8 ||
    matches.every((match) => match.kind === "architectural-feature")
  ) {
    throw new Error(
      `Room composition material target "${target}" must be a concise accepted product, preserved object, or approved filler—not fixed-material analysis prose`,
    );
  }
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
  const source = text(lighting.source, `practicalLighting[${index}].source`, 160);
  if (matchingGroundingSources(source, sources).length === 0) {
    throw new Error(`Room composition lighting source "${source}" is not grounded in an existing or approved object`);
  }
  return {
    source,
    purpose: text(lighting.purpose, `practicalLighting[${index}].purpose`, 240),
  };
}

function preservationMap(
  requirements: PreservationRequirement[],
): Map<string, PreservationMode> {
  return new Map(requirements.map((entry) => [normalized(entry.item), entry.mode]));
}

function compositionNeed(
  value: unknown,
  field: keyof CompositionNeeds,
): CompositionNeedStatus {
  const status = text(value, `compositionNeeds.${field}`, 20) as CompositionNeedStatus;
  if (!COMPOSITION_NEED_STATUSES.includes(status)) {
    throw new Error(`Room composition need "${field}" has invalid status "${status}"`);
  }
  return status;
}

function normalizeHierarchyReference(
  value: string,
  input: RoomCompositionPlannerInput,
): string {
  const candidate = normalized(value);
  const wall = input.layoutPlan.roomSummary.walls.find(
    (entry) => normalized(entry.id) === candidate,
  );
  const segment = input.layoutPlan.roomSummary.usableWallSegments.find(
    (entry) => normalized(entry.id) === candidate,
  );
  const wallId = wall?.id ?? segment?.wallId;
  if (wallId && wallId === input.layoutPlan.roomSummary.focalWall.wallId) {
    return input.roomAnalysis.focalWall.rationale;
  }
  if (wall) return wall.label;
  if (segment) return segment.label;
  return value;
}

function inferredCompositionRole(
  source: GroundingSource,
  workstationLabel?: string,
): CompositionRole {
  if (workstationLabel && normalized(source.label) === normalized(workstationLabel)) {
    return "hero";
  }
  if (source.kind === "catalog-product") {
    return /\b(console|foyer)\b/i.test(source.label)
      ? "background_anchor"
      : "primary_support";
  }
  if (source.kind === "preserved-object") {
    if (/\b(chair|sofa|bench)\b/i.test(source.label)) return "primary_support";
    if (/\b(lamp|art|basket|decor)\b/i.test(source.label)) return "accent";
    return "secondary_support";
  }
  if (/\b(rug|soft seating)\b/i.test(source.label)) return "primary_support";
  if (/\b(floating shelf)\b/i.test(source.label)) return "background_anchor";
  return "accent";
}

function resolveCompositionNeed(
  status: CompositionNeedStatus,
  evidence: boolean,
  field: keyof CompositionNeeds,
): CompositionNeedStatus {
  if (status === "not_needed") return status;
  if (evidence) return "resolved";
  throw new Error(`Room composition cannot pass with unresolved high-value need "${field}"`);
}

function sourceKindForRole(kind: GroundingSource["kind"]): CompositionRoleAssignment["sourceKind"] | null {
  if (kind === "catalog-product") return "catalog_product";
  if (kind === "preserved-object") return "preserved_object";
  if (kind === "designer-filler") return "designer_filler";
  return null;
}

export function validateRoomCompositionPlan(
  value: unknown,
  input: RoomCompositionPlannerInput,
): RoomCompositionPlan {
  const root = object(value, "root");
  if (root.version !== 1) throw new Error("Room composition version must be 1");
  const hierarchy = object(root.visualHierarchy, "visualHierarchy");
  const materials = object(root.materialStrategy, "materialStrategy");
  const styling = object(root.stylingStrategy, "stylingStrategy");
  const lighting = object(root.lightingStrategy, "lightingStrategy");
  const needs = object(root.compositionNeeds, "compositionNeeds");
  const foreground = texts(hierarchy.foreground, "visualHierarchy.foreground", 1)
    .map((entry) => normalizeHierarchyReference(entry, input));
  const midground = texts(hierarchy.midground, "visualHierarchy.midground", 1)
    .map((entry) => normalizeHierarchyReference(entry, input));
  const background = texts(hierarchy.background, "visualHierarchy.background", 1)
    .map((entry) => normalizeHierarchyReference(entry, input));
  const verticalAccents = texts(hierarchy.verticalAccents, "visualHierarchy.verticalAccents")
    .map((entry) => normalizeHierarchyReference(entry, input));
  const focalMoments = texts(styling.focalMoments, "stylingStrategy.focalMoments", 1)
    .map((entry) => normalizeHierarchyReference(entry, input));
  const proposedHeroElement = text(root.heroElement, "heroElement");
  const compositionSummary = text(root.compositionSummary, "compositionSummary", 1000);
  const allowedPreservation = preservationMap(input.preservationRequirements);
  const preservedItems = Array.isArray(root.preservedItems)
    ? root.preservedItems.map((entry, index) => {
        const preserved = object(entry, `preservedItems[${index}]`);
        const item = text(preserved.item, `preservedItems[${index}].item`, 160);
        const mode = text(preserved.mode, `preservedItems[${index}].mode`, 20) as PreservationMode;
        if (!PRESERVATION_MODES.includes(mode)) {
          throw new Error(`Room composition preservation mode "${mode}" is invalid`);
        }
        const allowedMode = allowedPreservation.get(normalized(item));
        if (!allowedMode || allowedMode !== mode) {
          throw new Error(`Room composition preserved item "${item}" contradicts preservation requirements`);
        }
        return { item, mode };
      })
    : [];
  const designerFillers = Array.isArray(styling.designerFillers)
    ? styling.designerFillers.map(normalizeFiller)
    : [];
  const sources = groundingSources(input, preservedItems, designerFillers);
  const roleSources = sources.filter((source) => source.kind !== "architectural-feature");
  const proposedRoles = Array.isArray(root.compositionRoles)
    ? root.compositionRoles.flatMap((entry, index): CompositionRoleAssignment[] => {
        const roleEntry = object(entry, `compositionRoles[${index}]`);
        const item = text(roleEntry.item, `compositionRoles[${index}].item`, 240);
        const sourceKind = text(
          roleEntry.sourceKind,
          `compositionRoles[${index}].sourceKind`,
          40,
        ) as CompositionRoleAssignment["sourceKind"];
        const role = text(roleEntry.role, `compositionRoles[${index}].role`, 40) as CompositionRole;
        if (!COMPOSITION_ROLES.includes(role)) {
          throw new Error(`Room composition role "${role}" is invalid`);
        }
        const exactMatches = roleSources.filter(
          (source) =>
            sourceKindForRole(source.kind) === sourceKind &&
            normalized(source.label) === normalized(item),
        );
        const matches = exactMatches.length > 0
          ? exactMatches
          : matchingGroundingSources(item, roleSources).filter(
          (source) => sourceKindForRole(source.kind) === sourceKind,
          );
        if (matches.length !== 1) return [];
        return [{ item: matches[0].label, sourceKind, role }];
      })
    : [];
  const isHomeOffice = /home[\s-]*office|office/i.test(
    `${input.roomType} ${input.roomAnalysis.observedRoomType}`,
  );
  const workstation = preservedItems.find((entry) => /\b(desk|workstation)\b/i.test(entry.item));
  const roleEntries = roleSources.map((source): CompositionRoleAssignment => {
    const expectedKind = sourceKindForRole(source.kind);
    const assignments = proposedRoles.filter(
      (entry) => entry.sourceKind === expectedKind && normalized(entry.item) === normalized(source.label),
    );
    const forcedRole = isHomeOffice && workstation
      ? inferredCompositionRole(source, workstation.item)
      : assignments[0]?.role ?? inferredCompositionRole(source);
    return { item: source.label, sourceKind: expectedKind!, role: forcedRole };
  });
  if (!workstation && roleEntries.filter((entry) => entry.role === "hero").length !== 1) {
    const proposedHero = roleEntries.find((entry) =>
      matchingGroundingSources(proposedHeroElement, sources).some((source) =>
        normalized(source.label) === normalized(entry.item)));
    const fallbackHero = proposedHero ?? roleEntries[0];
    roleEntries.forEach((entry) => {
      if (entry !== fallbackHero && entry.role === "hero") entry.role = inferredCompositionRole(
        roleSources.find((source) => normalized(source.label) === normalized(entry.item))!,
      );
    });
    if (fallbackHero) fallbackHero.role = "hero";
  }
  const heroRole = roleEntries.find((entry) => entry.role === "hero")!;
  if (!heroRole) throw new Error("Room composition must assign exactly one hero role");
  const heroElement = heroRole.item;
  if (
    isHomeOffice &&
    workstation &&
    !(
      heroRole.sourceKind === "preserved_object" &&
      normalized(heroRole.item) === normalized(workstation.item)
    )
  ) {
    throw new Error(
      `Room composition must default to the preserved ${workstation.item} as the home-office hero`,
    );
  }
  const hierarchyEntries = [
    heroElement,
    ...foreground,
    ...midground,
    ...background,
    ...verticalAccents,
    ...focalMoments,
  ];
  if (hierarchyEntries.some((entry) => referencesRejectedProduct(entry, input.layoutPlan))) {
    throw new Error("Room composition cannot restore or reposition a product rejected by the layout plan");
  }
  for (const entry of hierarchyEntries) {
    const matches = matchingGroundingSources(entry, sources);
    if (matches.length === 0) {
      throw new Error(
        `Room composition hierarchy entry "${entry}" must resolve to an accepted product, preserved object, designer filler, or architectural feature`,
      );
    }
  }
  const hierarchyGroups = [
    foreground,
    midground,
    background,
    verticalAccents,
    focalMoments,
  ];
  for (const source of sources) {
    const usedGroups = hierarchyGroups.filter((group) =>
      group.some((entry) => matchingGroundingSources(entry, [source]).length > 0));
    if (usedGroups.length > 2) {
      throw new Error(
        `Room composition cannot reuse "${source.label}" across ${usedGroups.length} hierarchy jobs without genuine differentiation`,
      );
    }
  }
  const foregroundText = foreground.join(" ");
  for (const entry of roleEntries.filter((roleEntry) => roleEntry.role === "background_anchor")) {
    if (matchingGroundingSources(foregroundText, sources).some((source) =>
      normalized(source.label) === normalized(entry.item))) {
      throw new Error(`Room composition background anchor "${entry.item}" cannot occupy the foreground`);
    }
  }
  const materialApplications = Array.isArray(materials.materialApplications)
    ? materials.materialApplications.map((entry, index) =>
        normalizeMaterialApplication(entry, index, sources))
    : [];
  if (materialApplications.length === 0) {
    throw new Error("Room composition materialApplications must contain at least one grounded application");
  }
  const practicalLighting = Array.isArray(lighting.practicalLighting)
    ? lighting.practicalLighting.map((entry, index) =>
        normalizePracticalLighting(entry, index, sources))
    : [];
  const compositionNeeds: CompositionNeeds = {
    foregroundGrounding: resolveCompositionNeed(
      compositionNeed(needs.foregroundGrounding, "foregroundGrounding"),
      foreground.length > 0,
      "foregroundGrounding",
    ),
    softness: resolveCompositionNeed(
      compositionNeed(needs.softness, "softness"),
      designerFillers.some((filler) =>
        ["rug", "textile", "generic_soft_seating"].includes(filler.category)) ||
        materialApplications.some((application) =>
          /\b(linen|wool|textile|upholstery|woven|fabric)\b/i.test(application.material)),
      "softness",
    ),
    verticalBalance: resolveCompositionNeed(
      compositionNeed(needs.verticalBalance, "verticalBalance"),
      verticalAccents.length > 0,
      "verticalBalance",
    ),
    wallBalance: resolveCompositionNeed(
      compositionNeed(needs.wallBalance, "wallBalance"),
      background.length > 0 || focalMoments.length > 0,
      "wallBalance",
    ),
    practicalLighting: resolveCompositionNeed(
      compositionNeed(needs.practicalLighting, "practicalLighting"),
      practicalLighting.length > 0,
      "practicalLighting",
    ),
    materialRepetition: resolveCompositionNeed(
      compositionNeed(needs.materialRepetition, "materialRepetition"),
      materialApplications.length > 0,
      "materialRepetition",
    ),
  };
  if (
    compositionNeeds.practicalLighting === "resolved" &&
    practicalLighting.length === 0
  ) {
    throw new Error("Room composition practical lighting cannot be resolved without a grounded light source");
  }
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
      throw new Error(
        `Room composition negative space must preserve validated constraint "${constraint.instruction}" precisely`,
      );
    }
  }

  return {
    version: 1,
    heroElement,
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
  const fillers: DesignerFillerRequirement[] = plan.stylingStrategy.designerFillers.map(
    (filler, index) => ({
      kind: "designer-filler",
      id: `designer-filler:${index + 1}`,
      label: filler.category.replace(/_/g, " "),
      filler,
      shoppable: false,
    }),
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

function compositionPrompt(input: RoomCompositionPlannerInput): string {
  const rules = loadRoomRulesGuidance();
  const rejected = input.layoutPlan.omittedProducts.map((product) => ({
    productId: product.productId,
    productName: product.productName,
    reason: product.reason,
  }));
  const groundingAllowlist = {
    acceptedCatalogProducts: input.selectedProducts
      .filter((product) => !product.isPlaceholder && product.id)
      .map((product) => product.name),
    preservedExistingObjects: input.preservationRequirements.map((entry) => entry.item),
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
    ? input.preservationRequirements.find((entry) => /\b(desk|workstation)\b/i.test(entry.item))
    : undefined;
  const exactRoleChecklist = {
    catalogProductsThatRequireRoles: groundingAllowlist.acceptedCatalogProducts,
    requiredPreservedObjectsThatMustAppearInPreservedItemsAndRoles:
      input.preservationRequirements
        .filter((entry) => entry.mode !== "optional")
        .map((entry) => entry.item),
    optionalPreservedObjectsGetRolesOnlyWhenIncludedInPreservedItems:
      input.preservationRequirements
        .filter((entry) => entry.mode === "optional")
        .map((entry) => entry.item),
    approvedSourceKindValues: ["catalog_product", "preserved_object", "designer_filler"],
    ...(officeWorkstation ? { requiredHero: officeWorkstation.item } : {}),
  };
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
    "products remain subordinate unless the room program explicitly requires otherwise. Assign exactly one independent composition " +
    "role to every selected catalog product, every object actually included in preservedItems, and every designer filler. Do not " +
    "assign roles to architecture, omitted optional objects, placeholders, or anything else. Use sourceKind only from the schema enum. " +
    "Every hierarchy entry and heroElement must name one concrete accepted catalog product, preserved existing object, " +
    "approved designer filler, or existing architectural feature. Never use planner role IDs, abstract labels, or an " +
    "unauthorized object. Deliberately create photographic foreground depth, a primary midground hero, an architectural " +
    "or furnishing background anchor, vertical balance, and protected negative space. Do not reuse one object in three or more " +
    "hierarchy jobs merely to satisfy the schema. Every materialApplications target must be a concise object name—not a sentence " +
    "copied from room analysis—and must name an accepted product, preserved object, or approved filler. Existing fixed materials " +
    "are coordination context, not new material applications. Explain how each new material repeats, softens, grounds, or coordinates. " +
    "Distinguish daylight, practicalLighting, exposureIntent, and shadowIntent. Every practical light must name an existing or " +
    "approved lighting object and its purpose; never invent architectural light sources. " +
    "Copy every validated spatial constraint into negativeSpaceInstructions with its specific path/feature wording; do not " +
    "replace it with a vague summary or place it in hierarchy, fillers, materials, or focal moments. " +
    "Functional preservation keeps the function but does not require visual identity; exact " +
    "preservation keeps the visible object; optional preservation is retained only when it improves the design. " +
    `House style: ${rules.houseStyle}. Earthy Modern thesis: ${rules.designThesis}. ` +
    `Style ID: ${input.styleId ?? EARTHY_MODERN_STYLE_ID}. Room type: ${input.roomType}. ` +
    `GROUNDING ALLOWLIST: ${JSON.stringify(groundingAllowlist)}. Use these exact object/feature names in heroElement, ` +
    "visualHierarchy, focalMoments, materialApplications targets, and practicalLighting sources. A newly proposed " +
    "designer filler may be referenced only by its exact category and purpose from designerFillers. " +
    `Room analysis: ${JSON.stringify(input.roomAnalysis)}. ` +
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
    `Preservation requirements: ${JSON.stringify(input.preservationRequirements)}. ` +
    `EXACT ROLE CHECKLIST: ${JSON.stringify(exactRoleChecklist)}. The compositionRoles item set must exactly equal the catalog products, ` +
    "the final preservedItems item set, and every designerFiller expressed as \"category: purpose\"—no missing or extra entries. " +
    (officeWorkstation
      ? `MANDATORY HOME-OFFICE HERO: heroElement must be "${officeWorkstation.item}", and its preserved_object role must be hero. No catalog product may be hero in this plan. `
      : "") +
    "COMPLETENESS CHECK: a sparse catalog product cannot by itself resolve foreground grounding, softness, vertical balance, wall balance, " +
    "practical lighting, and material repetition. Authorize only the restrained designer fillers actually needed, but add a rug or textile " +
    "when softness/foreground grounding is otherwise absent, a plant when vertical balance is otherwise absent, and grounded small lighting " +
    "when no preserved practical light resolves that need. " +
    `Rejected products that must remain absent: ${JSON.stringify(rejected)}. ` +
    "Return only JSON matching this schema exactly: " +
    JSON.stringify(ROOM_COMPOSITION_PLAN_JSON_SCHEMA)
  );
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

function parseCompositionResponse(
  raw: string,
  input: RoomCompositionPlannerInput,
): RoomCompositionPlan {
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
  return validateRoomCompositionPlan(JSON.parse(objectMatch[0]), input);
}

export async function planRoomComposition(
  input: RoomCompositionPlannerInput,
  log: PipelineLogger,
  predictionContext?: ScoutPredictionContext,
): Promise<RoomCompositionPlannerResult> {
  const prompt = compositionPrompt(input);
  const replicateToken = process.env.REPLICATE_API_TOKEN;
  const managedToken = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const managedBaseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  let lastError: unknown = new Error("No room composition planner is configured");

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
      try {
        const result = await runScoutPrediction({
          stage: "composition-plan",
          attempt,
          input: scoutInput,
          token: replicateToken,
          context: predictionContext ?? { log },
        });
        const raw = joinedOutput(result.output);
        return {
          plan: parseCompositionResponse(raw, input),
          plannerProvider: "scout",
          plannerFallbackUsed: false,
        };
      } catch (error) {
        lastError = error;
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
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "room_composition_plan",
              strict: true,
              schema: ROOM_COMPOSITION_PLAN_JSON_SCHEMA,
            },
          },
          max_completion_tokens: 4000,
          temperature: 0,
        }),
        signal: AbortSignal.timeout(90_000),
      },
    );
    if (!response.ok) {
      throw new Error(`Managed room composition unavailable (${response.status})`);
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