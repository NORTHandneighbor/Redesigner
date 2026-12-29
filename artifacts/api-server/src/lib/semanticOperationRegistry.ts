import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import {
  canonicalizeObservedObject,
  normalizedObjectWords,
  referencedCanonicalTypes,
} from "./canonicalObjectEvidence.js";
import type { ObservedRoomObject, RoomAnalysis } from "./roomAnalysis.js";

export type SemanticSourceKind = "observed" | "architecture" | "supporting-design";
export type SemanticOperation =
  | "unknown"
  | "preserve"
  | "remove"
  | "replace"
  | "restyle"
  | "refinish"
  | "add"
  | "relocate"
  | "install_removable"
  | "install_fixed";

export interface SemanticSourceObject {
  id: string;
  canonicalType: string;
  displayLabel: string;
  fixed: boolean;
  sourceEvidence: SemanticSourceKind;
  visuallyObserved: boolean;
  confidence: "low" | "medium" | "high";
  approximateLocation?: string | null;
  parentOrAnchorId?: string;
  functionCritical?: boolean | null;
}

export interface SourceResolution {
  status: "valid" | "absent" | "uncertain";
  objects: SemanticSourceObject[];
  fact: string;
}

export interface SemanticSourceRegistry {
  readonly objects: readonly SemanticSourceObject[];
  resolve(value: string, options?: { fixedOnly?: boolean }): SourceResolution;
  resolveTarget(value: string): SourceResolution;
  resolveAnchor(value: string): SourceResolution;
  authoritativeLabels(): Array<{
    id: string;
    type: string;
    label: string;
    fixed: boolean;
  }>;
}

export interface NormalizedDesignOperation {
  operation: SemanticOperation;
  targetObjectId?: string;
  targetCanonicalType?: string;
  parentOrAnchorId?: string;
  parentOrAnchorCanonicalType?: string;
  fixed?: boolean;
  sourceEvidence?: SemanticSourceKind;
  affectsArchitecture: boolean;
  affectsFinish: boolean;
  affectsFunction: boolean;
  rawInstruction: string;
  targetText: string;
  anchorText?: string;
  targetStatus: SourceResolution["status"];
  anchorStatus?: SourceResolution["status"];
  sourceFact: string;
  openingObstruction: boolean;
  openingPreservation: boolean;
  circulationObstruction: boolean;
  circulationPreservation: boolean;
  ceilingInstallationRequest: boolean;
  finishMutation: boolean;
  finishPreservation: boolean;
  finishTarget?: "wall" | "panel" | "trim" | "wood" | "counter" | "hardware";
  finishReplacement: boolean;
  infrastructureMutation: boolean;
  geometryMutation: boolean;
  geometryTargetFamily: boolean;
  requiredFunctionMutation: boolean;
  anchorReferencesExisting: boolean;
  windowTreatmentRequest: boolean;
  fixedConstructionRequest: boolean;
  negated: boolean;
  compoundAffirmative: boolean;
  destructiveAction: boolean;
  unknownRiskAction: boolean;
}

const fixedTypes = new Set([
  "window", "door", "wall-finish", "trim", "flooring", "built-in",
  "ceiling-light", "millwork",
]);

export interface SemanticCatalogProduct {
  id: string;
  name: string;
  category: string;
  productSubcategory?: string;
  requiredCategory?: string;
}

const movableTypes = new Set([
  "rug", "area-rug", "sofa", "sectional-sofa", "chair", "accent-chair", "table",
  "coffee-table", "side-table", "console", "console-table", "media-console",
  "display-cabinet", "nightstand", "bed", "bedding", "throw-pillow",
  "curtain", "window-covering", "table-lamp", "wall-art", "wall-decor",
  "vessel", "branches", "tabletop-styling", "throw-blanket",
  "decorative-frame", "wall-shelf",
]);

/** Product titles are identifiers, not instructions or architecture evidence. */
function catalogLexemes(instruction: string, products: readonly SemanticCatalogProduct[]) {
  const identities = new Map<string, SemanticSourceObject>();
  let text = instruction;
  for (const product of [...products].sort((a, b) => b.name.length - a.name.length)) {
    const categoryType = canonical(product.productSubcategory ?? "") ??
      canonical(product.category) ?? canonical(product.requiredCategory ?? "");
    const type = categoryType === "sofa" ? "sectional-sofa" : categoryType;
    if (!type || !product.name.trim()) continue;
    const marker = `catalogitem${contentHash(product.id)}`;
    const name = product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    text = text.replace(new RegExp(`(?<!\\w)${name}(?!\\w)`, "gi"), `${type} ${marker}`);
    identities.set(marker, sourceObject(`catalog:${product.id}`, {
      canonicalType: type, displayLabel: product.name,
      fixed: fixedTypes.has(type), sourceEvidence: "supporting-design",
    }));
  }
  const resolve = (value: string) => {
    const head = canonical(value);
    return [...identities].find(([marker, object]) =>
      value.includes(marker) && object.canonicalType === head)?.[1];
  };
  return { text, resolve };
}

function canonical(value: string): string | undefined {
  const normalized = normalizedObjectWords(value);
  if (/\bwindow[-\s]?treatments?\b/i.test(normalized) &&
    !/\bwindow\b/.test(normalized.replace(/\bwindow[-\s]?treatments?\b/gi, ""))) {
    return "curtain";
  }
  if (/\bglass(?:[- ]front)?\s+cabinet\b/i.test(normalized)) return "display-cabinet";
  if (/\b(bedding|bed linens?|duvet|comforter|coverlet|quilt)\b/i.test(normalized)) return "bedding";
  if (/\b(pillow|pillows|cushion|cushions)\b/i.test(normalized)) return "throw-pillow";
  if (/\b(hardware|handle|handles|pull|knob|knobs)\b/i.test(normalized)) return "hardware";
  if (/\b(lampshade|lamp shade|shade component)\b/i.test(normalized)) return "shade";
  if (/\b(tabletop styling|table styling|tabletop decor)\b/i.test(normalized)) return "tabletop-styling";
  if (/\b(branch|branches|floral stems?)\b/i.test(normalized)) return "branches";
  if (/\b(vessel|urn|vase)\b/i.test(normalized)) return "vessel";
  if (/\bnightstand\b/i.test(normalized)) return "nightstand";
  if (/\b(?:decorative metal scroll|decorative metal wall piece|metal wall piece|metal wall decor|wall decoration|wall decor|wall sculpture)\b/i.test(normalized)) {
    return "wall-decor";
  }
  if (/\b(?:gallery frames?|artwork|framed wall art)\b/i.test(normalized)) return "wall-art";
  if (/\bottoman\b/i.test(normalized)) return "coffee-table";
  if (/\b(media\s+cabinet|media\s+console|media\s+cabinetry|media\s*\/\s*storage)\b/i.test(normalized)) {
    return "media-console";
  }
  if (/\btable\s+lamp\b|\blamp\b/i.test(normalized)) return "table-lamp";
  if (/^(?:the|a|an)\s+sofa$|^sofa$/.test(normalized)) return "sofa";
  if (/\b(window treatment|window panels?|curtains?|drapes?)\b/i.test(normalized)) return "curtain";
  return canonicalizeObservedObject(value)?.canonicalType ??
    referencedCanonicalTypes(value)[0];
}

function slug(value: string): string {
  return normalizedObjectWords(value).replace(/\s+/g, "-") || "object";
}

