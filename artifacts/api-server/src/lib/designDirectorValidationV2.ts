import type { CatalogPromptItem } from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";

export const V2_OBJECTIVE_CONFLICT_CODES = [
  "V2_INVALID_CATALOG_ID",
  "V2_MISSING_PRODUCT_REFERENCE",
  "V2_PHYSICAL_FIT_CONFLICT",
  "V2_CIRCULATION_CONFLICT",
  "V2_OPENING_CONFLICT",
  "V2_UNSUPPORTED_INSTALLATION",
  "V2_UNAUTHORIZED_FINISH_CHANGE",
  "V2_INVENTED_ARCHITECTURE",
  "V2_REQUIRED_FUNCTION_LOST",
  "V2_INVALID_EXACT_PRESERVE",
  "V2_CORRECTION_FAILED",
] as const;

export type V2ObjectiveConflictCode =
  (typeof V2_OBJECTIVE_CONFLICT_CODES)[number];

export interface V2ObjectiveConflict {
  code: V2ObjectiveConflictCode;
  message: string;
  productId?: string;
  affectedInstruction?: string;
}

export type V2ValidationResult =
  | { status: "valid"; plan: DesignDirectorPlan }
  | { status: "objective_conflict"; conflicts: V2ObjectiveConflict[] };

export interface V2RedesignPermissions {
  architectureGeometryLocked: true;
  editableFixedFinishes: {
    wallPaint: boolean;
    panelFinish: boolean;
    trimFinish: boolean;
    woodFinish: boolean;
  };
  construction: {
    electrical: boolean;
    plumbing: boolean;
    millwork: boolean;
  };
}

export const DEFAULT_V2_REDESIGN_PERMISSIONS: V2RedesignPermissions = {
  architectureGeometryLocked: true,
  editableFixedFinishes: {
    wallPaint: true,
    panelFinish: true,
    trimFinish: true,
    woodFinish: true,
  },
  construction: {
    electrical: false,
    plumbing: false,
    millwork: false,
  },
};

export interface V2CatalogRecord {
  id: string;
  name: string;
  category: string;
  widthIn?: number | null;
  depthIn?: number | null;
  heightIn?: number | null;
  referenceImageAvailable: boolean;
  available?: boolean;
}

export interface V2ValidationInput {
  plan: DesignDirectorPlan;
  roomAnalysis: RoomAnalysis;
  eligibleCatalogCandidates: CatalogPromptItem[];
  catalogRecords: V2CatalogRecord[];
  roomDimensions?: {
    widthFt?: number;
    lengthFt?: number;
    ceilingHeightFt?: number;
  };
  permissions?: V2RedesignPermissions;
}

export interface V2ValidationDiagnostics {
  architectureGeometryLocked: true;
  editableFixedFinishes: string[];
  catalogDecisionCompleteness: "passed" | "conflict";
  architectureValidation: "passed" | "conflict";
  finishEditingValidation: "passed" | "conflict";
  physicalFitValidation: "passed" | "conflict";
  circulationValidation: "passed" | "conflict";
  installationValidation: "passed" | "conflict";
  functionValidation: "passed" | "conflict";
  exactExistingObjectValidation: "passed" | "conflict";
  selectedCatalogProductIds: string[];
  rejectedCatalogProductIds: string[];
  selectedCeilingFixtureHasObservedInstallationPoint: boolean | null;
}

export interface V2ValidationEvaluation {
  result: V2ValidationResult;
  diagnostics: V2ValidationDiagnostics;
}

const lower = (value: string) => value.toLowerCase();
const positiveFinite = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 1_000;
const imageUrl = (candidate: CatalogPromptItem) =>
  candidate.primaryReferenceImage?.url ?? candidate.imageUrls?.[0];

function observedText(analysis: RoomAnalysis): string {
  return [
    ...analysis.existingFurnishings,
    ...analysis.fixedElements.builtIns,
    ...analysis.fixedElements.permanentFeatures,
    analysis.fixedElements.trimAndMillwork,
    analysis.fixedElements.flooring.description,
    analysis.fixedElements.wallFinish.color,
    analysis.focalWall.wallId,
    ...analysis.constraints,
  ].join(" ").toLowerCase();
}

