import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import { draftUserRendererBodies } from "./draftUserRendererBrief.js";
import type { CustomerDesignerBriefContext } from "./draftUserRendererBrief.js";
import {
  NORTH_NEIGHBOR_CAMERA, NORTH_NEIGHBOR_FRESH_GROUNDING, NORTH_NEIGHBOR_FRESH_LIGHTING,
  NORTH_NEIGHBOR_LIGHTING, NORTH_NEIGHBOR_PRODUCT_FIDELITY, NORTH_NEIGHBOR_STYLE,
} from "./northNeighborDesignerBrief.js";
import { productConfigurationNote } from "./draftSectionalConfiguration.js";
import {
  DRAFT_CONFIGURATION_WORD_LIMIT, CUSTOMER_CHANGE_PROMPT_WORD_LIMIT,
} from "./draftSectionalConfiguration.js";
import {
  catalogPlacement,
  compileV2VisualBrief,
  V2_ARCHITECTURE_LOCK,
  V2_OPERATIONAL_HARDWARE,
  V2_RENDERER_WORD_BUDGET,
  wordCount,
  type V2VisualBrief,
} from "./designDirectorRendererV2Brief.js";

export { V2_RENDERER_WORD_BUDGET } from "./designDirectorRendererV2Brief.js";

export interface V2RendererCatalogCandidate {
  id?: string;
  name: string;
  category: string;
  configurationVariant?: string;
  imageUrls?: string[];
  productSubcategory?: string | null;
  browseCategory?: string | null;
  browseSubcategory?: string | null;
  roomTypes?: readonly string[] | null;
  widthIn?: number | null;
  depthIn?: number | null;
  heightIn?: number | null;
  price?: number | null;
  shopUrl?: string | null;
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
  "ORIGINAL ROOM", "DESIGN", "CATALOG PRODUCTS",
  "MATERIAL + STYLING", "LIGHTING + PHOTOGRAPHY",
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
  semanticSummary: Omit<V2VisualBrief, "paragraphs">;
}

export interface V2RendererCompilerInput {
  plan: DesignDirectorPlan;
  originalRoomImage: string;
  eligibleCatalogCandidates: V2RendererCatalogCandidate[];
  rendererBehavior?: "standard" | "exact-clean";
  freshCatalogFurnishing?: boolean;
  /** Explicit versioned prompt for newly prepared automatic v2-fresh renders. */
  freshPromptPolicy?: "north-neighbor-v2";
  /** Recompile a previously frozen draft request without changing its old prompt bytes. */
  legacyDraftPrompt?: boolean;
  /** Isolated app-draft mode. Normal and archived compilations retain their 325-word contract. */
  draftUserInstructions?: { sectionalLocks: string[]; customerBrief?: CustomerDesignerBriefContext };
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
      throw new Error(`V2 renderer compiler is missing selected catalog product ${selection.productId}`);
    }
    if (!(candidate.primaryReferenceImage?.url ?? candidate.imageUrls?.[0])) {
      throw new Error(`V2 renderer compiler is missing the selected product reference for ${candidate.name}`);
    }
    return candidate;
  });
}

function rendererProductName(candidate: V2RendererCatalogCandidate): string {
  return candidate.name.replace(/\s+-\s+(?:Threshold|Project 62)™?.*$/i, "").trim();
}

