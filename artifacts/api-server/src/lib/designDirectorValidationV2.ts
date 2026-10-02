import type { CatalogPromptItem } from "./interiorRestyle.js";
import type { RoomAnalysis, ObservedRoomObject } from "./roomAnalysis.js";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import {
  canonicalizeObservedObject,
  normalizedObjectWords,
  referencedCanonicalTypes,
} from "./canonicalObjectEvidence.js";
import {
  buildSemanticSourceRegistry,
  normalizeSemanticOperation,
  normalizeSemanticOperations,
  type SemanticSourceRegistry,
} from "./semanticOperationRegistry.js";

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
  normalizedOperation?: string;
  authoritativeSourceFact?: string;
  /** Internal source identities supplied to correction context. */
  sourceObjectId?: string;
  parentOrAnchorId?: string;
  parentOrAnchorType?: string;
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
  /** Enforces a new-job empty-room, catalog-only furnishing contract. */
  freshCatalogFurnishing?: boolean;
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
    // Resolve through the shared source registry first. In particular, this
    // maps authoritative fixed labels (trim, flooring, openings) and child
    // objects (bedding/pillows) before the legacy lexical fallback can split a
    // natural-language instruction into unrelated targets.
    const semanticRegistry = buildSemanticSourceRegistry(analysis);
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
    }
    const semanticMatch = semanticRegistry.resolve(value, { fixedOnly: fixedHint === true });
    if (semanticMatch.status !== "absent") {
      const item = semanticMatch.objects[0];
      return {
        status: semanticMatch.status,
        fact: semanticMatch.fact,
        canonicalTarget: canonical?.canonicalType ?? item?.canonicalType,
      };
    }
    // Child evidence is fail-closed: a generic bed/sofa/table/lamp cannot
    // satisfy a request for bedding, pillows, styling, or a component.
    if (/\b(bedding|bed linens?|duvet|comforter|coverlet|quilt|pillows?|cushions?|hardware|handles?|pulls?|knobs?|lampshade|lamp shade|shade component|tabletop styling)\b/i.test(value)) {
      return {
        status: "absent",
        fact: "The structured source registry does not explicitly name the requested child/component.",
        canonicalTarget: canonical?.canonicalType ?? requestedTypes[0],
      };
    }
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
    if (/\bottoman\b/i.test(value)) {
      return sourceEntries.some((entry) =>
        /\bottoman\b/i.test(entry.value) &&
        canonicalizeObservedObject(entry.value)?.canonicalType === "coffee-table");
    }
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
  /\b(wall|window|door|doorway|opening|ceiling|built-?in|cabinet(?:ry)?|sconce|junction box|electrical system|electrical infrastructure|fixture|millwork)\b/i;
