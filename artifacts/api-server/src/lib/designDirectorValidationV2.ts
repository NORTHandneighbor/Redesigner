import type { CatalogPromptItem } from "./interiorRestyle.js";
import type { RoomAnalysis, ObservedRoomObject } from "./roomAnalysis.js";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import {
  canonicalizeObservedObject,
  referencedCanonicalTypes,
} from "./canonicalObjectEvidence.js";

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
  /** Structured context consumed by the single correction pass. */
  canonicalTarget?: string;
  operation?: string;
  authoritativeSourceFact?: string;
  allowedOperations?: string[];
  disallowedOperations?: string[];
  issueType?: "identity" | "operation" | "geometry" | "installation" | "evidence" | "finish authorization";
  evidenceStatus?: "valid" | "absent" | "uncertain";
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

function requestedFixedHint(value: string): true | undefined {
  return /\b(built[\s-]?in|permanent|millwork)\b/i.test(value) ? true : undefined;
}

function requestedLocation(value: string): string | null {
  const normalized = value.toLowerCase();
  return normalized.match(/\b(left|right|back|front)\b(?=[-\s]+(?:side|wall|edge|corner))/)?.[1] ??
    normalized.match(/\b(center|ceiling)\b/)?.[1] ??
    null;
}

function locationSupportsRequest(
  value: string,
  item: ObservedRoomObject,
  canonicalType: string | undefined,
  analysis: RoomAnalysis,
): boolean {
  const location = requestedLocation(value);
  if (!location) return true;
  const itemLocation = `${item.approximateLocation ?? ""} ${item.displayLabel}`.toLowerCase();
  if (itemLocation.includes(location)) return true;
  if (canonicalType === "window") {
    return analysis.openings.windows.some((opening) =>
      opening.wallId.toLowerCase().includes(location));
  }
  if (canonicalType === "door") {
    return analysis.openings.doors.some((opening) =>
      opening.wallId.toLowerCase().includes(location));
  }
  return false;
}
export { canonicalizeObservedObject };

function registryFor(analysis: RoomAnalysis): ObservedRoomObject[] | undefined {
  return analysis.observedObjects;
}