function catalogParagraph(plan: DesignDirectorPlan, selected: V2RendererCatalogCandidate[]): string {
  if (!selected.length) return "No catalog products selected; add no shoppable substitutions.";
  const fidelity = "Match referenced proportions, materials, texture, finish and construction exactly.";
  const componentText = (index: number) =>
    `${plan.catalogSelections[index]?.role ?? ""} ${selected[index]?.name ?? ""}`;
  const base = plan.catalogSelections.findIndex((_, index) =>
    /\b(?:lamp\s+)?base\b/i.test(componentText(index)) &&
    !/\bshade\b/i.test(componentText(index)));
  const shade = plan.catalogSelections.findIndex((_, index) =>
    /\bshade\b/i.test(componentText(index)));
  const componentsAreCompatible = base >= 0 && shade >= 0 && base !== shade &&
    [base, shade].every((index) =>
      /\blamp|light/i.test(`${selected[index]?.category ?? ""} ${componentText(index)}`)) &&
    /\b(?:pair|fit|complete|base|lamp)\b/i.test(
      `${plan.catalogSelections[base]!.placementIntent} ${plan.catalogSelections[shade]!.placementIntent}`,
    );
  if (selected.length === 2 && base >= 0 && shade >= 0 && base !== shade &&
    componentsAreCompatible) {
    return [
      `Assemble Image ${base + 2}'s ${rendererProductName(selected[base]!)} with Image ${shade + 2}'s ${rendererProductName(selected[shade]!)} as one complete table lamp; match referenced proportions, materials, texture, finish and construction exactly.`,
      catalogPlacement(plan.catalogSelections[base]!.placementIntent, plan.supportingDesign, true)
        .replace(/^Place assembled lamp\b/i, "Place it"),
    ].join(" ");
  }
  return [
    fidelity,
    ...selected.map((candidate, index) =>
      `${rendererProductName(candidate)} (Image ${index + 2}): ${catalogPlacement(plan.catalogSelections[index]!.placementIntent, plan.supportingDesign, false)}`),
  ].join(" ");
}

/** Historical fresh-catalog prompt. Frozen drafts without the new policy must keep these bytes. */
function constrainedFreshRendererPlan(plan: DesignDirectorPlan): DesignDirectorPlan {
  return {
    ...plan,
    roomType: "room",
    transformationLevel: "moderate",
    designIntent: "Create a complete room furnished only with the exact selected catalog references.",
    functionalRequirements: [...plan.functionalRequirements],
    catalogSelections: plan.catalogSelections.map((selection) => ({ ...selection })),
    catalogDecisions: plan.catalogDecisions.map((decision) => ({
      ...decision,
      rationale: "Use only the exact selected catalog product reference.",
    })),
    supportingDesign: [],
    exactExistingObjectsToKeep: [],
    redesignExisting: [],
    designMoves: [],
    materialDirection:
      "Use the exact materials and finishes visible in selected product references. Preserve every fixed room finish unchanged.",
    lightingDirection:
      "Preserve the source lighting and natural illumination; do not alter fixed lighting or add infrastructure.",
    stylingDirection:
      "Use only exact selected catalog products. Add no non-catalog furniture, decor, accessories, or props.",
    negativeDirection:
      "Do not alter architecture, openings, flooring, walls, trim, or fixed finishes; add no unselected furnishings or decor.",
    wholeRoomAssessment: {
      status: "resolved",
      rationale: "Complete the room with the exact selected catalog products and no other movable items.",
      compositionAssessment:
        "Keep the source architecture intact and integrate selected products at realistic scale with clear circulation.",
    },
  };
}

function northNeighborFreshRendererPlan(plan: DesignDirectorPlan): DesignDirectorPlan {
  return {
    ...plan,
    designIntent: `Create a ${plan.roomType} around the selected catalog products.`,
    functionalRequirements: [],
    catalogSelections: plan.catalogSelections.map((selection) => ({ ...selection })),
    catalogDecisions: plan.catalogDecisions.map((decision) => ({
      ...decision, rationale: "Use only the exact selected catalog product reference.",
    })),
    supportingDesign: [],
    exactExistingObjectsToKeep: [],
    redesignExisting: [],
    designMoves: [],
    materialDirection: "Use warm wood, ivory and oatmeal linen or boucle, jute and softly patterned rugs, natural ceramics, aged brass or matte-black accents, greenery and layered textures.",
    lightingDirection: NORTH_NEIGHBOR_LIGHTING,
    stylingDirection: "Style with selected catalog products only.",
    negativeDirection: "",
    wholeRoomAssessment: {
      status: "resolved", rationale: "Use accepted catalog placements.",
      compositionAssessment: "Preserve clear circulation and the photographed room.",
    },
  };
}

