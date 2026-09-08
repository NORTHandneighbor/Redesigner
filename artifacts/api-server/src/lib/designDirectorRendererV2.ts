import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";

export interface V2RendererCatalogCandidate {
  id?: string;
  name: string;
  category: string;
  imageUrls?: string[];
  primaryReferenceImage?: { url: string };
  visualAttributes?: {
    dominantColor?: string;
    primaryMaterial?: string;
    woodTone?: string;
    metalFinish?: string;
    finish?: string;
  };
}

export interface V2RendererLogger {
  info(fields: Record<string, unknown>, message: string): void;
}

export const V2_RENDERER_SECTION_HEADINGS = [
  "ORIGINAL ROOM",
  "DESIGN",
  "CATALOG PRODUCTS",
  "MATERIAL + STYLING",
  "LIGHTING + PHOTOGRAPHY",
] as const;

export interface V2RendererReference {
  imageNumber: number;
  kind: "original-room" | "selected-catalog-product";
  source: string;
  productId?: string;
  label: string;
}

export interface V2RedactedReferenceManifestEntry {
  imageNumber: number;
  kind: V2RendererReference["kind"];
  label: string;
}

export interface V2RendererCompilation {
  prompt: string;
  wordCount: number;
  references: V2RendererReference[];
  redactedReferenceManifest: V2RedactedReferenceManifestEntry[];
}

export interface V2RendererCompilerInput {
  plan: DesignDirectorPlan;
  originalRoomImage: string;
  eligibleCatalogCandidates: V2RendererCatalogCandidate[];
}

function sentence(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return /[.!?]$/.test(normalized) ? normalized : `${normalized}.`;
}