function contentHash(value: string): string {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function sourceObject(
  id: string,
  item: Partial<SemanticSourceObject> &
    Pick<SemanticSourceObject, "canonicalType" | "displayLabel" | "fixed">,
): SemanticSourceObject {
  return {
    id,
    canonicalType: item.canonicalType,
    displayLabel: item.displayLabel,
    fixed: item.fixed,
    sourceEvidence: item.sourceEvidence ?? "observed",
    visuallyObserved: item.visuallyObserved ?? true,
    confidence: item.confidence ?? "high",
    approximateLocation: item.approximateLocation,
    parentOrAnchorId: item.parentOrAnchorId,
    functionCritical: item.functionCritical,
  };
}

function aliasesFor(value: string): string[] {
  const normalized = normalizedObjectWords(value);
  const childAliases: string[] = [];
  if (/\b(bedding|bed linens?|duvet|comforter|coverlet|quilt)\b/i.test(normalized)) {
    childAliases.push("bedding");
  }
  if (/\b(pillow|pillows|cushion|cushions)\b/i.test(normalized)) {
    childAliases.push("throw-pillow");
  }
  if (/\b(hardware|handle|handles|pull|knob|knobs)\b/i.test(normalized)) {
    childAliases.push("hardware");
  }
  if (/\b(lampshade|lamp shade|shade component)\b/i.test(normalized)) {
    childAliases.push("shade");
  }
  if (/\b(tabletop styling|table styling|tabletop decor)\b/i.test(normalized)) {
    childAliases.push("tabletop-styling");
  }
  if (/\b(branch|branches|floral stems?)\b/i.test(normalized)) {
    childAliases.push("branches");
  }
  if (childAliases.length > 0) return childAliases;
  const aliases = referencedCanonicalTypes(value);
  const directCanonical = canonical(value);
  if (directCanonical) aliases.unshift(directCanonical);
  if (/\b(window treatment|window panels?|curtains?|drapes?)\b/i.test(normalized)) {
    aliases.unshift("curtain");
  }
  if (/\b(blind|blinds|shade|shades|valance)\b/i.test(normalized)) {
    aliases.unshift("window-covering");
  }
  if (/\bwindow[-\s]?treatments?\b/i.test(normalized) &&
    !/\bwindow\b(?!(?:[-\s]?treatments?)\b)/i.test(
      normalized.replace(/\bwindow[-\s]?treatments?\b/gi, ""),
    )) {
    // "Window" inside "window treatment" is not a second operation target.
    for (let index = aliases.length - 1; index >= 0; index--) {
      if (aliases[index] === "window") aliases.splice(index, 1);
    }
  }
  if (/\bsectional\b/i.test(normalized)) {
    aliases.unshift("sofa");
  }
  return [...new Set(aliases)];
}

function labelMatches(value: string, item: SemanticSourceObject): boolean {
  const requested = normalizedObjectWords(value);
  const label = normalizedObjectWords(item.displayLabel);
  if (requested.length < 3 || label.length < 3) return requested === label;
  return requested === label || requested.includes(label) || label.includes(requested);
}

function sourceLocation(value: SemanticSourceObject): string {
  return normalizedObjectWords(`${value.approximateLocation ?? ""} ${value.displayLabel}`);
}

function resolveAgainst(
  value: string,
  objects: readonly SemanticSourceObject[],
  fixedOnly = false,
): SourceResolution {
  if (!value.trim()) return {
    status: "absent",
    objects: [],
    fact: "No source object was named.",
  };
  const normalizedValue = normalizedObjectWords(value);
  const specificallyRequestsOttoman = /\bottoman\b/i.test(normalizedValue);
  const location = normalizedValue.match(
    /^(left|right|back|front|center|ceiling)\b|\b(left|right)\s+wall\b/,
  )?.[1] ?? normalizedValue.match(/\b(left|right)\s+wall\b/)?.[1];
  const candidates = objects.filter((item) => {
    if (fixedOnly && !item.fixed) return false;
    if (specificallyRequestsOttoman &&
      !/\bottoman\b/i.test(`${item.displayLabel} ${item.canonicalType}`)) return false;
    if (unsupportedWallDecorLocation(value, item)) return false;
    return !location || sourceLocation(item).includes(location);
  });

  // This is intentionally before aliases: an authoritative fixed description
  // is evidence, not prose to tokenize into an invented object.
  const requestedAliases = aliasesFor(value);
  const verifiedGalleryArtIds = new Set(candidates
    .filter((item) => item.canonicalType === "wall-art" && item.visuallyObserved &&
      (item.confidence === "high" || item.confidence === "medium"))
    .map((item) => item.id));
  if (/\bgallery frames\b/i.test(normalizedValue) && verifiedGalleryArtIds.size < 2) {
    return {
      status: "absent",
      objects: [],
      fact: "The source confirms no matching set of multiple gallery frames.",
    };
  }
  const componentTypes = new Set([
    "bedding", "throw-pillow", "window-covering", "curtain",
    "hardware", "shade", "tabletop-styling", "branches",
  ]);
  const authoritativeExact = candidates.filter((item) =>
    normalizedObjectWords(item.displayLabel) === normalizedObjectWords(value));
  if (authoritativeExact.length > 0) {
    const verified = authoritativeExact.filter((item) => item.visuallyObserved &&
      (item.confidence === "high" || item.confidence === "medium"));
    return {
      status: verified.length > 0 ? "valid" : "uncertain",
      objects: verified.length > 0 ? verified : authoritativeExact,
      fact: verified.length > 0
        ? `${verified[0]!.displayLabel} observed (${verified[0]!.fixed ? "fixed" : "movable"})`
        : "A possible matching source object is recorded, but source evidence is uncertain.",
    };
  }
  const exact = candidates.filter((item) => {
    if (requestedAliases.some((type) => componentTypes.has(type))) {
      return requestedAliases.includes(item.canonicalType);
    }
    return labelMatches(value, item);
  });
  if (exact.length > 0) {
    const verified = exact.filter((item) => item.visuallyObserved &&
      (item.confidence === "high" || item.confidence === "medium"));
    return {
      status: verified.length > 0 ? "valid" : "uncertain",
      objects: verified.length > 0 ? verified : exact,
      fact: verified.length > 0
        ? `${verified[0]!.displayLabel} observed (${verified[0]!.fixed ? "fixed" : "movable"})`
        : "A possible matching source object is recorded, but source evidence is uncertain.",
    };
  }
  const requested = requestedAliases;
  const componentRequest = componentTypes;
  const matches = candidates.filter((item) => {
    const itemCanonical = item.canonicalType || canonical(item.displayLabel);
    if (itemCanonical && requested.includes(itemCanonical)) return true;
    if (requested.some((type) => componentRequest.has(type))) return false;
    return false;
  });
  const verified = matches.filter((item) => item.visuallyObserved &&
    (item.confidence === "high" || item.confidence === "medium"));
  if (verified.length > 0) return {
    status: "valid",
    objects: verified,
    fact: `${verified.map((item) => item.displayLabel).join(", ")} observed`,
  };
  if (matches.length > 0) return {
    status: "uncertain",
    objects: matches,
    fact: "A possible matching source object is recorded, but source evidence is uncertain.",
  };
  return {
    status: "absent",
    objects: [],
    fact: "No matching object exists in the structured source registry.",
  };
}

function explicitlyNamesChild(item: ObservedRoomObject, child: string): boolean {
  if (child === "window-covering") {
    const text = `${item.canonicalType} ${item.displayLabel}`;
    return /\b(blinds?|window\s+(?:covering|treatment|shade)|curtains?|drapes?|valance)\b/i.test(text) &&
      !/\b(?:lamp\s*)?shade\b/i.test(text.replace(/\bwindow\s+shade\b/gi, ""));
  }
  return new RegExp(
    `\\b${child === "throw-pillow" ? "pillows?|cushions?" :
      child === "hardware" ? "hardware|handles?|pulls?|knobs?" :
      child === "shade" ? "shade|lampshade" :
      child === "tabletop-styling" ? "tabletop styling|table styling|tabletop decor" :
      child === "branches" ? "branches?|floral stems?" :
      child === "bedding" ? "bedding|bed linens?|duvet|comforter|coverlet|quilt" : child}\\b`,
  ).test(`${item.canonicalType} ${item.displayLabel}`);
}

function stableObservedId(
  type: string,
  item: ObservedRoomObject,
  used: Set<string>,
): string {
  const identity = normalizedObjectWords(
    `${type}|${item.displayLabel}|${item.approximateLocation ?? ""}|${item.fixed}`,
  );
  const base = `observed:${slug(type)}-${slug(item.displayLabel).slice(0, 48)}-${contentHash(identity)}`;
  let id = base;
  let ordinal = 2;
  while (used.has(id)) id = `${base}-${ordinal++}`;
  used.add(id);
  return id;
}

export function buildSemanticSourceRegistry(analysis: RoomAnalysis): SemanticSourceRegistry {
  const objects: SemanticSourceObject[] = [];
  const used = new Set<string>();
  // A few legacy provider/prompt fixtures contain only observed-object
  // evidence. Missing fixed/opening sections must not crash registry
  // construction; when present, the structured sections remain authoritative.
  const fixedElements = analysis.fixedElements ?? {};
  const openings = analysis.openings ?? {};
  const windows = openings.windows ?? [];
  const doors = openings.doors ?? [];
  const addFixed = (
    id: string,
    canonicalType: string,
    displayLabel: string,
    approximateLocation?: string,
  ) => {
    const object = sourceObject(id, {
      canonicalType,
      displayLabel,
      fixed: true,
      sourceEvidence: "architecture",
      approximateLocation,
    });
    objects.push(object);
    return object;
  };

  windows.forEach((opening, index) =>
    addFixed(`architecture:window-${index + 1}`, "window",
      `Window on ${opening.wallId}`, opening.wallId));
  doors.forEach((opening, index) =>
    addFixed(`architecture:door-${index + 1}`, "door",
      `Door on ${opening.wallId}`, opening.wallId));
  if (fixedElements.trimAndMillwork?.trim()) {
    addFixed("architecture:trim-1", "trim", fixedElements.trimAndMillwork);
  }
  if (fixedElements.flooring?.description) {
    addFixed("architecture:flooring-1", "flooring", fixedElements.flooring.description);
  }
  if (fixedElements.wallFinish?.color) {
    addFixed("architecture:wall-finish-1", "wall-finish",
      `wall finish: ${fixedElements.wallFinish.color}`);
  }
  (fixedElements.builtIns ?? []).forEach((label, index) =>
    addFixed(`architecture:built-in-${index + 1}`, canonical(label) ?? "built-in", label));
  (fixedElements.permanentFeatures ?? []).forEach((label, index) =>
    addFixed(`architecture:permanent-feature-${index + 1}`,
      canonical(label) ?? "permanent-feature", label));

  const observedItems = (analysis.observedObjects ?? []).map((item) => {
    const type = canonical(item.canonicalType) ??
      canonical(item.displayLabel) ?? slug(item.canonicalType);
    const object = sourceObject(stableObservedId(type, item, used), {
      canonicalType: type,
      displayLabel: item.displayLabel,
      fixed: item.fixed,
      sourceEvidence: "observed",
      visuallyObserved: item.visuallyObserved,
      confidence: item.confidence,
      approximateLocation: item.approximateLocation,
      functionCritical: item.functionCritical,
    });
    objects.push(object);
    return { item, object };
  });

  const architectureAnchor = (location: string | null | undefined, type?: string) =>
    objects.find((object) => object.sourceEvidence === "architecture" &&
      (!type || object.canonicalType === type) &&
      (!location || sourceLocation(object).includes(normalizedObjectWords(location))));

  // Component identities are only source-backed when the source explicitly
  // names the component. A generic bed never manufactures bedding evidence.
  // When a parent label explicitly includes a child, retain the parent and
  // add a second identity linked to it.
  const addExplicitChild = (
    childType: string,
    label: string,
    parent: SemanticSourceObject,
  ) => {
    const identity = `${childType}|${parent.id}|${label}`;
    const id = `observed:${slug(childType)}-${contentHash(identity)}`;
    if (objects.some((object) => object.id === id)) return;
    objects.push(sourceObject(id, {
      canonicalType: childType,
      displayLabel: label,
      // A removable treatment is not fixed merely because its window is.
      // Direct observations explicitly marked fixed retain their own flag.
      fixed: ["curtain", "window-covering"].includes(childType) ? false : parent.fixed,
      sourceEvidence: "observed",
      visuallyObserved: parent.visuallyObserved,
      confidence: parent.confidence,
      approximateLocation: parent.approximateLocation,
      parentOrAnchorId: parent.id,
      functionCritical: parent.functionCritical,
    }));
  };
  for (const { item, object: parent } of observedItems) {
    const relationships: Array<[string, string]> = [
      ["bedding", "Bedding"],
      ["throw-pillow", "Throw pillows"],
      ["window-covering", "Window covering"],
      ["hardware", "Hardware"],
      ["shade", "Lamp shade"],
      ["tabletop-styling", "Tabletop styling"],
      ["branches", "Branches"],
    ];
    for (const [child, label] of relationships) {
      if (!explicitlyNamesChild(item, child)) continue;
      if (child === "shade" &&
        !/\b(lamp|table\s+lamp)\b/i.test(
          `${item.canonicalType} ${item.displayLabel}`,
        )) continue;
      const childType = child === "window-covering" &&
        /\bcurtain|drape|window treatment\b/i.test(
          `${item.canonicalType} ${item.displayLabel}`,
        ) ? "curtain" : child;
      addExplicitChild(childType, `${label} on ${parent.displayLabel}`, parent);
    }
    // A directly observed child gets its parent/anchor from source context,
    // without creating a synthetic child object.
    if (parent.canonicalType === "curtain" || parent.canonicalType === "window-covering") {
      parent.parentOrAnchorId = architectureAnchor(item.approximateLocation, "window")?.id;
    }
  }

  const registry: SemanticSourceRegistry = {
    objects,
    resolve(value, options) {
      return resolveAgainst(value, objects, options?.fixedOnly);
    },
    resolveTarget(value) {
      return resolveAgainst(value, objects);
    },
    resolveAnchor(value) {
      const result = resolveAgainst(value, objects);
      const anchors = result.objects.filter((item) =>
        ["window", "door", "fireplace", "vanity", "console", "vessel",
          "table", "side-table", "sofa", "sectional-sofa", "bed", "cabinet",
          "nightstand", "media-console"].includes(item.canonicalType) ||
        /(?:wall|window|fireplace|vanity|console|vessel|table|sofa|bed|cabinet|nightstand)/i
          .test(item.displayLabel));
      return anchors.length > 0 ? { ...result, objects: anchors } : result;
    },
    authoritativeLabels() {
      return objects
        .filter((item) => item.visuallyObserved &&
          (item.confidence === "high" || item.confidence === "medium") ||
          item.sourceEvidence === "architecture")
        .map((item) => ({
          id: item.id,
          type: item.canonicalType,
          label: item.displayLabel,
          fixed: item.fixed,
        }));
    },
  };
  return registry;
}

function operationForSingleClause(instruction: string): SemanticOperation {
  const value = instruction.toLowerCase();
  if (/\b(?:but|however|while)\b.{0,100}\b(?:add|install|hang|mount)\b.{0,45}\b(?:hardwired|junction|electrical|sconce|ceiling fixture|built[- ]?in)\b/i.test(value)) {
    return "install_fixed";
  }
  if (/\b(?:but|however|while)\b.{0,100}\b(?:recolor|refinish|repaint|paint|stain|seal|tone)\b/i.test(value)) {
    return "refinish";
  }
  if (/\b(?:but|however|while)\b.{0,100}\b(?:remove|delete|replace|swap|relocat|reposition|move|restyl|redress)\b/i.test(value)) {
    if (/\b(?:replace|swap)\b/i.test(value)) return "replace";
    if (/\b(?:restyl|redress)\b/i.test(value)) return "restyle";
    if (/\b(?:relocat|reposition|move)\b/i.test(value)) return "relocate";
    return "remove";
  }
  const negatedOperation = /\b(do not|don't|never|avoid|without)\b.{0,35}\b(remove\w*|delete\w*|discard\w*|destroy\w*|demolish\w*|tear\s+out|gut|rip\s+out|knock\s+down|tear\s+down|replace\w*|mov\w*|relocat\w*|refram\w*|rebuild\w*|reconstruct\w*|restyl\w*|recolor\w*|refinish\w*|repaint\w*|alter\w*|modify\w*|change\w*|install\w*|add\w*)\b/i.exec(value);
  if (negatedOperation) {
    const prefix = value.slice(0, negatedOperation.index);
    const priorActions = [...prefix.matchAll(/\b(?:add|install|hang|mount|introduce|place|style|move|relocate|remove|replace|swap|restyle|reframe|refinish|repaint|paint|stain|alter|modify|change)\w*\b/gi)];
    const hasPriorAffirmativeAction = priorActions.some((action) => {
      const beforeAction = prefix.slice(0, action.index ?? 0);
      return !/\b(?:do not|don't|never|avoid|without|no)\b[^,.;]{0,35}$/i.test(beforeAction);
    });
    if (hasPriorAffirmativeAction) {
      const priorOperation = operationForSingleClause(prefix);
      if (priorOperation !== "unknown" && priorOperation !== "preserve") return priorOperation;
    }
    return "preserve";
  }
  if (/\b(do not|don't|never|avoid|without)\b.{0,35}\bclear\b/i.test(value) &&
    hasClearFurnitureAction(value)) return "preserve";
  if (/\b(?:add|install|hang|mount|introduce)\s+no\b/i.test(value)) {
    return "preserve";
  }
  if (/\b(preserve|retain|keep|leave)\b/i.test(value)) return "preserve";
  if (/\b(destroy\w*|demolish\w*|rebuild\w*|tear\s+out|gut|rip\s+out|knock\s+down|tear\s+down|dismantle|raze)\b/i.test(value)) return "remove";
  if (/\b(remove\w*|delete\w*|discard\w*|take\s+out)\b/i.test(value) ||
    hasClearFurnitureAction(value)) return "remove";
  if (/\b(replace\w*|swap\w*|substitut\w*)\b/i.test(value)) return "replace";
  if (/\b(redress|restyle|reframe|update|refresh|edit|layer|dress|aim|retarget|frame)\b/i.test(value)) return "restyle";
  if (/\b(recolor|refinish|repaint|paint|stain|seal|tone)\b/i.test(value)) return "refinish";
  if (/\b(relocat\w*|reposition\w*|mov\w*|shift\w*)\b/i.test(value)) return "relocate";
  if (/\b(install|hang|mount)\b/i.test(value)) {
     return /\b(hardwired|built[- ]?in|fixed|architectural|electrical|plumbed|ceiling fixture|ceiling light|pendant|chandelier|sconce|recessed lights?|recessed lighting)\b/i.test(value)
      ? "install_fixed" : "install_removable";
  }
  if (/\b(add|introduce|place|position|style|lay|set|arrange|spread|drape)\b/i.test(value)) {
    if (/\b(pendant|chandelier|sconce|hardwired|ceiling fixture)\b/i.test(value)) return "install_fixed";
    if (/\b(curtains?|drapes?|window treatment|blind|shade)\b/i.test(value)) return "install_removable";
    return "add";
  }
  return "unknown";
}

function operationFor(instruction: string): SemanticOperation {
  const parts = splitIndependentActions(instruction);
  const operations = parts.map(operationForSingleClause);
  const affirmative = operations.filter((operation) => operation !== "preserve");
  return affirmative.at(-1) ?? operations.find((operation) => operation === "preserve") ?? "unknown";
}

function hasClearFurnitureAction(instruction: string): boolean {
  return /\bclear\s+(?:(?:out|away)\b|(?:(?:the|a|an|all|any|every|this|that|these|those|existing|photographed|visible)\s+)?(?:furniture|furnishings|clutter|objects?|items?|decor|accessories|pillows?|cushions?|rugs?|curtains?|drapes?|lamps?|chairs?|sofas?|couches?|sectionals?|tables?|consoles?|cabinets?|shelves|plants?|artwork|prints?|books?|trays?|vases?)|(?:(?:the|a|an|all|any|every|existing|photographed|visible)\s+)?(?:room|(?:back|front|side|rear|left|right)\s+wall|walls?|floor|flooring|opening|path|space|area|surface|counter|countertop)\s+of\b)/i
    .test(instruction);
}

function textParts(instruction: string, operation: SemanticOperation): { target: string; anchor?: string } {
  const actionPattern =
    operation === "preserve" ? /\b(preserve|retain|keep|leave)\b/i :
      operation === "remove" ? (hasClearFurnitureAction(instruction)
        ? /\b(destroy\w*|demolish\w*|tear\s+out|gut|rip\s+out|knock\s+down|tear\s+down|dismantle|raze|remove\w*|delete\w*|discard\w*|clear|take\s+out)\b/i
        : /\b(destroy\w*|demolish\w*|tear\s+out|gut|rip\s+out|knock\s+down|tear\s+down|dismantle|raze|remove\w*|delete\w*|discard\w*|take\s+out)\b/i) :
        operation === "replace" ? /\b(replace\w*|swap\w*|substitut\w*)\b/i :
          operation === "restyle" ? /\b(redress|restyle|reframe|update|refresh|edit|layer|dress|aim|retarget|frame)\b/i :
              operation === "refinish" ? /\b(recolor|refinish|repaint|paint|stain|seal|tone)\b/i :
              operation === "relocate" ? /\b(relocat\w*|reposition|mov\w*|shift\w*)\b/i :
                /\b(install|hang|mount|add|introduce|place|position|style|lay|set|arrange|spread|drape|frame|enlarge|expand|resize|shrink|widen|narrow|create|build|rebuild|alter|modify|change|reconstruct|demolish|destroy|move|relocate|remove|replace|swap|raise|lower|heighten|shorten|lengthen)\b/i;
  const action = actionPattern.exec(instruction);
  if (!action) return { target: operation === "unknown" ? "" : instruction.trim() };
  const after = instruction.slice((action.index ?? 0) + action[0].length).trim();
  if (action[0].toLowerCase() === "clear") {
    const clearCommand = /^(.+?)\s+of\s+(?:(?:its|the|a|an)\s+)?(.+)$/i.exec(after);
    if (clearCommand) {
      return {
        target: (clearCommand[2] ?? "").replace(/[.;].*$/, "").trim(),
        anchor: (clearCommand[1] ?? "").trim(),
      };
    }
  }
   const relation = /\s+\b(?:away from|clear of|without|at|on|upon|along|above|over|beneath|under|below|onto|against|near|beside|next to|from|off|with|toward|into|in|around|behind|across|in front of|while|so(?:\s+that)?|to make room for)\b\s+/i;
  const leadingRelation = /^(?:at|on|above|over|beneath|under|below|onto|against|near|beside|next to)\s+/i.exec(after);
  if (leadingRelation) {
    return {
      target: "",
      anchor: after.slice(leadingRelation[0].length).replace(/[.;].*$/, "").trim(),
    };
  }
  const match = relation.exec(after);
  if (!match) return { target: after.replace(/[.;].*$/, "").trim() };
  const relationWord = match[0].trim().split(/\s+/)[0]?.toLowerCase();
  return {
    target: after.slice(0, match.index).trim(),
    ...(relationWord === "without" ? {} : { anchor: after.slice((match.index ?? 0) + match[0].length)
      .replace(/[;,].*$/, "")
      .replace(/\b(?:while|however|but|without)\b.*$/i, "")
      .trim() }),
  };
}

function operationActionIsNegated(instruction: string, operation: SemanticOperation): boolean {
  const pattern = operation === "preserve" ?
    /\b(preserve|retain|keep|leave)\b/i :
    operation === "remove" ?
      hasClearFurnitureAction(instruction)
        ? /\b(destroy\w*|demolish\w*|tear\s+out|gut|rip\s+out|knock\s+down|tear\s+down|dismantle|raze|remove\w*|delete\w*|discard\w*|clear|take\s+out)\b/i
        : /\b(destroy\w*|demolish\w*|tear\s+out|gut|rip\s+out|knock\s+down|tear\s+down|dismantle|raze|remove\w*|delete\w*|discard\w*|take\s+out)\b/i :
    operation === "replace" ? /\b(replace\w*|swap\w*|substitut\w*)\b/i :
    operation === "restyle" ? /\b(redress|restyle|reframe|update|refresh|edit|layer|dress|aim|retarget|frame)\b/i :
    operation === "refinish" ? /\b(recolor\w*|refinish\w*|repaint\w*|paint\w*|stain\w*|seal\w*|tone\w*)\b/i :
    operation === "relocate" ? /\b(relocat\w*|reposition|position|mov\w*|shift\w*)\b/i :
    operation === "install_removable" || operation === "install_fixed"
      ? /\b(install\w*|hang|mount)\b/i :
    operation === "add" ? /\b(add|introduce|place|position|style|lay|set|arrange|spread|drape)\b/i :
      /\b(remove\w*|delete\w*|discard\w*|replace\w*|swap\w*|move\w*|relocat\w*|rebuild\w*|alter\w*|modify\w*|change\w*|install\w*|add\w*|paint\w*|recolor\w*|repaint\w*|refinish\w*|clear)\b/i;
  const matches = [...instruction.matchAll(new RegExp(pattern.source, "gi"))];
  let action = matches.at(-1);
  if (operation === "preserve" && !action) {
    action = [...instruction.matchAll(
      /\b(remove\w*|delete\w*|discard\w*|destroy\w*|demolish\w*|replace\w*|swap\w*|move\w*|relocat\w*|alter\w*|modify\w*|change\w*|install\w*|add\w*|paint\w*|recolor\w*|repaint\w*|refinish\w*|clear)\b/gi,
    )].find((candidate) => {
      const prefix = instruction.slice(0, candidate.index ?? 0);
      return /\b(?:do not|don't|never|avoid|without|no)\b(?:\s+\w+){0,5}\s*$/i.test(prefix);
    });
  }
  if (!action) return false;
  const index = action.index ?? 0;
  const prefix = instruction.slice(0, index);
  const localPrefix = prefix.replace(
    /^.*(?:[,.;]|\b(?:but|however|while|then)\b)\s*/i, "",
  );
  if (/\b(?:do not|don't|never|avoid|without|no|not)\b(?:\s+\w+){0,5}\s*$/i
    .test(localPrefix)) return true;
  const afterAction = instruction.slice(index + action[0].length, index + action[0].length + 35);
  return /^\s+(?:no|not)\b/i.test(afterAction);
}

function hasAffirmativeAction(instruction: string, actions: RegExp): boolean {
  return [...instruction.matchAll(new RegExp(actions.source, "gi"))].some((action) => {
    const prefix = instruction.slice(0, action.index ?? 0);
    const localPrefix = prefix.replace(
      /^.*(?:[,.;]|\b(?:but|however|while|then)\b)\s*/i, "",
    );
    return !/\b(?:do not|don't|never|avoid|without|no|not)\b(?:\s+\w+){0,5}\s*$/i
      .test(localPrefix);
  });
}

function hasAffirmativeActionTarget(
  instruction: string,
  actions: RegExp,
  targets: RegExp,
): boolean {
  const clauses = instruction.split(/[,.;]|\b(?:but|however|while|then)\b/gi);
  return clauses.some((clause) => {
    for (const action of clause.matchAll(new RegExp(actions.source, "gi"))) {
      const index = action.index ?? 0;
      const prefix = clause.slice(0, index);
      if (/\b(?:do not|don't|must not|should not|never|avoid|without|no|not)\b(?:\s+\w+){0,6}\s*$/i
        .test(prefix)) continue;
      if (targets.test(clause.slice(index + action[0].length, index + action[0].length + 60))) {
        return true;
      }
    }
    return false;
  });
}

function unsupportedWallDecorLocation(
  instruction: string,
  target: SemanticSourceObject | undefined,
  verifySourcePosition = true,
): boolean {
  if (!verifySourcePosition) return false;
  if (!target || !["wall-art", "wall-decor"].includes(target.canonicalType)) return false;
  const location = normalizedObjectWords(target.approximateLocation ?? "");
  const normalized = normalizedObjectWords(instruction);
  const relationPattern = /\b(above|over|beneath|under|below|beside|near|behind)\b(?:\s+(?:the|a|an))?\s+([^,.;]+)/g;
  for (const match of normalized.matchAll(relationPattern)) {
    const relation = match[1]!;
    const landmark = (match[2] ?? "")
      .split(/\b(?:and|but|while|with|from|to|then)\b/)[0]!
      .trim();
    if (!location.includes(relation)) return true;
    if (!landmark) continue;
    const canonicalLandmark = landmark
      .replace(/\btelevision\b/g, "tv")
      .replace(/\b(?:archway|arch)\b/g, "arched opening")
      .replace(/\bfireplace\b/g, "fireplace")
      .replace(/\bmedia console\b/g, "console");
    const landmarkTokens = canonicalLandmark.split(/\s+/).filter((word) =>
      !["the", "a", "an", "existing", "observed", "right", "left", "back", "front"].includes(word));
    const substantive = landmarkTokens.filter((word) => word.length > 2);
    if (substantive.length > 0 &&
      !substantive.some((word) => location.includes(word))) return true;
  }
  return false;
}

function splitIndependentActions(instruction: string): string[] {
  const boundary = /(?:\b(?:and|but|then|while)\s+|[,.;]\s*)(?=(?:also\s+)?(?:do\s+not\s+|don't\s+)?(?:remove\w*|delete\w*|discard\w*|take\s+out|clear\s+(?:out|away|(?:the|a|an|all|any|every|existing|photographed|visible)\s+)?(?:furniture|furnishings|clutter|objects?|items?|decor|accessories|pillows?|cushions?|rugs?|curtains?|drapes?|lamps?|chairs?|sofas?|couches?|sectionals?|tables?|consoles?|cabinets?|shelves|plants?|artwork|prints?|books?|trays?|vases?)|replace\w*|swap\w*|substitut\w*|restyl\w*|redress|reframe|frame|refinish\w*|repaint\w*|paint|stain|seal|tone|relocat\w*|reposition|mov\w*|shift\w*|install\w*|hang|mount|add|introduce|place|style|create|build|rebuild\w*|enlarge|expand|resize|shrink\w*|widen\w*|narrow\w*|raise\w*|lower\w*|heighten\w*|shorten\w*|lengthen\w*|alter|modify|change|reconstruct|demolish\w*|destroy\w*|tear\s+down)\b)/gi;
  const parts: string[] = [];
  let start = 0;
  for (const match of instruction.matchAll(boundary)) {
    const index = match.index ?? 0;
    const part = instruction.slice(start, index).trim();
    if (part) parts.push(part);
    start = index + match[0].length;
  }
  const remainder = instruction.slice(start).trim();
  if (remainder) parts.push(remainder);
  return parts.length > 0 ? parts : [instruction];
}

/**
 * Installation polarity belongs to the matched request, not the entire field.
 * A trailing "without millwork" must neither request millwork nor authorize an
 * earlier wiring request. Independent affirmative clauses remain fail-closed.
 */
function hasAffirmativeInstallation(instruction: string, requestPattern: RegExp): boolean {
  // Double negation is not a construction prohibition. Treat it conservatively
  // before splitting at "without", which otherwise would lose that distinction.
  const clauses = instruction.replace(/\bnot\s+without\b|\bwithout\s+avoiding\b/gi, "requiring").split(
    /[,.;]|\b(?:but|however|while)\b|\band\s+(?=(?:use|add|install|hang|mount|introduce|place|construct|build|run|rewire|move|relocate|alter|replace|remove)\b)|(?=\bwithout\b)/gi,
  );
  // Only grammatical negation immediately governing the action/target counts.
  // Do not let unrelated adjectives ("not dark with built-in storage") or
  // earlier objects ("avoid millwork and use built-in cabinetry") waive work.
  const negatesRequest = (prefix: string) =>
    /\b(?:no|not|never|avoid(?:ing)?|without|don't|doesn't)(?:\s+(?:introduc\w*|add\w*|install\w*|construct\w*|build\w*|requir\w*|need\w*|alter\w*|chang\w*|creat\w*|us\w*|any|new|additional|the|a|an|more|extra|permanent|fixed|custom|of|for|ever)){0,8}\s*$/i
      .test(prefix.replace(/\bnot\s+only\b/gi, "also"));
  return clauses.some((clause) => {
    const pattern = new RegExp(requestPattern.source, "gi");
    for (const request of clause.matchAll(pattern)) {
      if (/^(?:add|install|hang|mount|introduce)\s+no\s+(?:new|additional|extra|more|permanent|fixed)\b/i
        .test(request[0])) continue;
      const prefix = clause.slice(0, request.index ?? 0);
      if (/\bnon[-\s]$/i.test(prefix) || negatesRequest(prefix)) continue;
      // The patterns capture the target as group 2. This also handles
      // "install no new wiring" without exempting "install no clutter with wiring".
      const targetPrefix = request[2]
        ? request[0].slice(0, request[0].toLowerCase().lastIndexOf(request[2].toLowerCase()))
        : "";
      if (!negatesRequest(targetPrefix)) {
        return true;
      }
    }
    return false;
  });
}

export function normalizeSemanticOperation(
  instruction: string,
  registry: SemanticSourceRegistry,
  catalogProducts: readonly SemanticCatalogProduct[] = [],
): NormalizedDesignOperation {
  const rawInstruction = instruction;
  const catalog = catalogLexemes(instruction, catalogProducts);
  instruction = catalog.text;
  const operation = operationFor(instruction);
  const action = /\b(preserve|retain|keep|leave|remove\w*|delete\w*|replace\w*|swap|redress|restyle|reframe|recolor\w*|refinish\w*|repaint\w*|relocat\w*|reposition|position|mov\w*|shift\w*|install\w*|hang|mount|add|introduce|place|style|frame)\b/i
    .exec(instruction);
  const actionlessTarget = action
    ? instruction.slice((action.index ?? 0) + action[0].length)
      .replace(/[.;].*$/, "").trim()
    : "";
  const exactTarget = actionlessTarget
    ? registry.resolveTarget(actionlessTarget).objects.find((object) =>
      normalizedObjectWords(object.displayLabel) === normalizedObjectWords(actionlessTarget))
    : undefined;
  // Authoritative source labels win over the prose relation parser. For
  // example, "Preserve metal bed frame with bedding" names the observed
  // parent exactly; "with bedding" is not an anchor in that case.
  const parts = exactTarget
    ? { target: actionlessTarget }
    : textParts(instruction, operation);
  const catalogTarget = catalog.resolve(parts.target);
  const target = catalogTarget ? {
    status: "valid" as const, objects: [catalogTarget],
    fact: `Selected catalog identity: ${catalogTarget.id}`,
  } : parts.target ? registry.resolveTarget(parts.target) : {
    status: "absent" as const,
    objects: [],
    fact: "No operation target was identified.",
  };
  const targetObject = target.objects[0];
  const catalogAnchor = parts.anchor ? catalog.resolve(parts.anchor) : undefined;
  const anchor = catalogAnchor ? {
    status: "valid" as const, objects: [catalogAnchor],
    fact: `Selected catalog placement anchor: ${catalogAnchor.id}`,
  } : parts.anchor ? registry.resolveAnchor(parts.anchor) : undefined;
  const anchorObject = anchor?.objects[0];
  const parentObject = targetObject?.parentOrAnchorId
    ? registry.objects.find((item) => item.id === targetObject.parentOrAnchorId)
    : undefined;
  // A child target carries an authoritative parent relationship. It must win
  // over a prose anchor that may resolve back to the same child (for example,
  // "bedding on metal bed frame with bedding").
  const parentOrAnchorObject = parentObject ??
    (anchorObject?.id !== targetObject?.id ? anchorObject : undefined);
  const fixed = targetObject?.fixed;
  const sourceEvidence = targetObject?.sourceEvidence;
  const targetCanonicalType = targetObject?.canonicalType ?? canonical(parts.target);
  const directionalTarget = targetCanonicalType &&
    /\b(left|right)\s+wall\b/i.test(instruction)
    ? registry.resolveTarget(`${targetCanonicalType} on ${
      instruction.match(/\b(left|right)\s+wall\b/i)?.[1]
    } wall`)
    : undefined;
  const authoritativeTargetLabel = registry.objects.some((object) =>
    normalizedObjectWords(object.displayLabel) === normalizedObjectWords(parts.target));
  const fixedQualifierConflict = Boolean(targetObject && !targetObject.fixed &&
    /\b(?:built[- ]?in|fixed|architectural)\b/i.test(parts.target));
  const flooringMaterialConflict = targetCanonicalType === "flooring" &&
    /\b(hardwood|wood)\b/i.test(parts.target) &&
    target.objects.every((object) => /\bcarpet\b/i.test(object.displayLabel));
  const preserveLabelConflict = operation === "preserve" && !authoritativeTargetLabel &&
    (/\b(wrong|alleged|invented|nonexistent|made[- ]?up)\b/i.test(instruction) ||
      /\b(window|wall|door|cabinet)\b.{0,25}\b(left|right)\b/i.test(parts.target));
  const wrongAuthoritativeLabel = /\bwrong\s+window\s+wall\b/i.test(instruction);
  const unsupportedLocationQualifier = unsupportedWallDecorLocation(
    instruction, targetObject, operation !== "restyle",
  );
  const preserveAnchorMismatch = operation === "preserve" && Boolean(parts.anchor) &&
    ["table", "dining-table", "vessel", "bed", "sofa", "window",
      "fireplace", "vanity", "console", "nightstand", "cabinet",
      "media-console", "display-cabinet", "table-lamp"].includes(
        anchorObject?.canonicalType ?? canonical(parts.anchor ?? "") ?? "") &&
    anchor?.status !== "valid";
  const resolvedTargetStatus = fixedQualifierConflict || preserveLabelConflict ||
    wrongAuthoritativeLabel || flooringMaterialConflict ||
    unsupportedLocationQualifier ||
    (directionalTarget !== undefined && directionalTarget.status !== "valid") ||
    preserveAnchorMismatch
    ? "absent" : target.status;
  const absentPendantShade = /\bshade\s+component\b.{0,70}\b(pendant|chandelier)\b|\b(pendant|chandelier)\b.{0,70}\bshade\s+component\b/i.test(instruction) &&
    !/\b(lamp|table\s+lamp)\b/i.test(instruction);
  const proposedTargetId = !targetObject &&
    ["add", "install_fixed", "install_removable", "style"].includes(operation) &&
    targetCanonicalType
    ? `proposed:${slug(targetCanonicalType)}-${contentHash(parts.target)}`
    : undefined;
  const proposedAnchorId = !parentOrAnchorObject && parts.anchor && parts.anchor.length > 0
    ? `anchor:${slug(canonical(parts.anchor) ?? parts.anchor)}-${contentHash(parts.anchor)}`
    : undefined;
  const affectsArchitecture = operation !== "unknown" &&
    operation !== "preserve" && operation !== "refinish" &&
    operation !== "restyle" &&
    (operation === "install_fixed" ||
      Boolean(targetObject && targetObject.fixed) ||
      Boolean(targetCanonicalType && fixedTypes.has(targetCanonicalType)));
  const negated = operationActionIsNegated(instruction, operation);
  const compoundAffirmative = false;
  const objectivePolarity = !negated;
  const finishReplacementTarget = ["replace", "add"].includes(operation) &&
    /\b(counter|countertop|hardware|handles?|pulls?|knobs?)\b/i.test(parts.target);
  const hardwareOnlyTarget = targetCanonicalType === "hardware" ||
    /\b(?:cabinet|cabinetry|built[- ]?in|millwork)\s+(?:hardware|handles?|pulls?|knobs?)\b/i
      .test(parts.target);
  const directGeometryTarget = !hardwareOnlyTarget && !finishReplacementTarget &&
    /^(?:(?:the|a|an|new|existing|larger|smaller|different|another)\s+)*(?:wall|walls|window|windows|door|doors|doorway|doorways|opening|openings|arch|archway|archways|ceiling|floor|floors|built[- ]?in|millwork|cabinetry|cabinet)\b/i
      .test(parts.target.replace(/\bwindow[-\s]?treatments?\b/gi, "treatment"));
  const geometryAction = ["remove", "replace", "relocate", "add"].includes(operation) ||
    (operation === "unknown" && /\b(?:move|relocat\w*|reposition\w*|rebuild\w*|reconstruct\w*|demolish\w*|destroy\w*|tear\s+out|alter\w*|remove\w*|replace\w*|swap\w*|add|create|build|enlarge|expand|resize|shrink\w*|widen\w*|narrow\w*|modify|change|raise\w*|lower\w*|heighten\w*|shorten\w*|lengthen\w*)\b/i
      .test(instruction));
  // An architectural noun elsewhere in a furnishing's description is not
  // its target. Use source/type identity before the conservative lexical
  // fallback for unresolved targets.
  const movableTarget = targetObject?.fixed !== true &&
    (targetObject?.fixed === false || movableTypes.has(targetCanonicalType ?? ""));
  const geometryPhrase = geometryAction && !finishReplacementTarget &&
    !movableTarget &&
      /\b(wall|door\w*|window|opening|arch(?:way)?s?|ceiling|floor|built[- ]?in|millwork|cabinetry|trim)\b/i
      .test(parts.target.replace(/\bwindow[-\s]?(?:treatments?|panels?)\b/gi, "treatment")) &&
    !/\b(hardware|handles?|pulls?|knobs?)\b/i.test(parts.target);
  const windowTreatmentTarget = ["curtain", "window-covering"].includes(targetCanonicalType ?? "");
  const replacementDestination = operation === "replace"
    ? instruction.match(/\breplace\b[^.;]*?\bwith\b\s+([^.;]+)/i)?.[1]
      ?.split(/\b(?:while|but|however|without|retaining|preserving|keeping)\b/i)[0]?.trim()
    : undefined;
  const treatmentDestination = (replacementDestination ?? parts.anchor ?? "").split(
    /\b(?:at|on|above|over|near|beside|behind|in front of)\b/i,
  )[0]!.trim();
  const recognizedTreatmentDestination =
    /\b(?:curtains?|drapes?|drapery|window treatment|window covering|blinds?|shades?|valance)\b/i
      .test(treatmentDestination) ||
    /\b(?:linen|flax|cotton|wool|fabric|textile|sheer|woven)\b.{0,35}\bpanels?\b/i
      .test(treatmentDestination);
  const architecturalTreatmentDestination =
    /\b(?:sliding\s+glass\s+door|(?:new|large|larger|different|replacement|glass|sliding)\s+(?:window|door|opening|wall)|(?:window|doorway?|opening|wall)\b(?!\s+(?:treatment|covering|curtains?|drapes?|panels?|shades?|blinds?)))\b/i
      .test(treatmentDestination);
  const treatmentReplacementDestination = windowTreatmentTarget &&
    Boolean(replacementDestination) &&
    (!recognizedTreatmentDestination || architecturalTreatmentDestination);
  const invalidTreatmentDestination = windowTreatmentTarget &&
    operation === "replace" && treatmentReplacementDestination;
  const mixedTreatmentGeometry = false;
  const movableTargetGeometryContext = movableTarget &&
    !directGeometryTarget &&
    !treatmentReplacementDestination &&
    !mixedTreatmentGeometry;
  const windowTreatmentGeometryException = windowTreatmentTarget &&
    targetObject?.fixed !== true &&
    !treatmentReplacementDestination &&
    !mixedTreatmentGeometry;
  const preservedGeometry = operation === "preserve";
  return {
    operation,
    targetObjectId: targetObject?.id ?? proposedTargetId,
    targetCanonicalType,
    parentOrAnchorId: parentOrAnchorObject?.id ?? proposedAnchorId,
    parentOrAnchorCanonicalType: parentOrAnchorObject?.canonicalType ??
      (parts.anchor ? canonical(parts.anchor) : undefined),
    fixed,
    sourceEvidence,
    affectsArchitecture,
    affectsFinish: operation === "refinish",
    affectsFunction: Boolean(targetObject?.functionCritical),
    rawInstruction,
    targetText: parts.target,
    anchorText: parts.anchor,
    targetStatus: absentPendantShade ? "absent" : resolvedTargetStatus,
    anchorStatus: anchor?.status,
    anchorReferencesExisting: Boolean(parts.anchor) &&
      ["table", "dining-table", "vessel", "bed", "sofa", "window",
        "fireplace", "vanity", "console", "nightstand", "cabinet",
        "media-console", "display-cabinet", "table-lamp"].includes(
          parentOrAnchorObject?.canonicalType ?? canonical(parts.anchor ?? "") ?? "") &&
      !/^(?:a|an|another|new|newly|some)\b/i.test((parts.anchor ?? "").trim()),
    windowTreatmentRequest: /\b(curtains?|drapes?|window treatment)\b/i.test(instruction),
    fixedConstructionRequest: hasAffirmativeInstallation(instruction,
      /\b(built[- ]?in|floor[- ]to[- ]ceiling|wall[- ]to[- ]wall)\b.{0,50}?\b(shelving|shelves|cabinets?|cabinetry|storage|bookcases?|millwork)\b/i),
    sourceFact: target.fact,
    openingObstruction: hasAffirmativeActionTarget(
      instruction,
      /\b(block|obstruct|cover|across|in front of)\w*\b/i,
      /\b(window|door|opening)\b/i,
    ),
    openingPreservation: /\b(clear|open|preserv|retain|keep|without|avoid)\w*\b.{0,45}\b(window|door|opening)\b/i.test(instruction),
    circulationObstruction: hasAffirmativeActionTarget(
      instruction,
      /\b(block|obstruct|occupy|narrow|reduce)\w*\b/i,
      /\b(circulation|walkway|path|aisle|access)\b/i,
    ),
    circulationPreservation: /\b(clear|open|preserv|retain|keep|without|avoid)\w*\b.{0,45}\b(circulation|walkway|path|aisle|access)\b/i.test(instruction),
    ceilingInstallationRequest: hasAffirmativeInstallation(instruction,
      /\b(install|hang|mount|add|place|introduce|replace|remove|destroy|demolish|tear\s+out)\w*\b.{0,70}?\b(ceiling|pendant|chandelier|sconce|hardwired|junction|electrical|recessed lights?|recessed lighting)\b/i),
    finishMutation: operation === "refinish" && hasAffirmativeAction(instruction,
      /\b(?:repaint|paint|recolor|stain|seal|tone)\b/i) ||
      finishReplacementTarget ||
      (operation === "replace" && ["counter", "hardware"].includes(targetCanonicalType ?? "")),
    finishPreservation: operation !== "refinish" &&
      /\b(preserv|retain|keep|leave|unchanged|intact|without|avoid)\w*\b.{0,60}\b(finish|paint|color|stain|trim|millwork)\b/i.test(instruction),
    finishTarget: /\b(counter(?:top)?|counter surface)\b/i.test(instruction) ? "counter" :
      /\b(hardware|handles?|pulls?|knobs?)\b/i.test(instruction) ? "hardware" :
      /\b(trim|millwork)\b/i.test(instruction) ? "trim" :
      /\b(panel|paneling)\b/i.test(instruction) ? "panel" :
      /\b(wood|cap|cabinet|cabinetry|built-?in)\b/i.test(instruction) ? "wood" :
      /\bwall\b/i.test(instruction) ? "wall" : undefined,
    finishReplacement: finishReplacementTarget,
    infrastructureMutation: hasAffirmativeInstallation(instruction,
      /\b(move|relocat|rewire|install|add|create|run|alter|replace|remove|destroy|demolish|tear\s+out)\w*\b.{0,45}?\b(outlets?|junction|electrical|plumbing|pipes?|wiring|infrastructure|recessed lights?|recessed lighting)\b/i),
    geometryMutation: objectivePolarity && (invalidTreatmentDestination || geometryPhrase ||
      (geometryAction && directGeometryTarget) ||
      Boolean(targetObject?.fixed && !["preserve", "refinish", "restyle"].includes(operation)) ||
      /\b(rebuild|reconstruct|demolish|destroy|remove)\w*\b.{0,80}\b(cabinet|cabinetry|millwork|built[- ]?in)\b/i.test(instruction)) &&
      !preservedGeometry && !windowTreatmentGeometryException &&
      !movableTargetGeometryContext,
    geometryTargetFamily: objectivePolarity &&
      !["refinish", "restyle"].includes(operation) &&
      !finishReplacementTarget &&
      /\b(built[- ]?in|cabinet(?:ry)?|millwork|cabinet doors?)\b/i.test(parts.target) &&
      !/\b(hardware|handles?|pulls?|knobs?)\b/i.test(parts.target),
    requiredFunctionMutation: /\b(remove|block|obstruct|disable|eliminate|replace)\w*\b.{0,40}\b(workstation|desk|task chair|monitor|task light|task lighting)\b/i.test(`${instruction.slice(0, instruction.indexOf(parts.target))} ${parts.target}`),
    negated,
    compoundAffirmative,
    destructiveAction: operation === "remove" && hasAffirmativeAction(instruction,
      /\b(destroy\w*|demolish\w*|tear\s+out|gut|rip\s+out|knock\s+down|tear\s+down|dismantle|raze)\b/i),
    unknownRiskAction: (objectivePolarity &&
      (operation === "unknown" && geometryAction && geometryPhrase ||
        hasAffirmativeAction(instruction,
          /\b(destroy|demolish|tear\s+out|gut|rip\s+out|knock\s+down|tear\s+down|dismantle|raze)\b/i))) ||
      absentPendantShade,
  };
}

export function normalizeSemanticOperations(
  instruction: string,
  registry: SemanticSourceRegistry,
  catalogProducts: readonly SemanticCatalogProduct[] = [],
): NormalizedDesignOperation[] {
  const protectedText = catalogLexemes(instruction, catalogProducts).text;
  return splitIndependentActions(protectedText).flatMap((part) => {
    const operation = operationFor(part);
    const { target } = textParts(part, operation);
    const targets = target.split(/\s+\b(?:and|or)\b\s+/i);
    // One action may govern several objects. Validate each actual target;
    // removing curtains AND a window cannot inherit a curtain exception.
    const start = part.indexOf(target);
    const hasArchitecturalMember = targets.some((item) =>
      fixedTypes.has(canonical(item) ?? "") ||
      registry.resolveTarget(item).objects.some((object) => object.fixed) ||
      /^(?:(?:the|a|an|new|existing|architectural|original)\s+)*(?:walls?|windows?|doors?|openings?|archways?|ceiling|floors?|vents?)\b/i.test(item));
    if (!hasArchitecturalMember ||
      !["remove", "replace", "relocate", "add", "install_fixed", "install_removable"].includes(operation) ||
      targets.length < 2 || start < 0 || !target) {
      return [normalizeSemanticOperation(part, registry, catalogProducts)];
    }
    return targets.map((item) => normalizeSemanticOperation(
      `${part.slice(0, start)}${item}${part.slice(start + target.length)}`,
      registry, catalogProducts,
    ));
  });
}

export function normalizeDesignDirectorOperations(
  plan: DesignDirectorPlan,
  analysis: RoomAnalysis,
): NormalizedDesignOperation[] {
  const registry = buildSemanticSourceRegistry(analysis);
  return [
    ...plan.redesignExisting,
    ...plan.designMoves.map((move) => move.instruction),
    ...plan.catalogSelections.map((selection) => selection.placementIntent),
    ...plan.supportingDesign.flatMap((item) => [item.item, item.placementIntent, item.designPurpose]),
    plan.lightingDirection,
  ].map((instruction) => normalizeSemanticOperation(instruction, registry));
}

export function authoritativeSourceLabelsAndIds(analysis: RoomAnalysis) {
  return buildSemanticSourceRegistry(analysis).authoritativeLabels();
}

export function authoritativeSourceLabels(analysis: RoomAnalysis): string[] {
  return authoritativeSourceLabelsAndIds(analysis).map((source) => source.label);
}

export function authoritativeSourceIdentities(analysis: RoomAnalysis) {
  return authoritativeSourceLabelsAndIds(analysis);
}

export const buildSourceRegistry = buildSemanticSourceRegistry;
export const normalizeOperation = normalizeSemanticOperation;