function assertSafeFreshPlacements(plan: DesignDirectorPlan): void {
  const unsafe = /\b(?:repaint|wallpaper|demolish|reconstruct)\s+(?:the\s+)?(?:existing\s+)?(?:walls?|ceiling|trim|architecture|openings?)\b|\b(?:remove|clear)\s+(?:all|every|the)\s+(?:photographed|existing|movable)\s+(?:items?|furnishings?|furniture|decor)\b|\b(?:remove|replace)\s+(?:all|every|unselected)\b/i;
  for (const selection of plan.catalogSelections) {
    if (unsafe.test(selection.placementIntent)) {
      throw new Error("V2 fresh renderer rejected a placement that changes architecture or removes items beyond the accepted selection");
    }
  }
}

function freshCatalogParagraph(plan: DesignDirectorPlan, selected: V2RendererCatalogCandidate[]): string {
  if (selected.length === 0) {
    throw new Error("Fresh-catalog renderer requires at least one selected verified catalog product");
  }
  return [
    "Match each referenced product's exact silhouette, proportions, scale, construction, materials, color, texture and finish.",
    ...selected.map((candidate, index) =>
      `Image ${index + 2}, ${rendererProductName(candidate)}: ${plan.catalogSelections[index]!.placementIntent}`),
  ].join(" ");
}

function northNeighborFreshCatalogParagraph(plan: DesignDirectorPlan, selected: V2RendererCatalogCandidate[]): string {
  if (selected.length === 0) {
    throw new Error("Fresh-catalog renderer requires at least one selected verified catalog product");
  }
  const dimensions = (candidate: V2RendererCatalogCandidate) => {
    const values = [["width", candidate.widthIn], ["depth", candidate.depthIn], ["height", candidate.heightIn]]
      .flatMap(([label, value]) => typeof value === "number" && Number.isFinite(value) && value > 0
        ? [`${label} ${value}`] : []);
    return values.length ? ` Catalog size in inches: ${values.join(", ")}.` : " Catalog dimensions unavailable; preserve Image proportions.";
  };
  return [
    "Match selected product proportions, construction, materials, color, texture and finish exactly.",
    ...selected.map((candidate, index) =>
      `Image ${index + 2}, ${rendererProductName(candidate)}: ${plan.catalogSelections[index]!.placementIntent}.${dimensions(candidate)} ${productConfigurationNote(candidate)}`),
  ].join(" ");
}

const FORBIDDEN_RENDERER_PROSE_TERMS = [
  "RoomProgram", "room program", "layoutPlan", "layout plan", "compositionPlan",
  "composition plan", "roleId", "requiredCategory", "foregroundGrounding",
  "verticalBalance", "compositionRichness", "scaleDistribution", "styleCounterbalance",
  "productId", "normalizedX", "normalizedWidth", "evidence",
  "objective conflict", "validation", "transformationLevel", "designPurpose",
  "wholeRoomAssessment", "catalogDecisions",
] as const;
const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i;
const COORDINATE_METADATA_PATTERN = /\bcoordinates?\b/i;