function observedObjectMatch(
  value: string,
  analysis: RoomAnalysis,
  canonicalOverride?: string,
): {
  status: "valid" | "absent" | "uncertain";
  fact: string;
  canonicalTarget?: string;
} {
  const canonical = canonicalizeObservedObject(value);
  const requestedTypes = canonicalOverride
    ? [canonicalOverride]
    : referencedCanonicalTypes(value);
  const fixedHint = requestedFixedHint(value);
  const registry = registryFor(analysis);
  if (registry) {
    const matches = registry.filter((item) => {
      const itemCanonical = canonicalizeObservedObject(item.canonicalType) ??
        canonicalizeObservedObject(item.displayLabel);
      if (fixedHint === true && !item.fixed) return false;
      if (itemCanonical && requestedTypes.includes(itemCanonical.canonicalType)) {
        return locationSupportsRequest(
          value,
          item,
          itemCanonical.canonicalType,
          analysis,
        );
      }
      if (itemCanonical && requestedTypes.includes("cabinet") &&
        ["media-console", "display-cabinet", "cabinet"].includes(itemCanonical.canonicalType)) {
        return locationSupportsRequest(value, item, itemCanonical.canonicalType, analysis);
      }
      // A source may identify the opening as a window while its observed label
      // records the covering. Treat that as the same evidence only when the
      // covering is explicitly named, never by arbitrary token overlap.
      return requestedTypes.includes("window-covering") &&
        itemCanonical?.canonicalType === "window" &&
        /\b(blind|shade|valance|covering)\b/i.test(item.displayLabel);
    });
    if (matches.some((item) => item.visuallyObserved &&
      (item.confidence === "high" || item.confidence === "medium"))) {
      const item: ObservedRoomObject = matches.find((entry) => entry.visuallyObserved &&
        (entry.confidence === "high" || entry.confidence === "medium"))!;
      return {
        status: "valid",
        fact: `${item.displayLabel} observed (${item.fixed ? "fixed" : "movable"})`,
        canonicalTarget: canonical?.canonicalType ??
          canonicalizeObservedObject(item.canonicalType)?.canonicalType,
      };
    }
    if (matches.length > 0) return { status: "uncertain", fact: "A possible matching object is recorded, but source evidence is uncertain.", canonicalTarget: canonical?.canonicalType };
    // Fixed finishes are authoritative source evidence even when they are not
    // duplicated in observedObjects.
    if (requestedTypes.includes("flooring")) {
      const sourceFlooring =
        `${analysis.fixedElements.flooring.material} ${analysis.fixedElements.flooring.description}`.toLowerCase();
      const requestedMaterial = value.toLowerCase().match(
        /\b(hardwood|wood|carpet|tile|stone|concrete|vinyl|laminate)\b/,
      )?.[1];
      if (requestedMaterial && !sourceFlooring.includes(requestedMaterial)) {
        return {
          status: "absent",
          fact: `Observed flooring does not match requested ${requestedMaterial} flooring.`,
          canonicalTarget: "flooring",
        };
      }
      return { status: "valid", fact: `Fixed flooring observed: ${analysis.fixedElements.flooring.description}`, canonicalTarget: "flooring" };
    }
    if (requestedTypes.includes("window") && analysis.openings.windows.length > 0) {
      const location = requestedLocation(value);
      const opening = analysis.openings.windows.find((candidate) =>
        !location || candidate.wallId.toLowerCase().includes(location));
      if (opening) {
        return { status: "valid", fact: `Window opening observed on ${opening.wallId}.`, canonicalTarget: "window" };
      }
    }
    if (requestedTypes.includes("wall-finish")) {
      return {
        status: "valid",
        fact: `Fixed wall finish observed: ${analysis.fixedElements.wallFinish.color}.`,
        canonicalTarget: "wall-finish",
      };
    }
    if (requestedTypes.includes("trim") && analysis.fixedElements.trimAndMillwork.trim()) {
      return {
        status: "valid",
        fact: `Fixed trim observed: ${analysis.fixedElements.trimAndMillwork}`,
        canonicalTarget: "trim",
      };
    }
    return { status: "absent", fact: "No matching object exists in the structured source registry.", canonicalTarget: canonical?.canonicalType };
  }
  return {
    status: refersToObservedObject(value, analysis) ? "valid" : "absent",
    fact: refersToObservedObject(value, analysis) ? "Object is present in legacy source text." : "Object is absent from legacy source text.",
    canonicalTarget: canonical?.canonicalType,
  };
}

const OBJECT_NOUNS = [
  "desk", "chair", "monitor", "arm", "printer", "lamp", "table", "sofa",
  "recliner", "rug", "art", "print", "basket", "bin", "trash", "bag",
  "computer", "shelf", "storage", "cabinet", "curtain",
];