function humanList(values: string[]): string {
  if (values.length < 2) return values[0] ?? "";
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(", ")}, and ${values.at(-1)}`;
}

function countWords(value: string): number {
  return value.trim().split(/\s+/).filter(Boolean).length;
}

const IMPLEMENTATION_HARDWARE =
  /\b(?:adhesive\s+)?(?:cable|cord)\s*(?:raceways?|trays?|wraps?|ties?|clips?|channels?|covers?|sleeves?|grommets?)\b|\bsurge[- ]protector\s+(?:box|cover)\b|\bprinter ventilation\b|\bventilation (?:gap|clearance)\b/i;

function isImplementationHardware(value: string): boolean {
  const withoutHardwareLocation = value.replace(/\b(?:under|behind|beside)-desk\b/gi, "");
  return IMPLEMENTATION_HARDWARE.test(value) &&
    !/\b(?:desk|table|chair|credenza|cabinet|shelf|bookcase|bench|sofa|lamp|plant|tree|artwork|art|vessel|basket|rug|stool|ottoman|cart)\b/i.test(withoutHardwareLocation);
}

function visibleOperationalOutcome(value: string): string | null {
  if (/\b(?:cables?|cords?|surge[- ]protector)\b/i.test(value)) {
    return "Keep cables concealed";
  }
  if (/\bprinter\b/i.test(value) &&
    /\b(?:storage|store|organize|ventilat|cart|cabinet)\b/i.test(value)) {
    return "Keep printer and office supplies discreetly organized";
  }
  if (/\b(?:waste|trash)\b/i.test(value) &&
    /\b(?:storage|store|bin|conceal|organize)\b/i.test(value)) {
    return "keep waste discreetly contained";
  }
  return null;
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function conciseRequirement(value: string): string {
  return value
    .replace(/[.!?]+$/, "")
    .replace(/^(?:preserve|maintain|retain|keep|provide|allow|ensure)\s+/i, "")
    .trim();
}

function representedBy(value: string, otherDecisions: string): boolean {
  const normalized = conciseRequirement(value).toLowerCase();
  const decisions = otherDecisions
    .split(/[.!?]/)
    .map((decision) => conciseRequirement(decision).toLowerCase());
  return decisions.some((decision) => decision === normalized);
}

function compactFunctionalRequirement(value: string): string {
  return conciseRequirement(value);
}

function compactNegativeDirection(value: string): string {
  const directions = value.split(/(?<=[.!?])\s+/).filter(Boolean);
  const exclusions = directions.map((direction) => {
    const match = direction.match(
      /^(?:do not (?:add|install|hang)|avoid)\s+(.+?)(?:\s+because\b.*|,\s*which\b.*)?[.!?]*$/i,
    );
    return match?.[1]?.replace(/[.!?]+$/, "").trim() ?? null;
  });
  return exclusions.every((exclusion): exclusion is string => exclusion !== null)
    ? `Avoid: ${humanList(exclusions)}`
    : value;
}

function supportSentence(item: DesignDirectorPlan["supportingDesign"][number]): string {
  const object = item.item.replace(/[.!?]+$/, "");
  const placement = item.placementIntent.replace(/[,.!?]+$/, "").trim();
  if (IMPLEMENTATION_HARDWARE.test(placement)) return `Include ${object}.`;
  const primaryPlacement = placement
    .replace(/^(?:place|position|set)\s+(?:it\s+)?/i, "")
    .replace(/[,\s]+$/, "")
    .trim();
  if (/^replace\b/i.test(primaryPlacement)) {
    return `Use ${object} to ${primaryPlacement.toLowerCase()}.`;
  }
  if (/^tuck\b/i.test(primaryPlacement)) {
    return `Tuck ${object} ${primaryPlacement.replace(/^tuck\s+/i, "")}.`;
  }
  if (/^style\b/i.test(primaryPlacement)) {
    return `Style ${object} ${primaryPlacement.replace(/^style\s+/i, "")}.`;
  }
  return `Place ${object} ${primaryPlacement}.`;
}

function designParagraph(plan: DesignDirectorPlan): string {
  const clauses = [sentence(plan.designIntent)];
  if (plan.exactExistingObjectsToKeep.length > 0) {
    clauses.push(
      `Retain: ${humanList(plan.exactExistingObjectsToKeep.map((entry) => entry.object))}.`,
    );
  } else {
    clauses.push("Preserve required room function without freezing incidental movable objects.");
  }

  const operationalOutcomes: string[] = [];
  const representedDecisions = [
    ...plan.exactExistingObjectsToKeep.map((entry) => entry.object),
    ...plan.redesignExisting,
    ...plan.designMoves.map((move) => move.instruction),
  ].join(" ").toLowerCase();
  const functional = plan.functionalRequirements.flatMap((requirement) => {
    const outcome = visibleOperationalOutcome(requirement);
    if (outcome) {
      operationalOutcomes.push(outcome);
      return [];
    }
    if (representedBy(requirement, representedDecisions)) return [];
    return [compactFunctionalRequirement(requirement)];
  });
  if (functional.length > 0) {
    clauses.push(`Maintain ${humanList(functional)}.`);
  }

  const redesign = plan.redesignExisting.flatMap((instruction) => {
    const outcome = visibleOperationalOutcome(instruction);
    if (outcome) {
      operationalOutcomes.push(outcome);
      return [];
    }
    return [sentence(instruction)];
  });
  if (redesign.length > 0) {
    clauses.push(`Redesign (${plan.transformationLevel}): ${redesign.join(" ")}`);
  }
  if (operationalOutcomes.length > 0) {
    clauses.push(`${unique(operationalOutcomes).join("; ")}.`);
  }
  if (plan.designMoves.length > 0) {
    const prior = [...functional, ...redesign].join(" ").toLowerCase();
    const additionalMoves = plan.designMoves
      .map((move) => sentence(move.instruction).replace(/\.$/, ""))
      .filter((move) => !representedBy(move, prior));
    if (additionalMoves.length > 0) {
      clauses.push(`${additionalMoves.join("; ")}.`);
    }
  }

  const visibleSupport = plan.supportingDesign.filter((item) =>
    !isImplementationHardware(item.item));
  const hiddenSupport = plan.supportingDesign.filter((item) =>
    isImplementationHardware(item.item));
  if (visibleSupport.length > 0) {
    clauses.push(
      `Supporting composition: ${visibleSupport.map(supportSentence).join(" ")}`,
    );
  }
  const supportOutcomes = unique(plan.supportingDesign.flatMap((item) => {
    const outcome = visibleOperationalOutcome(
      `${item.item} ${item.placementIntent} ${item.designPurpose}`,
    );
    return outcome ? [outcome] : [];
  })).filter((outcome) => !operationalOutcomes.includes(outcome));
  if (supportOutcomes.length > 0) clauses.push(`${supportOutcomes.join("; ")}.`);
  if (hiddenSupport.length > 0) {
    const outcomes = unique(hiddenSupport.map((item) =>
      visibleOperationalOutcome(`${item.item} ${item.placementIntent} ${item.designPurpose}`) ??
      "Keep implementation details discreetly organized"))
      .filter((outcome) =>
        !operationalOutcomes.includes(outcome) && !supportOutcomes.includes(outcome));
    if (outcomes.length > 0) clauses.push(`${outcomes.join("; ")}.`);
  }
  const renderedDirections = [
    ...plan.redesignExisting,
    ...plan.designMoves.map((move) => move.instruction),
    plan.lightingDirection,
  ].join(" ").toLowerCase();
  if (plan.negativeDirection &&
    !representedBy(plan.negativeDirection, renderedDirections)) {
    clauses.push(sentence(compactNegativeDirection(plan.negativeDirection)));
  }
  return clauses.join(" ");
}

function selectedCandidates(
  plan: DesignDirectorPlan,
  candidates: V2RendererCatalogCandidate[],
): V2RendererCatalogCandidate[] {
  const byId = new Map(candidates.flatMap((candidate) =>
    candidate.id ? [[candidate.id, candidate] as const] : []));
  return plan.catalogSelections.map((selection) => {
    const candidate = byId.get(selection.productId);
    if (!candidate) {
      throw new Error(
        `V2 renderer compiler is missing selected catalog product ${selection.productId}`,
      );
    }
    const reference = candidate.primaryReferenceImage?.url ?? candidate.imageUrls?.[0];
    if (!reference) {
      throw new Error(
        `V2 renderer compiler is missing the selected product reference for ${candidate.name}`,
      );
    }
    return candidate;
  });
}

function rendererProductName(candidate: V2RendererCatalogCandidate): string {
  return candidate.name
    .replace(/\s+-\s+Threshold™?.*$/i, "")
    .replace(/\s+-\s+Project 62™?.*$/i, "")
    .trim();
}

function catalogParagraph(
  plan: DesignDirectorPlan,
  candidates: V2RendererCatalogCandidate[],
): string {
  if (candidates.length === 0) {
    return "No catalog references are selected; make no shoppable product substitutions.";
  }
  return candidates.map((candidate, index) => {
    const selection = plan.catalogSelections[index]!;
    return `Image ${index + 2}: exact ${rendererProductName(candidate)}; ${selection.placementIntent.replace(/[.!?]+$/, "")}.`;
  }).join(" ");
}

function materialParagraph(plan: DesignDirectorPlan): string {
  return `${sentence(plan.materialDirection)} ${sentence(plan.stylingDirection)}`;
}

function lightingParagraph(plan: DesignDirectorPlan): string {
  return `${sentence(plan.lightingDirection)} Render realistic contact shadows, scale, architecture, restrained contrast.`;
}

function rendererSourceText(plan: DesignDirectorPlan): string {
  return [
    plan.designIntent,
    ...plan.functionalRequirements,
    ...plan.exactExistingObjectsToKeep.map((entry) => entry.object),
    ...plan.redesignExisting,
    ...plan.designMoves.map((move) => move.instruction),
    ...plan.supportingDesign.flatMap((item) => [
      item.item,
      item.placementIntent,
      item.designPurpose,
    ]),
    plan.materialDirection,
    plan.stylingDirection,
    plan.lightingDirection,
    plan.negativeDirection ?? "",
  ].join(" ");
}

const FORBIDDEN_RENDERER_PROSE_TERMS = [
  "RoomProgram", "room program", "layoutPlan", "layout plan",
  "compositionPlan", "composition plan", "roleId", "requiredCategory",
  "foregroundGrounding", "verticalBalance", "compositionRichness",
  "scaleDistribution", "styleCounterbalance", "productId", "normalizedX",
  "normalizedWidth", "coordinate", "evidence", "objective conflict", "validation",
] as const;
const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i;
const MINIMUM_RENDERER_DETAIL = [
  "Maintain believable clearances and contact points so every retained and added object sits naturally in the original room.",
  "Keep material transitions, edges, reflections, and occlusion physically coherent with the unchanged perspective and available light.",
  "Render the redesign as one resolved, layered interior rather than a collage, with realistic scale and intentional negative space.",
] as const;

function assertSource(
  plan: DesignDirectorPlan,
  candidates: V2RendererCatalogCandidate[],
): void {
  const source = rendererSourceText(plan);
  if (UUID_PATTERN.test(source)) {
    throw new Error("V2 renderer source prose contains an internal UUID");
  }
  const forbidden = FORBIDDEN_RENDERER_PROSE_TERMS.find((term) =>
    source.toLowerCase().includes(term.toLowerCase()));
  if (forbidden) {
    throw new Error(`V2 renderer source prose contains forbidden metadata term: ${forbidden}`);
  }
  const selectedIds = new Set(plan.catalogSelections.map((item) => item.productId));
  const rejectedName = candidates
    .filter((candidate) => !candidate.id || !selectedIds.has(candidate.id))
    .map(rendererProductName)
    .find((name) => name && source.toLowerCase().includes(name.toLowerCase()));
  if (rejectedName) {
    throw new Error(`V2 renderer source prose names a rejected product: ${rejectedName}`);
  }
}

/** Diagnostic only: an over-budget draft must never be sent to the renderer. */
export class V2RendererPromptBudgetError extends Error {
  constructor(
    readonly wordCount: number,
    readonly draftPrompt: string,
  ) {
    super(`V2 renderer prompt must contain 200–325 words; compiler produced ${wordCount}`);
    this.name = "V2RendererPromptBudgetError";
  }
}

function assertPrompt(prompt: string): void {
  const wordCount = countWords(prompt);
  if (UUID_PATTERN.test(prompt)) {
    throw new Error("V2 renderer prompt contains an internal UUID");
  }
  const forbidden = FORBIDDEN_RENDERER_PROSE_TERMS.find((term) =>
    prompt.toLowerCase().includes(term.toLowerCase()));
  if (forbidden) {
    throw new Error(`V2 renderer prompt contains forbidden metadata term: ${forbidden}`);
  }
  if (wordCount < 200 || wordCount > 325) {
    throw new V2RendererPromptBudgetError(wordCount, prompt);
  }
}

function sections(plan: DesignDirectorPlan, selected: V2RendererCatalogCandidate[]): string[] {
  return [
    "ORIGINAL ROOM",
    "Match Image 1: camera, perspective, crop, openings, architecture exactly.",
    "",
    "DESIGN",
    designParagraph(plan),
    "",
    "CATALOG PRODUCTS",
    catalogParagraph(plan, selected),
    "",
    "MATERIAL + STYLING",
    materialParagraph(plan),
    "",
    "LIGHTING + PHOTOGRAPHY",
    lightingParagraph(plan),
  ];
}

export function buildV2RendererPrompt(
  plan: DesignDirectorPlan,
  eligibleCatalogCandidates: V2RendererCatalogCandidate[],
): string {
  assertSource(plan, eligibleCatalogCandidates);
  const selected = selectedCandidates(plan, eligibleCatalogCandidates);
  const promptSections = sections(plan, selected);
  let prompt = promptSections.join("\n");
  for (const detail of MINIMUM_RENDERER_DETAIL) {
    if (countWords(prompt) >= 200) break;
    promptSections[promptSections.length - 1] += ` ${detail}`;
    prompt = promptSections.join("\n");
  }
  assertPrompt(prompt);
  return prompt;
}

export function compileV2RendererInput(
  input: V2RendererCompilerInput,
): V2RendererCompilation {
  const selected = selectedCandidates(input.plan, input.eligibleCatalogCandidates);
  const references: V2RendererReference[] = [{
    imageNumber: 1,
    kind: "original-room",
    source: input.originalRoomImage,
    label: "Original room authority",
  }, ...selected.map((candidate, index) => ({
    imageNumber: index + 2,
    kind: "selected-catalog-product" as const,
    source: candidate.primaryReferenceImage?.url ?? candidate.imageUrls![0]!,
    productId: candidate.id,
    label: candidate.name,
  }))];
  const prompt = buildV2RendererPrompt(input.plan, input.eligibleCatalogCandidates);
  return {
    prompt,
    wordCount: countWords(prompt),
    references,
    redactedReferenceManifest: references.map((reference) => ({
      imageNumber: reference.imageNumber,
      kind: reference.kind,
      label: reference.label,
    })),
  };
}

export function logV2RendererReferenceManifest(
  compilation: V2RendererCompilation,
  log: V2RendererLogger,
): void {
  log.info({
    pipelineVersion: "v2",
    referenceManifest: compilation.redactedReferenceManifest,
    rendererPromptWordCount: compilation.wordCount,
  }, "Compiled Design Director V2 renderer input");
}