function containsForbiddenTerm(text: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\b`, "i").test(text);
}

function assertCleanProse(text: string, label: string): void {
  if (UUID_PATTERN.test(text)) throw new Error(`V2 renderer ${label} contains an internal UUID`);
  if (/\bhttps?:\/\/|\bdata:image\//i.test(text)) throw new Error(`V2 renderer ${label} contains a source URL`);
  const term = FORBIDDEN_RENDERER_PROSE_TERMS.find((word) => containsForbiddenTerm(text, word));
  if (term) throw new Error(`V2 renderer ${label} contains forbidden metadata term: ${term}`);
  if (COORDINATE_METADATA_PATTERN.test(text)) {
    throw new Error(`V2 renderer ${label} contains forbidden metadata term: coordinate`);
  }
}

function assertSource(plan: DesignDirectorPlan, candidates: V2RendererCatalogCandidate[]): void {
  const source = [
    plan.designIntent, ...plan.functionalRequirements,
    ...plan.exactExistingObjectsToKeep.map((entry) => entry.object),
    ...plan.redesignExisting, ...plan.designMoves.map((move) => move.instruction),
    ...plan.supportingDesign.flatMap((item) => [item.item, item.placementIntent, item.designPurpose]),
    ...plan.catalogSelections.flatMap((item) => [item.role, item.placementIntent]),
    plan.materialDirection, plan.stylingDirection, plan.lightingDirection, plan.negativeDirection ?? "",
  ].join(" ");
  assertCleanProse(source, "source prose");
  const selected = new Set(plan.catalogSelections.map((item) => item.productId));
  const rejected = candidates.filter((item) => !item.id || !selected.has(item.id))
    .map(rendererProductName).find((name) => name && source.toLowerCase().includes(name.toLowerCase()));
  if (rejected) throw new Error(`V2 renderer source prose names a rejected product: ${rejected}`);
}

/** Diagnostic only: mandatory instructions can never be truncated to fit. */
export class V2RendererPromptBudgetError extends Error {
  constructor(
    readonly wordCount: number,
    readonly draftPrompt: string,
    readonly sectionWordCounts: Record<string, number>,
  ) {
    super(`V2 renderer prompt targets 220–300 words with a hard maximum of 325 words; compiler produced ${wordCount}`);
    this.name = "V2RendererPromptBudgetError";
  }
}

function compilePrompt(
  plan: DesignDirectorPlan,
  candidates: V2RendererCatalogCandidate[],
  rendererBehavior: "standard" | "exact-clean" = "standard",
  freshCatalogFurnishing = false,
  draftUserInstructions?: { sectionalLocks: string[]; customerBrief?: CustomerDesignerBriefContext },
  freshPromptPolicy?: "north-neighbor-v2",
  legacyDraftPrompt = false,
): { prompt: string; semanticSummary: V2RendererCompilation["semanticSummary"] } {
  assertSource(plan, candidates);
  const selected = selectedCandidates(plan, candidates);
  if (freshCatalogFurnishing && selected.length === 0) {
    throw new Error("Fresh-catalog renderer requires at least one selected verified catalog product");
  }
  const useNorthNeighborFresh = freshCatalogFurnishing && freshPromptPolicy === "north-neighbor-v2";
  if (useNorthNeighborFresh) assertSafeFreshPlacements(plan);
  const renderPlan = useNorthNeighborFresh ? northNeighborFreshRendererPlan(plan)
    : freshCatalogFurnishing ? constrainedFreshRendererPlan(plan) : plan;
  const catalog = freshCatalogFurnishing
    ? useNorthNeighborFresh ? northNeighborFreshCatalogParagraph(plan, selected) : freshCatalogParagraph(plan, selected)
    : catalogParagraph(plan, selected);
  const brief = compileV2VisualBrief(renderPlan, catalog,
    selected.some((candidate) => /\blamp\b/i.test(candidate.category)),
    V2_RENDERER_SECTION_HEADINGS, rendererBehavior);
  const freshAuthority = [
    "Image 1 alone controls camera pose, crop, lens perspective and fixed geometry. Keep window/door frames, arch crowns, vents, fan and ceiling-wall junctions at identical frame positions and proportions; do not reframe, zoom, raise the viewpoint or resize openings. Catalog images control products only, never room geometry.",
    "Remove every photographed movable furnishing and decor item; preserve none and do not match their colors or styles.",
  ].join(" ");
  const northNeighborAuthority =
    `Image 1 fixes camera, framing, perspective, windows, doors, ceiling, walls and fixed architecture; preserve them. ${NORTH_NEIGHBOR_CAMERA} Relight the whole scene. Replace only planned movable items; keep every other photographed item's identity, position and scale. Add selected products only. ${NORTH_NEIGHBOR_PRODUCT_FIDELITY}`;
  const freshCatalogOnly =
    "Add only the exact selected catalog products; no unselected furnishings, decor, fillers or substitutes.";
  if (draftUserInstructions && !freshCatalogFurnishing)
    throw new Error("User-authored draft instructions require fresh catalog furnishing");
  const bodies = draftUserInstructions
    ? draftUserRendererBodies(plan, selected, draftUserInstructions.sectionalLocks, draftUserInstructions.customerBrief)
    : useNorthNeighborFresh
    ? [
      northNeighborAuthority,
      "Use accepted placements and selected products only; no substitutes. Keep circulation clear.",
      northNeighborFreshCatalogParagraph(plan, selected),
      `${NORTH_NEIGHBOR_STYLE} ${NORTH_NEIGHBOR_FRESH_GROUNDING}`,
      NORTH_NEIGHBOR_FRESH_LIGHTING,
    ]
    : [
    freshCatalogFurnishing ? `${V2_ARCHITECTURE_LOCK} ${freshAuthority}` : V2_ARCHITECTURE_LOCK,
    freshCatalogFurnishing ? `${brief.paragraphs.design} ${freshCatalogOnly}` : brief.paragraphs.design,
    catalog,
    brief.paragraphs.materials, brief.paragraphs.lighting];
  const prompt = V2_RENDERER_SECTION_HEADINGS
    .map((heading, index) => `${heading}\n${bodies[index]}`).join("\n\n");
  assertCleanProse(prompt, "prompt");
  if (new RegExp(V2_OPERATIONAL_HARDWARE.source, "i").test(prompt)) {
    throw new Error("V2 renderer prompt contains operational implementation hardware");
  }
  const maximum = draftUserInstructions?.customerBrief
    ? CUSTOMER_CHANGE_PROMPT_WORD_LIMIT
    : draftUserInstructions || legacyDraftPrompt ? DRAFT_CONFIGURATION_WORD_LIMIT
    : useNorthNeighborFresh ? 560 : V2_RENDERER_WORD_BUDGET.hardMaximum;
  if (wordCount(prompt) > maximum && draftUserInstructions) {
    throw new Error(`Draft prompt compiled to ${wordCount(prompt)} words; maximum ${maximum}. No instructions were truncated. Shorten Direction or placement notes explicitly; catalog configuration and room/camera locks are retained.`);
  }
  if (wordCount(prompt) > maximum) {
    throw new V2RendererPromptBudgetError(
      wordCount(prompt),
      prompt,
      Object.fromEntries(V2_RENDERER_SECTION_HEADINGS.map((heading, index) => [
        heading,
        wordCount(bodies[index] ?? ""),
      ])),
    );
  }
  const { paragraphs: _, ...semanticSummary } = brief;
  return { prompt, semanticSummary };
}