const OBJECT_NOUNS = [
  "desk", "chair", "monitor", "arm", "printer", "lamp", "table", "sofa",
  "recliner", "rug", "art", "print", "basket", "bin", "trash", "bag",
  "computer", "shelf", "storage", "cabinet", "curtain",
];

function refersToObservedObject(value: string, analysis: RoomAnalysis): boolean {
  const source = observedText(analysis);
  const nouns = OBJECT_NOUNS.filter((noun) => lower(value).includes(noun));
  if (nouns.length > 0) return nouns.some((noun) => source.includes(noun));
  const tokens = lower(value).match(/[a-z]{4,}/g) ?? [];
  return tokens.filter((token) => source.includes(token)).length >= 2;
}

function hasObservedCeilingInstallation(analysis: RoomAnalysis): boolean {
  const source = [
    ...analysis.fixedElements.permanentFeatures,
    ...analysis.fixedElements.builtIns,
    analysis.fixedElements.trimAndMillwork,
    ...analysis.existingFurnishings,
    ...analysis.constraints,
  ].join(" ").toLowerCase();
  return /(ceiling.{0,40}(fixture|light|junction|electrical|mount|box))|((fixture|light|junction|electrical|mount|box).{0,40}ceiling)/i
    .test(source);
}

function isCeilingFixture(candidate: CatalogPromptItem, placement: string): boolean {
  return /chandelier|pendant|ceiling/i.test(
    `${candidate.name} ${candidate.category} ${placement}`,
  );
}

function statesOpeningObstruction(instruction: string): boolean {
  if (/\b(unobstructed|clear of|keep.{0,25}clear|preserv\w*.{0,30}(opening|door|window)|do not block|does not block|without blocking)\b/i
    .test(instruction)) return false;
  return /(block|cover|across|in front of).{0,30}(door|window|opening)|(door|window|opening).{0,30}(block|cover)/i
    .test(instruction);
}

function statesCirculationObstruction(instruction: string): boolean {
  if (/\b(unobstructed|clear route|clear path|keep.{0,30}clear|preserv\w*.{0,40}(circulation|walkway|path)|do not block|does not block|without blocking|without obstructing)\b/i
    .test(instruction)) return false;
  return /(block|obstruct|occupy).{0,40}(circulation|walkway|path)|(circulation|walkway|path).{0,40}(block|obstruct)/i
    .test(instruction);
}