function refersToObservedObject(value: string, analysis: RoomAnalysis): boolean {
  if (analysis.observedObjects) return observedObjectMatch(value, analysis).status === "valid";
  const source = observedText(analysis);
  const requested = canonicalizeObservedObject(value);
  if (requested) {
    const sourceEntries: Array<{ value: string; fixed: boolean }> = [
      ...analysis.existingFurnishings.map((entry) => ({ value: entry, fixed: false })),
      ...analysis.fixedElements.builtIns.map((entry) => ({ value: entry, fixed: true })),
      ...analysis.fixedElements.permanentFeatures.map((entry) => ({ value: entry, fixed: true })),
    ];
    if (sourceEntries.some((entry) => {
      const canonical = canonicalizeObservedObject(entry.value);
        return canonical?.canonicalType === requested.canonicalType;
    })) return true;
  }
  const nouns = OBJECT_NOUNS.filter((noun) =>
    new RegExp(`\\b${noun}\\b`, "i").test(value));
  if (nouns.length > 1) return false;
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

function hasAffirmativeObstruction(
  instruction: string,
  actionPattern: RegExp,
  targetPattern: RegExp,
): boolean {
  const clauses = instruction.split(/[,.;]|\b(?:but|however|while)\b/gi);
  return clauses.some((clause) => {
    for (const match of clause.matchAll(actionPattern)) {
      const index = match.index ?? 0;
      const nearby = clause.slice(Math.max(0, index - 45), index + match[0].length + 45);
      if (!targetPattern.test(nearby)) continue;
      const prefix = clause.slice(0, index);
      const lastPolarity = [...prefix.matchAll(/\b(no|without|do\s+not|don't|does\s+not|never|avoid)\b/gi)].at(-1);
      if (lastPolarity) continue;
      return true;
    }
    return false;
  });
}

function statesOpeningObstruction(instruction: string): boolean {
  return hasAffirmativeObstruction(
    instruction,
    /\b(block(?:s|ed|ing)?|obstruct(?:s|ed|ing)?|cover(?:s|ed|ing)?|across|in\s+front\s+of)\b/gi,
    /\b(door|window|opening)\b/i,
  );
}

function statesCirculationObstruction(instruction: string): boolean {
  return hasAffirmativeObstruction(
    instruction,
    /\b(block(?:s|ed|ing)?|obstruct(?:s|ed|ing)?|occupy|occupies|occupied|occupying|narrow(?:s|ed|ing)?|reduc(?:e|es|ed|ing))\b/gi,
    /\b(circulation|walkway|path|aisle|access)\b/i,
  );
}

function observedInstructionMatch(value: string, analysis: RoomAnalysis): ReturnType<typeof observedObjectMatch> {
  const references = referencedCanonicalTypes(value);
  if (references.length <= 1) return observedObjectMatch(value, analysis);
  const location = requestedLocation(value);
  const results = references.map((canonicalType) =>
    observedObjectMatch(
      `${canonicalType.replace(/-/g, " ")}${location ? ` ${location}` : ""}`,
      analysis,
      canonicalType,
    ));
  const absent = results.find((result) => result.status === "absent");
  if (absent) return absent;
  const uncertain = results.find((result) => result.status === "uncertain");
  if (uncertain) return uncertain;
  return {
    status: "valid",
    fact: `All referenced observed objects are verified: ${results.map((result) => result.fact).join("; ")}`,
  };
}

function existingOperationTargetText(instruction: string): string | null {
  const action = /\b(remov(?:e|ing)|replac(?:e|ing)|relocat(?:e|ing)|mov(?:e|ing)|refram(?:e|ing)|edit(?:ing)?|repaint(?:ing)?|refinish(?:ing)?|aim(?:ing)?|retarget(?:ing)?|restyl(?:e|ing))\b/i
    .exec(instruction);
  if (!action) return null;
  const prefix = instruction.slice(Math.max(0, (action.index ?? 0) - 45), action.index ?? 0);
  if (/\b(do\s+not|don't|never|avoid|without)\b/i.test(prefix)) return null;
  const afterAction = instruction.slice((action.index ?? 0) + action[0].length);
  return (afterAction.split(
    /\b(?:from|off|with|toward|rather\s+than|while|without|so\s+that|to\s+make|into)\b/i,
  )[0] ?? afterAction).trim();
}

function cabinetryTargetIsFixed(instruction: string, analysis: RoomAnalysis): boolean {
  if (!analysis.observedObjects) return true;
  const requested = referencedCanonicalTypes(instruction);
  return analysis.observedObjects.some((item) => {
    if (!item.fixed) return false;
    const canonical = canonicalizeObservedObject(item.canonicalType) ??
      canonicalizeObservedObject(item.displayLabel);
    if (!canonical) return false;
    return requested.includes(canonical.canonicalType) ||
      (requested.includes("cabinet") &&
        ["cabinet", "media-console", "display-cabinet"].includes(canonical.canonicalType));
  });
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
      const scopedAfterAction = afterAction.split(
        /\b(?:from|off|without|while|but|however|and\s+(?:do\s+not|don't|avoid|preserve|retain|keep))\b/i,
      )[0] ?? afterAction;
      const architectureTargetText = scopedAfterAction.replace(
        /\bwindow[-\s]?frame\s+(?:decor|art|ornament)\b/gi,
        "decorative frame",
      );
      if (!ARCHITECTURE_MODIFICATION_TARGET.test(architectureTargetText)) continue;
      if (verb === "lower" && !/^\s+(?:the|an?|existing)\b/i.test(afterAction)) {
        continue;
      }
      const beforeAction = clause.slice(0, action.index);
      if (!NEGATED_ARCHITECTURE_ACTION.test(beforeAction)) return true;
    }
    return false;
  });
}

const CABINETRY_GEOMETRY_ACTION =
  /\b(replac(?:e|ing)|swap(?:ping)?|reconstruct(?:ing)?|rebuild(?:ing)?|remov(?:e|ing)|relocat(?:e|ing)|alter(?:ing)?|modif(?:y|ying)|chang(?:e|ing))\b/gi;
const CABINETRY_GEOMETRY_TARGET = /\b(built-?in|cabinets?|cabinetry|millwork)\b/i;

function hasAffirmativeCabinetryGeometryOperation(instruction: string): boolean {
  const clauses = instruction.split(/[.;]|\b(?:but|however|while)\b/gi);
  for (const clause of clauses) {
    const actions = [...clause.matchAll(CABINETRY_GEOMETRY_ACTION)];
    for (const [actionIndex, action] of actions.entries()) {
      const index = action.index ?? 0;
      const nextActionIndex = actions[actionIndex + 1]?.index ?? clause.length;
      const afterAction = clause.slice(index, nextActionIndex);
      if (!CABINETRY_GEOMETRY_TARGET.test(afterAction)) continue;
      if (/\b(hardware|handle|pull|knob)\b/i.test(afterAction)) continue;
      const scopedPrefix = clause.slice(0, index);
      if (!/\b(do not|don't|no|avoid|without)\b/i.test(scopedPrefix)) return true;
    }
  }
  return false;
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
  const defaults: Record<V2ObjectiveConflictCode, Omit<V2ObjectiveConflict, "code" | "message">> = {
    V2_INVALID_CATALOG_ID: {
      canonicalTarget: "catalog product",
      operation: "catalog selection/decision",
      authoritativeSourceFact: "The exact eligible catalog snapshot is authoritative.",
      allowedOperations: ["select only eligible products with matching decisions"],
      disallowedOperations: ["invent or reuse stale catalog identities"],
      issueType: "identity",
    },
    V2_MISSING_PRODUCT_REFERENCE: {
      canonicalTarget: "catalog product reference",
      operation: "exact product rendering",
      authoritativeSourceFact: "A selected product must have an available reference image.",
      allowedOperations: ["select products with usable references"],
      disallowedOperations: ["render without a reference"],
      issueType: "evidence",
    },
    V2_PHYSICAL_FIT_CONFLICT: {
      canonicalTarget: "selected/supporting object dimensions",
      operation: "placement",
      authoritativeSourceFact: "Known room and product dimensions constrain physical fit.",
      allowedOperations: ["recalibrate scale or placement within known dimensions"],
      disallowedOperations: ["place an object exceeding known limits"],
      issueType: "geometry",
    },
    V2_CIRCULATION_CONFLICT: {
      canonicalTarget: "circulation path",
      operation: "placement",
      authoritativeSourceFact: "Observed circulation paths must remain clear.",
      allowedOperations: ["place objects clear of circulation"],
      disallowedOperations: ["block or obstruct required paths"],
      issueType: "geometry",
    },
    V2_OPENING_CONFLICT: {
      canonicalTarget: "door/window/opening",
      operation: "placement",
      authoritativeSourceFact: "Observed openings must remain accessible and unobstructed.",
      allowedOperations: ["preserve clear opening access"],
      disallowedOperations: ["block or cover openings"],
      issueType: "geometry",
    },
    V2_UNSUPPORTED_INSTALLATION: {
      canonicalTarget: "installation/infrastructure",
      operation: "installation",
      authoritativeSourceFact: "Only observed mounting points and authorized construction may be used.",
      allowedOperations: ["use observed installation points or authorized construction"],
      disallowedOperations: ["invent electrical, plumbing, or millwork infrastructure"],
      issueType: "installation",
    },
    V2_UNAUTHORIZED_FINISH_CHANGE: {
      canonicalTarget: "fixed finish",
      operation: "finish edit",
      authoritativeSourceFact: "Fixed finish edits are limited by redesign permissions.",
      allowedOperations: ["use an explicitly authorized finish edit"],
      disallowedOperations: ["unauthorized finish, hardware, counter, or geometry replacement"],
      issueType: "finish authorization",
    },
    V2_INVENTED_ARCHITECTURE: {
      canonicalTarget: "locked architecture",
      operation: "geometry/construction",
      authoritativeSourceFact: "Source architecture and geometry are locked.",
      allowedOperations: ["preserve observed architecture"],
      disallowedOperations: ["invent, move, remove, or reconstruct locked architecture"],
      issueType: "geometry",
    },
    V2_REQUIRED_FUNCTION_LOST: {
      canonicalTarget: "required room function",
      operation: "function preservation",
      authoritativeSourceFact: "Observed function-critical requirements must remain usable.",
      allowedOperations: ["preserve required functions through recalibration"],
      disallowedOperations: ["remove, block, or disable required function"],
      issueType: "operation",
    },
    V2_INVALID_EXACT_PRESERVE: {
      canonicalTarget: "observed object",
      operation: "exact preserve",
      authoritativeSourceFact: "Exact-preserve claims require verified source-object evidence.",
      allowedOperations: ["preserve only verified observed objects"],
      disallowedOperations: ["invent or assert uncertain exact-preserve objects"],
      issueType: "evidence",
    },
    V2_CORRECTION_FAILED: {
      canonicalTarget: "corrected design plan",
      operation: "objective correction",
      authoritativeSourceFact: "The single corrected plan must pass deterministic validation.",
      allowedOperations: ["return a plan satisfying all supplied facts"],
      disallowedOperations: ["return a plan with unresolved objective conflicts"],
      issueType: "operation",
    },
  };
  conflicts.push({
    code,
    message,
    ...defaults[code],
    ...details,
  });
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
    const authorizedMillworkConstruction =
      permissions.construction.millwork &&
      hasAffirmativeCabinetryGeometryOperation(instruction);
    if (hasAffirmativeArchitectureModification(instruction) && !authorizedMillworkConstruction) {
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
    [/\b(wood|cap|cabinet|cabinetry|built-?in)\b/i, permissions.editableFixedFinishes.woodFinish],
  ];
  for (const instruction of input.plan.redesignExisting) {
    const clauses: string[] = [];
    let clauseStart = 0;
    for (const boundary of instruction.matchAll(/[,;]|\b(?:but|however|while)\b/gi)) {
      clauses.push(instruction.slice(clauseStart, boundary.index));
      clauseStart = (boundary.index ?? 0) + boundary[0].length;
    }
    clauses.push(instruction.slice(clauseStart));
    const affirmativeFinishClauses = clauses.filter((clause) => {
      if (!/\b(repaint|paint|refinish|stain|tone|seal|finish|color)\b/i.test(clause)) return false;
      if (/\b(leave|retain|preserve|keep)\b.{0,45}\b(unchanged|as[-\s]?is|intact|untouched|current|existing)\b/i.test(clause) &&
        !/\b(repaint|paint|refinish|stain|tone|seal|change|edit|apply)\b/i.test(clause.replace(/\b(leave|retain|preserve|keep)\b/gi, ""))) return false;
      if (/\bno\s+finish\s+change\b/i.test(clause)) return false;
      const boundary = instruction.indexOf(clause);
      const before = instruction.slice(0, boundary);
      const lastReset = Math.max(
        before.toLowerCase().lastIndexOf("but"),
        before.toLowerCase().lastIndexOf("however"),
        before.toLowerCase().lastIndexOf("while"),
      );
      const actionIndex = clause.search(/\b(repaint|paint|refinish|stain|tone|seal|finish|color)\b/i);
      const scopedPrefix = `${before.slice(lastReset + 1)} ${clause.slice(0, Math.max(0, actionIndex))}`;
      return !/\b(do not|don't|no|avoid)\b/i.test(scopedPrefix);
    });
    for (const clause of affirmativeFinishClauses) {
      const operation = /\b(replace|swap|introduce|add)\b.{0,25}\b(counter|countertop|hardware|handle|pull)\b/i.test(clause)
        ? "replacement"
        : "finish edit";
      const target = /\b(counter|countertop)\b/i.test(clause) ? "counter surface"
        : /\b(hardware|handle|pull|knob)\b/i.test(clause) ? "hardware"
        : /\b(cabinet|cabinetry|millwork|built-in|wood|panel|trim)\b/i.test(clause) ? "cabinetry/built-in/millwork"
        : /\b(wall)\b/i.test(clause) ? "wall"
        : "fixed finish";
      if (operation === "replacement") {
        add(conflicts, "V2_UNAUTHORIZED_FINISH_CHANGE",
          `The instruction requests ${target} replacement rather than a surface finish edit.`,
          { affectedInstruction: instruction });
        const conflict = conflicts[conflicts.length - 1]!;
        conflict.canonicalTarget = target;
        conflict.operation = operation;
        conflict.issueType = target === "hardware" ? "operation" : "geometry";
        conflict.allowedOperations = ["finish edit"];
        conflict.disallowedOperations = ["replacement", "geometry/construction"];
      } else {
        const applicable = finishRules.filter(([pattern]) => pattern.test(clause));
        if (applicable.length === 0 || applicable.some(([, allowed]) => !allowed)) {
        add(conflicts, "V2_UNAUTHORIZED_FINISH_CHANGE",
          "The requested fixed-finish edit is not authorized by the current redesign permissions.",
          { affectedInstruction: instruction });
          const conflict = conflicts[conflicts.length - 1]!;
          conflict.canonicalTarget = target;
          conflict.operation = "finish edit";
          conflict.issueType = "finish authorization";
          conflict.allowedOperations = ["authorized finish edit"];
          conflict.disallowedOperations = ["geometry/construction", "hardware replacement", "counter replacement"];
        }
      }
    }
    if (/\b(replace|swap|introduce|add)\b.{0,25}\b(counter|countertop)\b/i.test(instruction) &&
      !/\b(do not|don't|no|avoid)\b.{0,45}\b(replace|swap|introduce|add)\b/i.test(instruction) &&
      !affirmativeFinishClauses.some((clause) => /\b(counter|countertop)\b/i.test(clause))) {
      add(conflicts, "V2_UNAUTHORIZED_FINISH_CHANGE",
        "Replacing a counter surface is a material/geometry operation, not a finish edit.",
        { affectedInstruction: instruction });
      const conflict = conflicts[conflicts.length - 1]!;
      conflict.canonicalTarget = "counter surface";
      conflict.operation = "counter replacement";
      conflict.issueType = "geometry";
      conflict.allowedOperations = ["finish edit"];
      conflict.disallowedOperations = ["counter replacement", "geometry/construction"];
    }
    if (/\b(move|relocate|rewire)\b.{0,30}\b(outlet|junction|electrical|plumbing|pipe)\b/i
      .test(instruction)) {
      add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
        "The instruction requires unapproved hidden infrastructure work.",
        { affectedInstruction: instruction });
    }
  }

  for (const kept of input.plan.exactExistingObjectsToKeep) {
    // Coordinated claims (for example, media and display cabinetry) are
    // validated as every named object, not as one broad phrase.
    const evidence = observedInstructionMatch(kept.object, input.roomAnalysis);
    if (evidence.status !== "valid") {
      add(conflicts, "V2_INVALID_EXACT_PRESERVE",
        evidence.status === "uncertain"
          ? `Exact-preserve object "${kept.object}" has uncertain source evidence; it cannot be treated as verified.`
          : `Exact-preserve object "${kept.object}" is not present in the source analysis.`,
        { affectedInstruction: kept.object });
      const conflict = conflicts[conflicts.length - 1]!;
      conflict.canonicalTarget = evidence.canonicalTarget;
      conflict.operation = "exact preserve";
      conflict.authoritativeSourceFact = evidence.fact;
      conflict.issueType = "evidence";
      conflict.evidenceStatus = evidence.status;
      conflict.allowedOperations = ["preserve only verified observed objects"];
      conflict.disallowedOperations = ["invent exact-preserve object"];
    }
  }

  const allowedRefinement = /\b(wall|paint|panel|wood|cap|trim|finish|cabinets?|cabinetry|built-?in|art|prints?|posters?|printer|supply|desk|cable|cord|power|trash|waste|bin|bag|basket|paper|container|clutter|outlet|hardware|handle|pull|knob)\b/i;
  for (const instruction of input.plan.redesignExisting) {
    const cabinetryGeometry = hasAffirmativeCabinetryGeometryOperation(instruction);
    if (cabinetryGeometry &&
      cabinetryTargetIsFixed(instruction, input.roomAnalysis) &&
      !permissions.construction.millwork) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        "The instruction requests built-in cabinetry or millwork geometry/construction that is not authorized.",
        { affectedInstruction: instruction });
      const conflict = conflicts[conflicts.length - 1]!;
      conflict.canonicalTarget = "cabinetry/built-in/millwork";
      conflict.operation = "geometry/construction";
      conflict.authoritativeSourceFact = "Architecture geometry is locked and millwork construction is not authorized.";
      conflict.allowedOperations = ["authorized surface finish edit"];
      conflict.disallowedOperations = ["replace", "swap", "reconstruct", "remove", "geometry/construction"];
      conflict.issueType = "geometry";
    }
    const preservationOnly = /\b(leave|retain|preserve|keep)\b.{0,45}\b(unchanged|as[-\s]?is|intact|untouched|current|existing)\b/i.test(instruction) &&
      !/\b(repaint|paint|refinish|stain|tone|seal|replace|swap|introduce|add)\b/i.test(instruction);
    const prohibitionOnly = /\b(do not|don't|no|avoid)\b.{0,45}\b(repaint|paint|refinish|finish|stain|color)\b/i.test(instruction) &&
      !/\b(?:but|however|while)\b.{0,45}\b(repaint|paint|refinish|stain|tone|seal|replace|swap|introduce|add)\b/i.test(instruction);
    const noFinishChange = /\bno\s+finish\s+change\b/i.test(instruction);
    const geometryPreservationOnly =
      /\b(preserve|retain|keep|leave|do not|don't|avoid|without)\b/i.test(instruction) &&
      CABINETRY_GEOMETRY_TARGET.test(instruction) &&
      !hasAffirmativeCabinetryGeometryOperation(instruction);
    if (preservationOnly || prohibitionOnly || noFinishChange || geometryPreservationOnly) continue;
    const targetText = existingOperationTargetText(instruction);
    if (!targetText &&
      /\b(remov(?:e|ing)|replac(?:e|ing)|relocat(?:e|ing)|mov(?:e|ing)|refram(?:e|ing)|edit(?:ing)?|repaint(?:ing)?|refinish(?:ing)?|aim(?:ing)?|retarget(?:ing)?|restyl(?:e|ing))\b/i
        .test(instruction)) continue;
    const referencedObjects = targetText ? referencedCanonicalTypes(targetText) : [];
    const evidence = targetText
      ? observedInstructionMatch(targetText, input.roomAnalysis)
      : observedInstructionMatch(instruction, input.roomAnalysis);
    const hasStructuredRegistry = Boolean(input.roomAnalysis.observedObjects);
    if (evidence.status !== "valid" &&
      ((hasStructuredRegistry && referencedObjects.length > 0) ||
        !allowedRefinement.test(instruction))) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        evidence.status === "uncertain"
          ? "The redesign instruction refers only to uncertain source-object evidence."
          : "The redesign instruction does not refer to an observed object, observed finish, or allowed utility refinement.",
        { affectedInstruction: instruction });
      const conflict = conflicts[conflicts.length - 1]!;
      conflict.canonicalTarget = evidence.canonicalTarget ?? "unknown object";
      conflict.operation = "redesign existing";
      conflict.authoritativeSourceFact = evidence.fact;
      conflict.issueType = "evidence";
      conflict.evidenceStatus = evidence.status;
      conflict.allowedOperations = ["redesign verified observed object"];
      conflict.disallowedOperations = ["redesign absent or uncertain object"];
    }
  }

  for (const move of input.plan.designMoves) {
    const instruction = move.instruction;
    const targetText = existingOperationTargetText(instruction);
    if (!targetText) continue;
    const referencedObjects = referencedCanonicalTypes(targetText);
    if (referencedObjects.length === 0) continue;
    const evidence = observedInstructionMatch(targetText, input.roomAnalysis);
    if (evidence.status === "valid") continue;
    add(conflicts, "V2_INVENTED_ARCHITECTURE",
      evidence.status === "uncertain"
        ? "The design move refers only to uncertain source-object evidence."
        : "The design move operates on an object absent from the source evidence.",
      { affectedInstruction: instruction });
    const conflict = conflicts[conflicts.length - 1]!;
    conflict.canonicalTarget = evidence.canonicalTarget ?? referencedObjects.join(", ");
    conflict.operation = "design move on existing object";
    conflict.authoritativeSourceFact = evidence.fact;
    conflict.issueType = "evidence";
    conflict.evidenceStatus = evidence.status;
    conflict.allowedOperations = ["operate on verified observed objects"];
    conflict.disallowedOperations = ["operate on absent or uncertain objects"];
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
          `The plan does not retain required ${label}.`);
      }
    }
    const circulation = input.plan.functionalRequirements.join(" ");
    if (input.roomAnalysis.circulationPaths.length > 0 &&
      !/circulation|path|walkway|clear|open/i.test(circulation)) {
      add(conflicts, "V2_REQUIRED_FUNCTION_LOST",
        "The plan does not retain the observed circulation requirement.");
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