export function buildV2RendererPrompt(
  plan: DesignDirectorPlan,
  eligibleCatalogCandidates: V2RendererCatalogCandidate[],
  options: { freshCatalogFurnishing?: boolean; freshPromptPolicy?: "north-neighbor-v2" } = {},
): string {
  return compilePrompt(
    plan,
    eligibleCatalogCandidates,
    "standard",
    options.freshCatalogFurnishing === true,
    undefined,
    options.freshPromptPolicy,
  ).prompt;
}

export function compileV2RendererInput(input: V2RendererCompilerInput): V2RendererCompilation {
  const selected = selectedCandidates(input.plan, input.eligibleCatalogCandidates);
  const references: V2RendererReference[] = [{
    imageNumber: 1, kind: "original-room", source: input.originalRoomImage, label: "Original room authority",
  }, ...selected.map((candidate, index) => ({
    imageNumber: index + 2, kind: "selected-catalog-product" as const,
    source: candidate.primaryReferenceImage?.url ?? candidate.imageUrls![0]!,
    productId: candidate.id, label: candidate.name,
  }))];
  const { prompt, semanticSummary } = compilePrompt(
    input.plan,
    input.eligibleCatalogCandidates,
    input.rendererBehavior,
    input.freshCatalogFurnishing === true,
    input.draftUserInstructions,
    input.freshPromptPolicy,
    input.legacyDraftPrompt,
  );
  return {
    prompt, wordCount: wordCount(prompt), references, semanticSummary,
    redactedReferenceManifest: references.map(({ imageNumber, kind, label }) => ({ imageNumber, kind, label })),
  };
}

export function logV2RendererReferenceManifest(compilation: V2RendererCompilation, log: V2RendererLogger): void {
  log.info({
    pipelineVersion: "v2", referenceManifest: compilation.redactedReferenceManifest,
    rendererPromptWordCount: compilation.wordCount,
  }, "Compiled Design Director V2 renderer input");
}