function requestsCeilingInstallation(instruction: string): boolean {
  if (/\b(do not|don't|no|avoid|without|make no)\b.{0,80}\b(install|add|hang|mount|ceiling fixture|ceiling light|chandelier|pendant)\b/i
    .test(instruction)) return false;
  return /\b(install|add|hang|mount)\b.{0,50}\b(chandelier|pendant|ceiling fixture|ceiling light)\b/i
    .test(instruction);
}

const ARCHITECTURE_MODIFICATION_ACTIONS =
  /\b(move|remove|relocate|resize|raise|lower|add|install|create|change|alter|modify)\b/gi;
const ARCHITECTURE_MODIFICATION_TARGET =
  /\b(wall|window|door|doorway|opening|ceiling|built-?in|sconce|junction box|electrical system|electrical infrastructure|fixture|millwork)\b/i;
const NEGATED_ARCHITECTURE_ACTION =
  /\b(do not|don't|avoid|without|preserve|retain|keep(?:\s+\w+){0,4}\s+(?:unchanged|intact|as[-\s]?is))\b/i;

function hasAffirmativeArchitectureModification(instruction: string): boolean {
  // Evaluate each independent clause so a prohibition does not mask a separate
  // affirmative request, e.g. "Preserve the ceiling but add a hardwired sconce."
  const clauses = instruction.split(/[.;]|\b(?:but|however|while)\b/gi);
  return clauses.some((clause) => {
    for (const action of clause.matchAll(ARCHITECTURE_MODIFICATION_ACTIONS)) {
      const verb = action[1]?.toLowerCase();
      const afterAction = clause.slice(
        (action.index ?? 0) + action[0].length,
        (action.index ?? 0) + action[0].length + 60,
      );
      if (!ARCHITECTURE_MODIFICATION_TARGET.test(afterAction)) continue;
      if (verb === "lower" && !/^\s+(?:the|an?|existing)\b/i.test(afterAction)) {
        continue;
      }
      const beforeAction = clause.slice(0, action.index);
      if (!NEGATED_ARCHITECTURE_ACTION.test(beforeAction)) return true;
    }
    return false;
  });
}

function explicitMeasurementsInInches(value: string): number[] {
  const measurements: number[] = [];
  const pattern = /(\d+(?:\.\d+)?)\s*(feet|foot|ft|inches|inch|in)\b/gi;
  for (const match of value.matchAll(pattern)) {
    const amount = Number(match[1]);
    if (!Number.isFinite(amount)) continue;
    measurements.push(/^f/i.test(match[2] ?? "") ? amount * 12 : amount);
  }
  return measurements;
}

function add(
  conflicts: V2ObjectiveConflict[],
  code: V2ObjectiveConflictCode,
  message: string,
  details: Pick<V2ObjectiveConflict, "productId" | "affectedInstruction"> = {},
) {
  conflicts.push({ code, message, ...details });
}

function statusFor(
  conflicts: V2ObjectiveConflict[],
  codes: V2ObjectiveConflictCode[],
): "passed" | "conflict" {
  return conflicts.some((conflict) => codes.includes(conflict.code))
    ? "conflict"
    : "passed";
}

export function evaluateV2DesignDirectorPlan(
  input: V2ValidationInput,
): V2ValidationEvaluation {
  const permissions = input.permissions ?? DEFAULT_V2_REDESIGN_PERMISSIONS;
  const conflicts: V2ObjectiveConflict[] = [];
  const candidates = new Map(
    input.eligibleCatalogCandidates.flatMap((candidate) =>
      candidate.id ? [[candidate.id, candidate] as const] : []),
  );
  const records = new Map(input.catalogRecords.map((record) => [record.id, record]));
  const selections = new Map(
    input.plan.catalogSelections.map((selection) => [selection.productId, selection]),
  );
  const decisions = new Map<string, "selected" | "rejected">();

  for (const decision of input.plan.catalogDecisions) {
    if (decisions.has(decision.productId)) {
      add(conflicts, "V2_INVALID_CATALOG_ID",
        `Catalog product ${decision.productId} appears more than once in catalogDecisions.`,
        { productId: decision.productId });
    }
    decisions.set(decision.productId, decision.decision);
  }
  for (const id of candidates.keys()) {
    if (!decisions.has(id)) {
      add(conflicts, "V2_INVALID_CATALOG_ID",
        `Eligible catalog product ${id} is missing from catalogDecisions.`,
        { productId: id });
    }
  }
  for (const [id, decision] of decisions) {
    if (!candidates.has(id) || (decision === "selected") !== selections.has(id)) {
      add(conflicts, "V2_INVALID_CATALOG_ID",
        `Catalog decision for ${id} is inconsistent with the eligible snapshot or catalogSelections.`,
        { productId: id });
    }
  }

  let selectedCeilingFixture = false;
  const ceilingInstallationObserved = hasObservedCeilingInstallation(input.roomAnalysis);
  for (const [id, selection] of selections) {
    const candidate = candidates.get(id);
    const record = records.get(id);
    if (!candidate || !record || record.available === false) {
      add(conflicts, "V2_INVALID_CATALOG_ID",
        `Selected product ${id} is invented, stale, unavailable, or absent from the exact eligible snapshot.`,
        { productId: id, affectedInstruction: selection.placementIntent });
      continue;
    }
    if (candidate.name !== record.name || candidate.category !== record.category) {
      add(conflicts, "V2_INVALID_CATALOG_ID",
        `Selected product ${id} no longer matches the expected catalog metadata.`,
        { productId: id });
    }
    if (!imageUrl(candidate) || !record.referenceImageAvailable) {
      add(conflicts, "V2_MISSING_PRODUCT_REFERENCE",
        `Selected product ${id} has no usable reference image for exact rendering.`,
        { productId: id });
    }
    for (const [field, value] of [
      ["width", candidate.widthIn],
      ["depth", candidate.depthIn],
      ["height", candidate.heightIn],
    ] as const) {
      if (value !== null && value !== undefined && !positiveFinite(value)) {
        add(conflicts, "V2_PHYSICAL_FIT_CONFLICT",
          `Selected product ${id} has an implausible ${field} dimension in inches.`,
          { productId: id });
      }
    }
    const roomWidthIn = input.roomDimensions?.widthFt
      ? input.roomDimensions.widthFt * 12
      : null;
    const roomLengthIn = input.roomDimensions?.lengthFt
      ? input.roomDimensions.lengthFt * 12
      : null;
    if ((roomWidthIn && candidate.widthIn && candidate.widthIn > roomWidthIn) ||
      (roomLengthIn && candidate.depthIn && candidate.depthIn > roomLengthIn)) {
      add(conflicts, "V2_PHYSICAL_FIT_CONFLICT",
        `Selected product ${id} cannot fit within the known room dimensions.`,
        { productId: id, affectedInstruction: selection.placementIntent });
    }
    if (statesOpeningObstruction(selection.placementIntent)) {
      add(conflicts, "V2_OPENING_CONFLICT",
        `Selected product ${id} is instructed to obstruct a known opening.`,
        { productId: id, affectedInstruction: selection.placementIntent });
    }
    if (statesCirculationObstruction(selection.placementIntent)) {
      add(conflicts, "V2_CIRCULATION_CONFLICT",
        `Selected product ${id} is instructed to block required circulation.`,
        { productId: id, affectedInstruction: selection.placementIntent });
    }
    const productText = `${candidate.name} ${candidate.category} ${selection.role}`;
    if (/curtain|drape/i.test(productText) &&
      input.roomAnalysis.openings.windows.length === 0) {
      add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
        `Selected curtains require a window, but no window is observed.`,
        { productId: id, affectedInstruction: selection.placementIntent });
    }
    if (isCeilingFixture(candidate, selection.placementIntent)) {
      selectedCeilingFixture = true;
      if (!ceilingInstallationObserved && !permissions.construction.electrical) {
        add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
          `Selected ceiling fixture ${id} has no observed ceiling electrical or mounting point and electrical construction is not authorized.`,
          { productId: id, affectedInstruction: selection.placementIntent });
      }
    }
  }

  const eligibleCatalogIdentities = [...candidates.values()].flatMap((candidate) => [
    ...(candidate.id ? [candidate.id] : []),
    candidate.name,
  ]).filter((identity) => identity.trim().length > 0);
  const knownRoomLimitsInches = [
    input.roomDimensions?.widthFt ? input.roomDimensions.widthFt * 12 : null,
    input.roomDimensions?.lengthFt ? input.roomDimensions.lengthFt * 12 : null,
    input.roomDimensions?.ceilingHeightFt
      ? input.roomDimensions.ceilingHeightFt * 12
      : input.roomAnalysis.estimatedCeilingHeightFt * 12,
  ].filter((value): value is number => typeof value === "number" && value > 0);
  const largestKnownRoomLimit = knownRoomLimitsInches.length > 0
    ? Math.max(...knownRoomLimitsInches)
    : null;
  for (const support of input.plan.supportingDesign) {
    const supportText = `${support.item} ${support.placementIntent} ${support.designPurpose}`;
    const catalogIdentity = eligibleCatalogIdentities.find((identity) =>
      supportText.toLowerCase().includes(identity.toLowerCase()));
    if (catalogIdentity) {
      add(conflicts, "V2_INVALID_CATALOG_ID",
        "supportingDesign must describe a generated non-catalog object rather than an eligible catalog identity.",
        { affectedInstruction: supportText });
    }
    const measurements = explicitMeasurementsInInches(supportText);
    if (largestKnownRoomLimit !== null &&
      measurements.some((measurement) => measurement > largestKnownRoomLimit)) {
      add(conflicts, "V2_PHYSICAL_FIT_CONFLICT",
        "A supporting design item explicitly exceeds the largest known room dimension.",
        { affectedInstruction: supportText });
    }
    if (/\b(built-in|floor-to-ceiling|wall-to-wall)\b.{0,50}\b(shelving|shelves|cabinet|storage|bookcase|millwork)\b/i
      .test(supportText) && !permissions.construction.millwork) {
      add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
        "A supporting design item requires new millwork construction that is not authorized.",
        { affectedInstruction: supportText });
    }
    if (/\b(remove|block|obstruct|disable)\b.{0,40}\b(workstation|desk|task chair|monitor|task light|task lighting)\b/i
      .test(supportText)) {
      add(conflicts, "V2_REQUIRED_FUNCTION_LOST",
        "A supporting design item conflicts with a required room function.",
        { affectedInstruction: supportText });
    }
  }

  const positiveInstructions = [
    ...input.plan.redesignExisting,
    ...input.plan.designMoves.map((move) => move.instruction),
    ...input.plan.catalogSelections.map((selection) => selection.placementIntent),
    ...input.plan.supportingDesign.flatMap((item) => [
      item.item,
      item.placementIntent,
      item.designPurpose,
    ]),
    input.plan.lightingDirection,
  ];
  for (const instruction of positiveInstructions) {
    if (/\b(window|curtain|drape)\b/i.test(instruction) &&
      input.roomAnalysis.openings.windows.length === 0 &&
      !/\b(no|not|avoid|without|do not)\b/i.test(instruction)) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        "The plan references a window that is not present in the source analysis.",
        { affectedInstruction: instruction });
    }
    if (hasAffirmativeArchitectureModification(instruction)) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        "The plan attempts to alter locked architecture geometry.",
        { affectedInstruction: instruction });
    }
    if (requestsCeilingInstallation(instruction) &&
      !ceilingInstallationObserved &&
      !permissions.construction.electrical) {
      add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
        "The instruction requires a ceiling fixture, but no supported ceiling electrical or mounting point is observed.",
        { affectedInstruction: instruction });
    }
    if (statesOpeningObstruction(instruction)) {
      add(conflicts, "V2_OPENING_CONFLICT",
        "A design instruction obstructs a known opening.",
        { affectedInstruction: instruction });
    }
    if (statesCirculationObstruction(instruction)) {
      add(conflicts, "V2_CIRCULATION_CONFLICT",
        "A design instruction blocks required circulation.",
        { affectedInstruction: instruction });
    }
    if (/\b(move|relocate|rewire)\b.{0,30}\b(outlet|junction|electrical|plumbing|pipe)\b/i
      .test(instruction)) {
      add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
        "A design instruction requires unapproved hidden infrastructure work.",
        { affectedInstruction: instruction });
    }
  }

  const finishRules: Array<[RegExp, boolean]> = [
    [/\b(wall|walls)\b/i, permissions.editableFixedFinishes.wallPaint],
    [/\b(panel|paneling)\b/i, permissions.editableFixedFinishes.panelFinish],
    [/\b(trim|millwork)\b/i, permissions.editableFixedFinishes.trimFinish],
    [/\b(wood|cap)\b/i, permissions.editableFixedFinishes.woodFinish],
  ];
  for (const instruction of input.plan.redesignExisting) {
    if (/\b(paint|repaint|stain|tone|seal|finish|color)\b/i.test(instruction)) {
      const applicable = finishRules.filter(([pattern]) => pattern.test(instruction));
      if (applicable.length === 0 || applicable.some(([, allowed]) => !allowed)) {
        add(conflicts, "V2_UNAUTHORIZED_FINISH_CHANGE",
          "The requested fixed-finish edit is not authorized by the current redesign permissions.",
          { affectedInstruction: instruction });
      }
    }
    if (/\b(move|relocate|rewire)\b.{0,30}\b(outlet|junction|electrical|plumbing|pipe)\b/i
      .test(instruction)) {
      add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
        "The instruction requires unapproved hidden infrastructure work.",
        { affectedInstruction: instruction });
    }
  }

  for (const kept of input.plan.exactExistingObjectsToKeep) {
    if (!refersToObservedObject(kept.object, input.roomAnalysis)) {
      add(conflicts, "V2_INVALID_EXACT_PRESERVE",
        `Exact-preserve object "${kept.object}" is not present in the source analysis.`,
        { affectedInstruction: kept.object });
    }
  }

  const allowedRefinement = /\b(wall|paint|panel|wood|cap|trim|finish|art|print|printer|supply|desk|cable|cord|power|trash|waste|bin|bag|basket|paper|container|clutter|outlet)\b/i;
  for (const instruction of input.plan.redesignExisting) {
    if (!allowedRefinement.test(instruction) &&
      !refersToObservedObject(instruction, input.roomAnalysis)) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        "The redesign instruction does not refer to an observed object, observed finish, or allowed utility refinement.",
        { affectedInstruction: instruction });
    }
  }

  if (/office/i.test(input.roomAnalysis.observedRoomType)) {
    const functions = input.plan.functionalRequirements.join(" ").toLowerCase();
    for (const [label, pattern] of [
      ["workstation", /workstation|desk|computer/],
      ["ergonomic seating", /ergonomic|seating|chair/],
      ["monitor use", /monitor|computer display/],
      ["task lighting", /\btask\b.{0,20}\b(light|lighting)\b|work light/],
    ] as const) {
      if (!pattern.test(functions)) {
        add(conflicts, "V2_REQUIRED_FUNCTION_LOST",
          `The office plan does not retain required ${label}.`);
      }
    }
    const circulation = input.plan.functionalRequirements.join(" ");
    if (input.roomAnalysis.circulationPaths.length > 0 &&
      !/circulation|path|walkway|clear|open/i.test(circulation)) {
      add(conflicts, "V2_REQUIRED_FUNCTION_LOST",
        "The office plan does not retain the observed circulation requirement.");
    }
  }

  const diagnostics: V2ValidationDiagnostics = {
    architectureGeometryLocked: true,
    editableFixedFinishes: Object.entries(permissions.editableFixedFinishes)
      .filter(([, allowed]) => allowed)
      .map(([name]) => name),
    catalogDecisionCompleteness: statusFor(conflicts, ["V2_INVALID_CATALOG_ID"]),
    architectureValidation: statusFor(conflicts, [
      "V2_INVENTED_ARCHITECTURE", "V2_OPENING_CONFLICT",
    ]),
    finishEditingValidation: statusFor(conflicts, ["V2_UNAUTHORIZED_FINISH_CHANGE"]),
    physicalFitValidation: statusFor(conflicts, ["V2_PHYSICAL_FIT_CONFLICT"]),
    circulationValidation: statusFor(conflicts, ["V2_CIRCULATION_CONFLICT"]),
    installationValidation: statusFor(conflicts, [
      "V2_UNSUPPORTED_INSTALLATION", "V2_MISSING_PRODUCT_REFERENCE",
    ]),
    functionValidation: statusFor(conflicts, ["V2_REQUIRED_FUNCTION_LOST"]),
    exactExistingObjectValidation: statusFor(conflicts, ["V2_INVALID_EXACT_PRESERVE"]),
    selectedCatalogProductIds: [...selections.keys()],
    rejectedCatalogProductIds: [...decisions]
      .filter(([, decision]) => decision === "rejected")
      .map(([id]) => id),
    selectedCeilingFixtureHasObservedInstallationPoint: selectedCeilingFixture
      ? ceilingInstallationObserved || permissions.construction.electrical
      : null,
  };
  return {
    result: conflicts.length === 0
      ? { status: "valid", plan: input.plan }
      : { status: "objective_conflict", conflicts },
    diagnostics,
  };
}

export function validateV2DesignDirectorPlan(
  input: V2ValidationInput,
): V2ValidationResult {
  return evaluateV2DesignDirectorPlan(input).result;
}

/** Only products without product-specific objective conflicts remain eligible for correction. */
export function remainingCandidatesAfterObjectiveConflicts(
  candidates: CatalogPromptItem[],
  conflicts: V2ObjectiveConflict[],
): CatalogPromptItem[] {
  const blocked = new Set(conflicts.flatMap((conflict) =>
    conflict.productId ? [conflict.productId] : []));
  return candidates.filter((candidate) => !candidate.id || !blocked.has(candidate.id));
}