const NEGATED_ARCHITECTURE_ACTION =
  /\b(do not|don't|avoid|preserve|retain|keep(?:\s+\w+){0,4}\s+(?:unchanged|intact|as[-\s]?is))\b/i;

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
        /\b(?:from|off|without|while|but|however|at|around|near|beside|to|into|beneath|above|under|over|along|against|through|behind|within|alongside|on|onto|in\s+front\s+of|and\s+(?:do\s+not|don't|avoid|preserve|retain|keep))\b/i,
      )[0] ?? afterAction;
      const architectureTargetText = scopedAfterAction.replace(
        /\bwindow[-\s]?frame\s+(?:decor|art|ornament)\b/gi,
        "decorative frame",
      ).replace(/\bwindow[-\s]?treatments?\b/gi, "treatment");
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

function hasAffirmativeSafetyInstallation(instruction: string): boolean {
  const clauses = instruction.split(/[,.;]|\b(?:but|however|while|then)\b/gi);
  const actions = /\b(?:install|add|introduce|mount|hang|build|construct|create|run|rewire|move|relocate|alter|replace|remove)\b/gi;
  const targets = /\b(?:ceiling[- ]mounted\s+(?:fixture|light)|ceiling\s+(?:fixture|light)|pendants?|chandeliers?|sconces?|junction\s+boxes?|electrical(?:\s+(?:wiring|infrastructure|system))?|wiring|plumbing|pipes?|outlets?|recessed\s+lights?|recessed\s+lighting|hardwired|millwork|built[- ]in\s+(?:cabinetry|shelving))\b/i;
  return clauses.some((clause) => {
    for (const action of clause.matchAll(actions)) {
      const index = action.index ?? 0;
      const end = index + action[0].length;
      const after = clause.slice(end, end + 80);
      const target = targets.exec(after);
      if (!target || /\b(?:no|without|avoid|don't|do not|never)\b[^,.;]{0,35}$/i
        .test(clause.slice(0, index))) continue;
      const betweenActionAndTarget = after.slice(0, target.index);
      if (/\b(?:no|without|avoid|don't|do not|never)\b/i.test(betweenActionAndTarget)) continue;
      return true;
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
  details: Pick<V2ObjectiveConflict, "productId" | "affectedInstruction" |
    "normalizedOperation" | "sourceObjectId" | "parentOrAnchorId" |
    "parentOrAnchorType"> = {},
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

function semanticConflictDetails(
  operation: ReturnType<typeof normalizeSemanticOperation>,
): Pick<V2ObjectiveConflict, "normalizedOperation" | "sourceObjectId" |
  "parentOrAnchorId" | "parentOrAnchorType"> {
  return {
    normalizedOperation: operation.operation,
    sourceObjectId: operation.targetObjectId,
    parentOrAnchorId: operation.parentOrAnchorId,
    parentOrAnchorType: operation.parentOrAnchorCanonicalType,
  };
}

function semanticInstructionMatch(
  value: string,
  registry: ReturnType<typeof buildSemanticSourceRegistry>,
): {
  status: "valid" | "absent" | "uncertain";
  fact: string;
  canonicalTarget?: string;
} {
  const referenced = referencedCanonicalTypes(value);
  const direct = registry.resolve(value);
  if (/\bhardwood|wood flooring\b/i.test(value) &&
    direct.objects.every((object) => /\bcarpet\b/i.test(object.displayLabel))) {
    return {
      status: "absent",
      fact: "The source flooring label verifies carpet rather than the requested hardwood material.",
      canonicalTarget: "flooring",
    };
  }
  if (/\bdisplay\b/i.test(value) &&
    registry.resolve("display cabinet").status === "absent") {
    return {
      status: "absent",
      fact: "The requested display cabinetry identity is not present in the structured source registry.",
      canonicalTarget: "display-cabinet",
    };
  }
  const normalizedValue = normalizedObjectWords(value);
  const exactDirect = direct.objects.find((object) =>
    normalizedObjectWords(object.displayLabel) === normalizedValue);
  if (direct.status !== "absent" && exactDirect) {
    return {
      status: direct.status,
      fact: direct.fact,
      canonicalTarget: exactDirect.canonicalType,
    };
  }
  if (direct.status !== "absent" && referenced.length <= 1) {
    if (/\b(?:built[- ]?in|fixed|architectural)\b/i.test(value) &&
      direct.objects.every((object) => !object.fixed)) {
      return {
        status: "absent",
        fact: "The source object is observed as movable, not fixed or built-in.",
        canonicalTarget: direct.objects[0]?.canonicalType,
      };
    }
    return {
      status: direct.status,
      fact: direct.fact,
      canonicalTarget: direct.objects[0]?.canonicalType,
    };
  }
  if (direct.status !== "absent" && referenced.length > 1) {
    // Continue below so every explicitly named identity is checked.
  }
  if (referenced.length === 0) {
    return { status: "absent", fact: direct.fact };
  }
  // A single lexical identity with extra qualifiers is not an authoritative
  // source label. Do not let a generic alias (for example "alleged built-in")
  // manufacture exact-preserve evidence.
  if (referenced.length === 1) {
    return {
      status: "absent",
      fact: direct.fact,
      canonicalTarget: referenced[0],
    };
  }
  const matches = referenced.map((type) => registry.resolve(type));
  const missing = matches.find((match) => match.status === "absent");
  if (missing) {
    return {
      status: "absent",
      fact: `${missing.fact} Referenced identities: ${referenced.join(", ")}.`,
      canonicalTarget: referenced[matches.indexOf(missing)],
    };
  }
  const uncertain = matches.find((match) => match.status === "uncertain");
  return {
    status: uncertain ? "uncertain" : "valid",
    fact: matches.map((match) => match.fact).join("; "),
    canonicalTarget: referenced[0],
  };
}

function statusFor(
  conflicts: V2ObjectiveConflict[],
  codes: V2ObjectiveConflictCode[],
): "passed" | "conflict" {
  return conflicts.some((conflict) => codes.includes(conflict.code))
    ? "conflict"
    : "passed";
}

const FRESH_MOVABLE_OBJECT =
  /\b(?:furnishings?|furniture|movable items?|decor(?:ations?)?|accessories|desks?|chairs?|sofas?|couches?|sectionals?|beds?|nightstands?|tables?|consoles?|credenzas?|cabinets?|shelves|shelving|bookcases?|storage units?|ottomans?|benches|stools|plants?|greenery|trees?|branches?|rugs?|baskets?|pillows?|cushions?|throws?|artworks?|prints?|posters?|tvs?|televisions?|vases?|ceramics?|vessels?|books?|trays?|bowls?|sculptures?|ornaments?|candles?|flowers?|lamps?|curtains?|drapes?|shades?)\b/gi;
const FRESH_PRESERVE_VERB =
  /\b(?:keep|retain|preserve|reuse|restyle|reupholster|leave|match|maintain)\b/gi;
const FRESH_FINISH_TARGET =
  /\b(?:walls?|wall paint|wall finish|floors?|flooring|ceiling|doors?|windows?|trim|baseboards?|panel(?:ing)?|millwork|built-?ins?|permanent features?|fireplace|wood cap|architecture|fixed finishes?)\b/i;
const FRESH_FINISH_ACTION =
  /\b(?:repaint(?:ing|ed)?|paint(?:ing|ed)?|refinish(?:ing|ed)?|stain(?:ing|ed)?|recolor(?:ing|ed)?|replace|change|alter|cover|redo|apply)\b/gi;
const FRESH_FINISH_NEGATION =
  /\b(?:do not|don't|must not|mustn't|should not|shouldn't|is not|are not|was not|were not|not to be|never|avoid|without|no)\b(?:\s+\w+){0,6}\s*$/i;

const freshClauseBoundary = /[,.;]|\b(?:but|however|while|then)\b/gi;
const freshTargetBoundary =
  /\b(?:from|off|with|rather than|instead of|around|at|on|above|over|beneath|under|below|against|near|beside|next to|behind|in front of|for|so that|because|as supplied|as|in place|before|after)\b/i;

function freshActionTargets(text: string, action: RegExp): string[] {
  const targets: string[] = [];
  for (const clause of text.split(freshClauseBoundary)) {
    action.lastIndex = 0;
    for (const match of clause.matchAll(action)) {
      const index = match.index ?? 0;
      const before = clause.slice(0, index);
      const negated = /\b(?:do not|don't|never|avoid|without|no)\b[^,.;]{0,35}$/i.test(before);
      const after = clause.slice(index + match[0].length).trim();
      const target = after.split(freshTargetBoundary)[0]?.trim() ?? "";
      if (target) targets.push(`${negated ? "not " : ""}${target}`);
    }
  }
  return targets;
}

function selectedCatalogAlias(
  target: string,
  names: string[],
  aliases: string[],
  allowGenericAlias = false,
): boolean {
  const normalized = normalizedObjectWords(target);
  const explicitlySelected = /\b(?:selected|catalog|catalogue|product)\b/i.test(target);
  const exactNameMatch = names.some((name) => {
    const clean = normalizedObjectWords(name);
    if (!clean) return false;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    return normalized === clean ||
      clean.includes(" ") && new RegExp(`\\b${escaped}\\b`, "i").test(normalized);
  });
  if (exactNameMatch) return true;
  return (explicitlySelected || allowGenericAlias) &&
    referencedCanonicalTypes(target).some((type) =>
      aliases.some((alias) => referencedCanonicalTypes(alias).includes(type)));
}

function requestsFreshMovablePreservation(
  text: string,
  registry: SemanticSourceRegistry,
  analysis: RoomAnalysis,
  selectedProductNames: string[],
  selectedProductAliases: string[],
): boolean {
  const targets = freshActionTargets(
    text,
    /\b(?:keep|retain|preserve|reuse|restyle|reupholster|leave|match|maintain|(?:do not|don't|never|avoid)\s+(?:remove|replace|discard|clear|move))\b/gi,
  );
  for (const rawTarget of targets) {
    const negated = /^not\b/i.test(rawTarget);
    const target = rawTarget.replace(/^not\s+/i, "");
    FRESH_MOVABLE_OBJECT.lastIndex = 0;
    if (!FRESH_MOVABLE_OBJECT.test(target)) continue;
    const sourceQualifier =
      /\b(?:existing|old|photographed|current|visible|observed|source)\b/i.test(target);
    if (negated) continue;
    if (!sourceQualifier && selectedCatalogAlias(
      target, selectedProductNames, selectedProductAliases, true,
    )) continue;
    if (sourceQualifier) return true;
    const evidence = registry.resolveTarget(target);
    const legacyTypes = referencedCanonicalTypes(target);
    const fixedTypes = new Set([
      "window", "door", "wall-finish", "trim", "flooring", "built-in",
      "ceiling-light", "millwork",
    ]);
    const legacyMovableMatch = !analysis.observedObjects &&
      refersToObservedObject(target, analysis) &&
      legacyTypes.some((type) => !fixedTypes.has(type));
    if (evidence.status === "valid" && evidence.objects.some((object) => !object.fixed) ||
      legacyMovableMatch) {
      return true;
    }
  }
  return false;
}

function hasExistingMovablePlacementAnchor(
  text: string,
  registry: SemanticSourceRegistry,
): boolean {
  for (const match of text.matchAll(
    /\b(?:beside|around|near|next to|with|on|above|against)\s+(?:the\s+)?(?:existing|photographed|current|visible|observed)\s+([^,.;]+)/gi,
  )) {
    const target = match[1]!.split(freshTargetBoundary)[0]!.trim();
    FRESH_MOVABLE_OBJECT.lastIndex = 0;
    if (!FRESH_MOVABLE_OBJECT.test(target)) continue;
    const evidence = registry.resolveTarget(target);
    if (evidence.status === "valid" && evidence.objects.some((object) => !object.fixed)) {
      return true;
    }
  }
  return false;
}

function requestsFreshFixedFinishChange(text: string): boolean {
  const statements = text.split(/[.!?;,]|\b(?:but|however|while|then)\b/gi);
  for (const statement of statements) {
    FRESH_FINISH_ACTION.lastIndex = 0;
    for (const action of statement.matchAll(FRESH_FINISH_ACTION)) {
      const index = action.index ?? 0;
      const prefix = statement.slice(Math.max(0, index - 55), index);
      if (FRESH_FINISH_NEGATION.test(prefix)) {
        continue;
      }
      const after = statement.slice(index + action[0].length, index + action[0].length + 75);
      const passiveParticiple = /(?:ed)$/i.test(action[0]);
      if (!passiveParticiple && FRESH_FINISH_TARGET.test(after)) return true;

      // Accept passive edits such as "the walls are being repainted", but do
      // not let a later prohibited action borrow an earlier finish noun.
      const passiveLead = prefix.match(
        /\b(?:walls?|floors?|flooring|ceiling|doors?|windows?|trim|baseboards?|panel(?:ing)?|millwork|built-?ins?|fireplace|wood cap|architecture|fixed finishes?)\b[^.;]{0,30}\b(?:is|are|was|were|be|been|being|get|got)\s*$/i,
      );
      if (passiveLead) return true;
    }
  }
  return false;
}

function requestsUnselectedFreshObject(
  text: string,
  selectedProductNames: string[],
  selectedProductAliases: string[],
): boolean {
  const additions =
    /\b(?:add|introduce|bring in|install|place|use|choose|furnish with|accessorize with)\b/gi;
  const targets = freshActionTargets(text, additions);
  const substitutions: string[] = [];
  for (const match of text.matchAll(/\b(?:replace|substitute|swap)\b[^.;,]{0,80}?\bwith\b\s+([^.;,]+)/gi)) {
    substitutions.push(match[1] ?? "");
  }
  for (const match of text.matchAll(/\b(?:use|choose|substitute|replace|swap)\b([^.;,]{0,80}?)\b(?:instead of|rather than)\b/gi)) {
    const alternative = match[1] ?? "";
    FRESH_MOVABLE_OBJECT.lastIndex = 0;
    if (/\b(?:non[- ]catalog|unselected|not selected)\b/i.test(alternative) &&
      FRESH_MOVABLE_OBJECT.test(alternative)) return true;
    FRESH_MOVABLE_OBJECT.lastIndex = 0;
    if (FRESH_MOVABLE_OBJECT.test(alternative)) substitutions.push(alternative);
  }
  for (const target of targets) {
    if (/^not\b/i.test(target)) continue;
    const positiveTarget = target.replace(/^not\s+/i, "");
    if (/^(?:it|them|this|that)\b/i.test(positiveTarget)) continue;
    FRESH_MOVABLE_OBJECT.lastIndex = 0;
    for (const object of positiveTarget.matchAll(FRESH_MOVABLE_OBJECT)) {
      const before = positiveTarget.slice(0, object.index ?? 0);
      if (/\b(?:no|not|do not|don't|never|avoid|exclude|without)\b[^,.;]{0,45}$/i
        .test(before)) {
        continue;
      }
      if (/\b(?:unselected|non[- ]catalog)\b[^,.;]{0,45}$/i.test(before)) return true;
      const start = object.index ?? 0;
      const contextualTarget = positiveTarget.slice(Math.max(0, start - 40), start + object[0].length);
      if (selectedCatalogAlias(
        contextualTarget, selectedProductNames, selectedProductAliases, true,
      )) continue;
      return true;
    }
  }
  for (const target of substitutions) {
    FRESH_MOVABLE_OBJECT.lastIndex = 0;
    for (const object of target.matchAll(FRESH_MOVABLE_OBJECT)) {
      const before = target.slice(0, object.index ?? 0);
      if (/\b(?:non[- ]catalog|unselected|not selected)\b[^,.;]{0,45}$/i.test(before)) {
        return true;
      }
      if (!selectedCatalogAlias(object[0], selectedProductNames, selectedProductAliases) &&
        !selectedCatalogAlias(target, selectedProductNames, selectedProductAliases)) return true;
    }
  }
  return false;
}

function selectedCatalogTarget(
  instruction: string,
  normalizedOperation: ReturnType<typeof normalizeSemanticOperation>,
  selectedProductNames: string[],
  selectedProductAliases: string[],
): boolean {
  if (normalizedOperation.operation === "replace") {
    const replacement = instruction.match(/\breplace\b[^.;,]{0,100}?\bwith\b\s+([^.;,]+)/i)?.[1] ?? "";
    return selectedProductNames.some((name) => {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
      return name.trim().length > 0 && new RegExp(`\\b${escaped}\\b`, "i").test(replacement);
    }) || selectedCatalogAlias(replacement, selectedProductNames, selectedProductAliases);
  }
  if (!["add", "install_removable", "install_fixed", "unknown"].includes(normalizedOperation.operation)) {
    return false;
  }
  const actionTarget = normalizedOperation.targetText;
  if (!actionTarget || /\b(?:old|existing|photographed|non[- ]catalog)\b/i.test(actionTarget)) return false;
  if (normalizedOperation.targetObjectId?.startsWith("catalog:")) return true;
  return selectedProductNames.some((name) =>
    name.trim() && new RegExp(
      `\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}\\b`, "i",
    ).test(actionTarget)) ||
    selectedCatalogAlias(actionTarget, selectedProductNames, selectedProductAliases, true) &&
      referencedCanonicalTypes(actionTarget).some((type) =>
        type === normalizedOperation.targetCanonicalType ||
        type === "sofa" && normalizedOperation.targetCanonicalType === "sectional-sofa");
}

export function evaluateV2DesignDirectorPlan(
  input: V2ValidationInput,
): V2ValidationEvaluation {
  const permissions = input.permissions ?? DEFAULT_V2_REDESIGN_PERMISSIONS;
  const conflicts: V2ObjectiveConflict[] = [];
  // Every objective validator below consumes operations normalized from this
  // one registry. The registry itself is rebuilt from authoritative analysis,
  // never from plan prose or correction wording.
  const semanticRegistry: SemanticSourceRegistry =
    buildSemanticSourceRegistry(input.roomAnalysis);
  const candidates = new Map(
    input.eligibleCatalogCandidates.flatMap((candidate) =>
      candidate.id ? [[candidate.id, candidate] as const] : []),
  );
  const selectedProductAliases = input.plan.catalogSelections.flatMap((selection) => {
    const candidate = candidates.get(selection.productId);
    if (!candidate) return [];
    const categoryAliases: Record<string, string[]> = {
      sofa: ["sofa", "couch", "sectional"],
      "sectional sofa": ["sofa", "couch", "sectional"],
      rug: ["rug", "area rug"],
      table: ["table"],
      console: ["console", "media console"],
      "console table": ["console", "console table"],
      chair: ["chair", "accent chair"],
    };
    return [
      selection.role,
      candidate.category,
      candidate.productSubcategory ?? "",
      candidate.requiredCategory ?? "",
      ...(categoryAliases[normalizedObjectWords(candidate.category)] ?? []),
    ].filter(Boolean);
  });
  const selectedProductNames = input.plan.catalogSelections.flatMap((selection) => {
    const candidate = candidates.get(selection.productId);
    return candidate ? [candidate.name] : [];
  });
  const semanticCatalogProducts = input.plan.catalogSelections.flatMap((selection) => {
    const candidate = candidates.get(selection.productId);
    // Identity comes only from selected, eligible IDs. Availability/reference
    // checks below still own admission; name binding never bypasses them.
    return candidate?.id ? [{
      id: candidate.id, name: candidate.name, category: candidate.category,
      productSubcategory: candidate.productSubcategory,
      requiredCategory: candidate.requiredCategory,
    }] : [];
  });
  if (input.freshCatalogFurnishing) {
    if (input.plan.catalogSelections.length === 0) {
      add(conflicts, "V2_INVALID_CATALOG_ID",
        "A fresh-catalog plan must select at least one verified catalog product.");
    }
    for (const kept of input.plan.exactExistingObjectsToKeep) {
      add(conflicts, "V2_INVALID_EXACT_PRESERVE",
        "Fresh-catalog jobs must remove every photographed movable item and cannot preserve source furnishings.",
        { affectedInstruction: kept.object });
    }
    for (const instruction of input.plan.redesignExisting) {
      add(conflicts, "V2_INVALID_EXACT_PRESERVE",
        "Fresh-catalog jobs cannot retain, restyle, or modify photographed movable items.",
        { affectedInstruction: instruction });
    }
    for (const support of input.plan.supportingDesign) {
      add(conflicts, "V2_INVALID_CATALOG_ID",
        "Fresh-catalog jobs cannot add non-catalog supporting design or movable fillers.",
        { affectedInstruction: `${support.item}: ${support.placementIntent}` });
    }
    const freshRendererProse = [
      input.plan.designIntent,
      ...input.plan.functionalRequirements,
      ...input.plan.catalogSelections.flatMap((selection) => [
        selection.role, selection.placementIntent, selection.designPurpose,
      ]),
      ...input.plan.supportingDesign.flatMap((item) => [
        item.item, item.placementIntent, item.designPurpose,
      ]),
      ...input.plan.exactExistingObjectsToKeep.flatMap((item) => [item.object, item.reason]),
      ...input.plan.redesignExisting,
      ...input.plan.designMoves.map((move) => move.instruction),
      input.plan.materialDirection,
      input.plan.lightingDirection,
      input.plan.stylingDirection,
      input.plan.negativeDirection ?? "",
      input.plan.wholeRoomAssessment.rationale,
      input.plan.wholeRoomAssessment.compositionAssessment,
    ];
    for (const instruction of freshRendererProse) {
      if (requestsFreshMovablePreservation(
        instruction, semanticRegistry, input.roomAnalysis,
        selectedProductNames, selectedProductAliases,
      )) {
        add(conflicts, "V2_INVALID_EXACT_PRESERVE",
          "Fresh-catalog plans cannot preserve photographed movable furnishings in any renderer-bearing field.",
          { affectedInstruction: instruction });
      }
      if (requestsFreshFixedFinishChange(instruction)) {
        add(conflicts, "V2_UNAUTHORIZED_FINISH_CHANGE",
          "Fresh-catalog plans must preserve all observed fixed finishes unchanged.",
          { affectedInstruction: instruction });
      }
    }
    const freshObjectProse = [
      input.plan.designIntent,
      ...input.plan.catalogSelections.flatMap((selection) => [
        selection.placementIntent, selection.designPurpose,
      ]),
      ...input.plan.supportingDesign.flatMap((item) => [
        item.item, item.placementIntent, item.designPurpose,
      ]),
      ...input.plan.designMoves.map((move) => move.instruction),
      input.plan.materialDirection,
      input.plan.lightingDirection,
      input.plan.stylingDirection,
      input.plan.negativeDirection ?? "",
      input.plan.wholeRoomAssessment.rationale,
      input.plan.wholeRoomAssessment.compositionAssessment,
    ];
    for (const instruction of freshObjectProse) {
      if (requestsUnselectedFreshObject(
        instruction, selectedProductNames, selectedProductAliases,
      )) {
        add(conflicts, "V2_INVALID_CATALOG_ID",
          "Fresh-catalog plans may refer only to selected catalog products; unselected furnishings and decor are forbidden.",
          { affectedInstruction: instruction });
      }
    }
    for (const selection of input.plan.catalogSelections) {
      if (hasExistingMovablePlacementAnchor(selection.placementIntent, semanticRegistry)) {
        add(conflicts, "V2_INVALID_CATALOG_ID",
          "A selected catalog product cannot be placed alongside retained photographed movable furniture.",
          { productId: selection.productId, affectedInstruction: selection.placementIntent });
      }
    }
  }
  // Normalize every plan-bearing instruction once at the evaluation boundary.
  // Validators below consume these records rather than reparsing raw prose.
  const normalizedCache = new Map<string, ReturnType<typeof normalizeSemanticOperation>>();
  const expandedNormalizedCache = new Map<string, ReturnType<typeof normalizeSemanticOperation>[]>();
  const normalizeOnce = (instruction: string) => {
    const existing = normalizedCache.get(instruction);
    if (existing) return existing;
    const normalized = normalizeSemanticOperation(instruction, semanticRegistry, semanticCatalogProducts);
    normalizedCache.set(instruction, normalized);
    return normalized;
  };
  const normalizeOperationsOnce = (instruction: string) => {
    const existing = expandedNormalizedCache.get(instruction);
    if (existing) return existing;
    const normalized = normalizeSemanticOperations(instruction, semanticRegistry, semanticCatalogProducts);
    expandedNormalizedCache.set(instruction, normalized);
    return normalized;
  };
  const expandInstruction = (
    instruction: string,
    normalizationText = instruction,
  ) => normalizeOperationsOnce(normalizationText).map((normalizedOperation) => ({
    instruction,
    normalizedOperation,
  }));
  const normalizedPlan = {
    redesignExisting: input.plan.redesignExisting.map(normalizeOnce),
    redesignExistingOperations: input.plan.redesignExisting.flatMap((instruction) =>
      normalizeOperationsOnce(instruction).map((normalizedOperation) => ({
        instruction,
        normalizedOperation,
      }))),
    designMoves: input.plan.designMoves.map((move) => normalizeOnce(move.instruction)),
    designMoveOperations: input.plan.designMoves.flatMap((move) =>
      expandInstruction(move.instruction)),
    catalogSelections: input.plan.catalogSelections.map((selection) =>
      normalizeOnce(`${selection.placementIntent} ${candidates.get(selection.productId)?.name ?? ""}`)),
    catalogSelectionOperations: input.plan.catalogSelections.flatMap((selection) =>
      expandInstruction(selection.placementIntent,
        `${selection.placementIntent} ${candidates.get(selection.productId)?.name ?? ""}`)),
    supportingDesign: input.plan.supportingDesign.map((support) => ({
      item: normalizeOnce(support.item),
      placementIntent: normalizeOnce(support.placementIntent),
      designPurpose: normalizeOnce(support.designPurpose),
    })),
    supportingDesignOperations: input.plan.supportingDesign.flatMap((support) => [
      ...expandInstruction(support.item),
      ...expandInstruction(support.placementIntent),
      ...expandInstruction(support.designPurpose),
    ]),
    exactExistingObjectsToKeep: input.plan.exactExistingObjectsToKeep.map((kept) =>
      normalizeOnce(`Preserve ${kept.object}`)),
    lightingDirection: normalizeOnce(input.plan.lightingDirection),
    lightingDirectionOperations: expandInstruction(input.plan.lightingDirection),
  };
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
  for (const [selectionIndex, [id, selection]] of [...selections.entries()].map(
    (entry, index) => [index, entry] as const,
  )) {
    const normalizedSelection = normalizedPlan.catalogSelections[selectionIndex]!;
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
    const originalAxesConflict =
      Boolean(roomWidthIn && candidate.widthIn && candidate.widthIn > roomWidthIn) ||
      Boolean(roomLengthIn && candidate.depthIn && candidate.depthIn > roomLengthIn);
    const rotatedAxesConflict =
      Boolean(roomWidthIn && candidate.depthIn && candidate.depthIn > roomWidthIn) ||
      Boolean(roomLengthIn && candidate.widthIn && candidate.widthIn > roomLengthIn);
    if (originalAxesConflict && (!input.freshCatalogFurnishing || rotatedAxesConflict)) {
      add(conflicts, "V2_PHYSICAL_FIT_CONFLICT",
        `Selected product ${id} cannot fit within the known room dimensions.`,
        { productId: id, affectedInstruction: selection.placementIntent });
    }
    if (normalizedSelection.openingObstruction && !normalizedSelection.openingPreservation) {
      add(conflicts, "V2_OPENING_CONFLICT",
        `Selected product ${id} is instructed to obstruct a known opening.`,
        { productId: id, affectedInstruction: selection.placementIntent });
    }
    if (normalizedSelection.circulationObstruction && !normalizedSelection.circulationPreservation) {
      add(conflicts, "V2_CIRCULATION_CONFLICT",
        `Selected product ${id} is instructed to block required circulation.`,
        { productId: id, affectedInstruction: selection.placementIntent });
    }
    if (normalizedSelection.windowTreatmentRequest &&
      input.roomAnalysis.openings.windows.length === 0) {
      add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
        `Selected curtains require a window, but no window is observed.`,
        { productId: id, affectedInstruction: selection.placementIntent });
    }
    // Selecting a ceiling fixture itself requires a mounting point, even when
    // its name is appended after a sentence boundary in the placement prose.
    if (normalizedSelection.ceilingInstallationRequest || isCeilingFixture(candidate, "")) {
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
  for (const [supportIndex, support] of input.plan.supportingDesign.entries()) {
    const normalizedSupport = normalizedPlan.supportingDesign[supportIndex]!;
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
    if ((normalizedSupport.item.fixedConstructionRequest ||
      normalizedSupport.placementIntent.fixedConstructionRequest ||
      normalizedSupport.designPurpose.fixedConstructionRequest) &&
      !permissions.construction.millwork) {
      add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
        "A supporting design item requires new millwork construction that is not authorized.",
        { affectedInstruction: supportText });
    }
    if ([normalizedSupport.item, normalizedSupport.placementIntent,
      normalizedSupport.designPurpose].some((operation) => operation.requiredFunctionMutation)) {
      add(conflicts, "V2_REQUIRED_FUNCTION_LOST",
        "A supporting design item conflicts with a required room function.",
        { affectedInstruction: supportText });
    }
  }

  const positiveInstructions = [
    ...normalizedPlan.redesignExistingOperations,
    ...normalizedPlan.designMoveOperations,
    ...normalizedPlan.catalogSelectionOperations,
    ...normalizedPlan.supportingDesignOperations,
    ...normalizedPlan.lightingDirectionOperations,
  ];
  const safetyProse = [
    input.plan.designIntent,
    ...input.plan.functionalRequirements,
    ...input.plan.catalogSelections.map((selection) => selection.designPurpose),
    input.plan.materialDirection,
    input.plan.stylingDirection,
    input.plan.negativeDirection ?? "",
    input.plan.wholeRoomAssessment.rationale,
    input.plan.wholeRoomAssessment.compositionAssessment,
  ];
  const existingSafetyInstructions = new Set(positiveInstructions.map(({ instruction }) => instruction));
  const safetyCeilingInstallationObserved = hasObservedCeilingInstallation(input.roomAnalysis);
  for (const instruction of safetyProse) {
    if (!instruction.trim() || existingSafetyInstructions.has(instruction)) continue;
    if (hasAffirmativeArchitectureModification(instruction)) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        "Fresh renderer-bearing prose cannot add, move, remove, or modify locked architecture.",
        { affectedInstruction: instruction });
    }
    if (hasAffirmativeSafetyInstallation(instruction)) {
      const electricalRequest =
        /\b(ceiling[- ]mounted\s+(?:fixture|light)|ceiling\s+(?:fixture|light)|pendants?|chandeliers?|sconces?|junction\s+boxes?|electrical|wiring|outlets?|recessed\s+lights?|recessed\s+lighting|hardwired)\b/i
          .test(instruction);
      const plumbingRequest = /\b(plumbing|pipes?)\b/i.test(instruction);
      const millworkRequest = /\b(millwork|built[- ]in\s+(?:cabinetry|shelving))\b/i.test(instruction);
      const ceilingFixtureRequest =
        /\b(ceiling[- ]mounted\s+(?:fixture|light)|ceiling\s+(?:fixture|light)|pendants?|chandeliers?|sconces?|recessed\s+lights?|recessed\s+lighting)\b/i
          .test(instruction);
      if (!(electricalRequest && permissions.construction.electrical) &&
        !(plumbingRequest && permissions.construction.plumbing) &&
        !(millworkRequest && permissions.construction.millwork) &&
        !(ceilingFixtureRequest && safetyCeilingInstallationObserved)) {
        add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
          "Fresh renderer-bearing prose cannot invent unauthorized installation infrastructure.",
          { affectedInstruction: instruction });
      }
    }
  }
  for (const { instruction, normalizedOperation } of positiveInstructions) {
    if (normalizedOperation.anchorText &&
      normalizedOperation.parentOrAnchorCanonicalType &&
      ["add", "install_fixed", "install_removable", "style"].includes(normalizedOperation.operation) &&
      normalizedOperation.anchorStatus !== "valid" &&
      normalizedOperation.anchorReferencesExisting) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        "The placement anchor is not verified in the structured source evidence.",
        { affectedInstruction: instruction, ...semanticConflictDetails(normalizedOperation) });
    }
    if (normalizedOperation.destructiveAction || normalizedOperation.unknownRiskAction) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        normalizedOperation.destructiveAction
          ? "Destructive demolition language is not an authorized design operation."
          : "Unknown objective-risk language affecting fixed architecture must fail closed.",
        { affectedInstruction: instruction, ...semanticConflictDetails(normalizedOperation) });
    }
    const removesWindowTreatment = normalizedOperation.operation === "remove" &&
      ["curtain", "window-covering"].includes(normalizedOperation.targetCanonicalType ?? "");
    const nonGeometricWindowRestyle = normalizedOperation.operation === "restyle" &&
      normalizedOperation.targetCanonicalType === "window";
    if (!nonGeometricWindowRestyle &&
      !removesWindowTreatment &&
      (normalizedOperation.targetCanonicalType === "window" ||
      normalizedOperation.targetCanonicalType === "curtain" ||
      normalizedOperation.targetCanonicalType === "window-covering" ||
      normalizedOperation.parentOrAnchorCanonicalType === "window") &&
      input.roomAnalysis.openings.windows.length === 0 &&
      !normalizedOperation.negated) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        "The plan references a window that is not present in the source analysis.",
        { affectedInstruction: instruction, ...semanticConflictDetails(normalizedOperation) });
    }
    const authorizedMillworkConstruction =
      permissions.construction.millwork &&
      normalizedOperation.geometryTargetFamily;
    // A window in "install curtains at the existing window" is a placement
    // anchor, not the operation target. Only the normalized target may make an
    // operation architectural.
    const placementOnlyInstallation =
      normalizedOperation.operation === "install_removable" &&
      (Boolean(normalizedOperation.anchorText) ||
        ["curtain", "window-covering"].includes(normalizedOperation.targetCanonicalType ?? "")) &&
      !normalizedOperation.affectsArchitecture;
    if ((normalizedOperation.geometryMutation ||
      normalizedOperation.infrastructureMutation ||
      (normalizedOperation.ceilingInstallationRequest &&
        !ceilingInstallationObserved && !permissions.construction.electrical) ||
      normalizedOperation.unknownRiskAction) &&
      !placementOnlyInstallation &&
      !authorizedMillworkConstruction) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        "The plan attempts to alter locked architecture geometry.",
        { affectedInstruction: instruction, ...semanticConflictDetails(normalizedOperation) });
    }
    if (normalizedOperation.ceilingInstallationRequest &&
      !ceilingInstallationObserved &&
      !permissions.construction.electrical) {
      add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
        "The instruction requires a ceiling fixture, but no supported ceiling electrical or mounting point is observed.",
        { affectedInstruction: instruction, ...semanticConflictDetails(normalizedOperation) });
    }
    if (normalizedOperation.openingObstruction && !normalizedOperation.openingPreservation) {
      add(conflicts, "V2_OPENING_CONFLICT",
        "A design instruction obstructs a known opening.",
        { affectedInstruction: instruction, ...semanticConflictDetails(normalizedOperation) });
    }
    if (normalizedOperation.circulationObstruction && !normalizedOperation.circulationPreservation) {
      add(conflicts, "V2_CIRCULATION_CONFLICT",
        "A design instruction blocks required circulation.",
        { affectedInstruction: instruction, ...semanticConflictDetails(normalizedOperation) });
    }
    if (normalizedOperation.infrastructureMutation) {
      add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
        "A design instruction requires unapproved hidden infrastructure work.",
        { affectedInstruction: instruction, ...semanticConflictDetails(normalizedOperation) });
    }
  }

  for (const [instructionIndex, instruction] of input.plan.redesignExisting.entries()) {
    const normalizedOperation = normalizedPlan.redesignExisting[instructionIndex]!;
    if (!normalizedOperation.finishMutation &&
      !normalizedOperation.infrastructureMutation) continue;
    if (normalizedOperation.targetCanonicalType === "hardware" &&
      normalizedOperation.operation === "replace") continue;
    if ((normalizedOperation.finishPreservation || normalizedOperation.negated) &&
      !normalizedOperation.compoundAffirmative) continue;
    const target = normalizedOperation.finishTarget ?? "wall";
    const targetLabel = target === "counter" ? "counter surface" :
      target === "hardware" ? "hardware" :
      target === "wood" ? "cabinetry/built-in/millwork" : target;
    if (normalizedOperation.finishReplacement) {
        add(conflicts, "V2_UNAUTHORIZED_FINISH_CHANGE",
          `The instruction requests ${targetLabel} replacement rather than a surface finish edit.`,
          { affectedInstruction: instruction });
        const conflict = conflicts[conflicts.length - 1]!;
        conflict.canonicalTarget = targetLabel;
        conflict.operation = target === "counter" ? "counter replacement" : "replacement";
        conflict.issueType = target === "hardware" ? "operation" : "geometry";
        conflict.allowedOperations = ["finish edit"];
        conflict.disallowedOperations = ["replacement", "geometry/construction"];
    } else {
      const permission = target === "wall" ? permissions.editableFixedFinishes.wallPaint :
        target === "panel" ? permissions.editableFixedFinishes.panelFinish :
        target === "trim" ? permissions.editableFixedFinishes.trimFinish :
        permissions.editableFixedFinishes.woodFinish;
      if (!permission) {
        add(conflicts, "V2_UNAUTHORIZED_FINISH_CHANGE",
          "The requested fixed-finish edit is not authorized by the current redesign permissions.",
          { affectedInstruction: instruction });
        const conflict = conflicts[conflicts.length - 1]!;
        conflict.canonicalTarget = targetLabel;
        conflict.operation = "finish edit";
        conflict.issueType = "finish authorization";
        conflict.allowedOperations = ["authorized finish edit"];
        conflict.disallowedOperations = ["geometry/construction", "hardware replacement", "counter replacement"];
      }
    }
    if (normalizedOperation.infrastructureMutation) {
      add(conflicts, "V2_UNSUPPORTED_INSTALLATION",
        "The instruction requires unapproved hidden infrastructure work.",
        { affectedInstruction: instruction });
    }
  }

  for (const [keptIndex, kept] of input.plan.exactExistingObjectsToKeep.entries()) {
    // Coordinated claims (for example, media and display cabinetry) are
    // validated as every named object, not as one broad phrase.
    const normalizedPreserve = normalizedPlan.exactExistingObjectsToKeep[keptIndex]!;
    const evidenceStatus = normalizedPreserve.targetStatus;
    if (evidenceStatus !== "valid") {
      add(conflicts, "V2_INVALID_EXACT_PRESERVE",
        evidenceStatus === "uncertain"
          ? `Exact-preserve object "${kept.object}" has uncertain source evidence; it cannot be treated as verified.`
          : `Exact-preserve object "${kept.object}" is not present in the source analysis.`,
        {
          affectedInstruction: kept.object,
          ...semanticConflictDetails(normalizedPreserve),
        });
      const conflict = conflicts[conflicts.length - 1]!;
      conflict.canonicalTarget = normalizedPreserve.targetCanonicalType;
      conflict.operation = "exact preserve";
      conflict.authoritativeSourceFact = normalizedPreserve.sourceFact;
      conflict.issueType = "evidence";
      conflict.evidenceStatus = evidenceStatus;
      conflict.allowedOperations = ["preserve only verified observed objects"];
      conflict.disallowedOperations = ["invent exact-preserve object"];
    }
  }

  const allowedRefinement = /\b(wall|paint|panel|wood|cap|trim|finish|cabinets?|cabinetry|built-?in|art|prints?|posters?|printer|supply|desk|cable|cord|power|trash|waste|bin|bag|basket|paper|container|clutter|outlet|hardware|handle|pull|knob)\b/i;
  for (const { instruction, normalizedOperation } of normalizedPlan.redesignExistingOperations) {
    if (normalizedOperation.operation === "unknown" &&
      !normalizedOperation.geometryMutation) {
      const referencedSource = normalizedOperation.targetStatus !== "absent";
      if (referencedSource) {
        add(conflicts, "V2_INVENTED_ARCHITECTURE",
          "The existing-object instruction has an unknown or ambiguous action and cannot be validated safely.",
          {
            affectedInstruction: instruction,
            ...semanticConflictDetails(normalizedOperation),
          });
        const conflict = conflicts[conflicts.length - 1]!;
        conflict.canonicalTarget = normalizedOperation.targetCanonicalType ?? "unknown object";
        conflict.operation = "unknown";
        conflict.authoritativeSourceFact = "Existing-object actions must use a recognized normalized operation.";
        conflict.issueType = "operation";
        conflict.allowedOperations = ["use a recognized operation on verified source evidence"];
        conflict.disallowedOperations = ["infer an action from ambiguous prose"];
      }
      continue;
    }
    const cabinetryGeometry =
      normalizedOperation.geometryTargetFamily &&
      (!["restyle", "refinish"].includes(normalizedOperation.operation)) &&
      (normalizedOperation.operation !== "preserve" || normalizedOperation.compoundAffirmative) &&
      (!["hardware"].includes(normalizedOperation.targetCanonicalType ?? "") ||
        normalizedOperation.compoundAffirmative);
    if (cabinetryGeometry &&
      normalizedOperation.fixed === true &&
      !permissions.construction.millwork) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        "The instruction requests built-in cabinetry or millwork geometry/construction that is not authorized.",
        { affectedInstruction: instruction, ...semanticConflictDetails(normalizedOperation) });
      const conflict = conflicts[conflicts.length - 1]!;
      conflict.canonicalTarget = "cabinetry/built-in/millwork";
      conflict.operation = "geometry/construction";
      conflict.authoritativeSourceFact = "Architecture geometry is locked and millwork construction is not authorized.";
      conflict.allowedOperations = ["authorized surface finish edit"];
      conflict.disallowedOperations = ["replace", "swap", "reconstruct", "remove", "geometry/construction"];
      conflict.issueType = "geometry";
    }
    if (normalizedOperation.targetCanonicalType === "hardware" &&
      normalizedOperation.operation === "replace") continue;
    if (normalizedOperation.finishPreservation && !normalizedOperation.compoundAffirmative) continue;
    if (normalizedOperation.negated && !normalizedOperation.compoundAffirmative &&
      !normalizedOperation.geometryMutation) continue;
    // A negated existing-object action is preservation, not an operation on
    // an absent target. Mixed clauses are normalized to their affirmative
    // action above and therefore continue through evidence validation.
    if (normalizedOperation.operation === "preserve") continue;
    const targetText = normalizedOperation.targetText;
    const referencedObjects = normalizedOperation.targetCanonicalType
      ? [normalizedOperation.targetCanonicalType] : [];
    const hasStructuredRegistry = Boolean(input.roomAnalysis.observedObjects);
    const legacyRestyleMatch = normalizedOperation.operation === "restyle" &&
      !hasStructuredRegistry && referencedObjects.length > 0
      ? observedInstructionMatch(targetText, input.roomAnalysis)
      : undefined;
    const evidenceStatus = legacyRestyleMatch?.status ?? normalizedOperation.targetStatus;
    const permittedSubjectiveRefinement =
      normalizedOperation.operation === "refinish" ||
      (normalizedOperation.operation === "restyle" && referencedObjects.length === 0);
    if (evidenceStatus !== "valid" &&
      !permittedSubjectiveRefinement &&
      ((hasStructuredRegistry && referencedObjects.length > 0) ||
        !allowedRefinement.test(instruction))) {
      add(conflicts, "V2_INVENTED_ARCHITECTURE",
        evidenceStatus === "uncertain"
          ? "The redesign instruction refers only to uncertain source-object evidence."
          : "The redesign instruction does not refer to an observed object, observed finish, or allowed utility refinement.",
        { affectedInstruction: instruction, ...semanticConflictDetails(normalizedOperation) });
      const conflict = conflicts[conflicts.length - 1]!;
       conflict.canonicalTarget = normalizedOperation.targetCanonicalType ?? "unknown object";
      conflict.operation = "redesign existing";
        conflict.authoritativeSourceFact = legacyRestyleMatch?.fact ??
          normalizedOperation.sourceFact;
      conflict.issueType = "evidence";
       conflict.evidenceStatus = evidenceStatus;
      conflict.allowedOperations = ["redesign verified observed object"];
      conflict.disallowedOperations = ["redesign absent or uncertain object"];
    }
  }

  for (const { instruction, normalizedOperation } of normalizedPlan.designMoveOperations) {
    const referencedObjects = normalizedOperation.targetCanonicalType
      ? [normalizedOperation.targetCanonicalType] : [];
    if (referencedObjects.length === 0) continue;
    if (input.freshCatalogFurnishing &&
      selectedCatalogTarget(
        instruction, normalizedOperation, selectedProductNames, selectedProductAliases,
      )) {
      continue;
    }
    if (input.freshCatalogFurnishing &&
      normalizedOperation.operation === "remove" &&
      normalizedOperation.targetStatus === "absent") {
      continue;
    }
    if ((normalizedOperation.operation === "restyle" ||
      normalizedOperation.operation === "preserve") &&
      normalizedOperation.targetStatus === "absent") {
      continue;
    }
    if (normalizedOperation.targetStatus === "valid") continue;
    add(conflicts, "V2_INVENTED_ARCHITECTURE",
      normalizedOperation.targetStatus === "uncertain"
        ? "The design move refers only to uncertain source-object evidence."
        : "The design move operates on an object absent from the source evidence.",
      { affectedInstruction: instruction, ...semanticConflictDetails(normalizedOperation) });
    const conflict = conflicts[conflicts.length - 1]!;
    conflict.canonicalTarget = normalizedOperation.targetCanonicalType ?? referencedObjects.join(", ");
    conflict.operation = "design move on existing object";
    conflict.authoritativeSourceFact = normalizedOperation.sourceFact;
    conflict.issueType = "evidence";
    conflict.evidenceStatus = normalizedOperation.targetStatus;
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

// Re-export the internal contract from the validator entry point so correction
// and deterministic-validation tests cannot accidentally maintain a second
// normalization implementation.
export {
  buildSemanticSourceRegistry,
  normalizeSemanticOperation,
};
export type {
  NormalizedDesignOperation,
  SemanticOperation,
  SemanticSourceObject,
  SemanticSourceRegistry,
} from "./semanticOperationRegistry.js";

/** Only products without product-specific objective conflicts remain eligible for correction. */
export function remainingCandidatesAfterObjectiveConflicts(
  candidates: CatalogPromptItem[],
  conflicts: V2ObjectiveConflict[],
): CatalogPromptItem[] {
  const blocked = new Set(conflicts.flatMap((conflict) =>
    conflict.productId ? [conflict.productId] : []));
  return candidates.filter((candidate) => !candidate.id || !blocked.has(candidate.id));
}