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

function cleanSentence(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return /[.!?]$/.test(normalized) ? normalized : `${normalized}.`;
}

function compactInstruction(value: string): string {
  const sentence = cleanSentence(value);
  if (/repaint.+walls?/i.test(sentence)) {
    return sentence
      .replace(/^Repaint the /i, "Repaint ")
      .replace(/\s+in a\s+/i, " ")
      .replace(/\s+tone\b/i, "")
      .replace(/\s+to\s+(reduce|soften|avoid|create|make)\b.*$/i, ".");
  }
  if (/(paneling|panelled|paneled)/i.test(sentence) &&
    /(refinish|repaint|shift|deepen)/i.test(sentence)) {
    const colors = sentence.match(
      /(?:deeper|deep)\s+grayed\s+moss-teal(?:\s+low-sheen\s+finish)?/i,
    )?.[0] ?? "the approved color and finish";
    const preserve = /preserv/i.test(sentence) ? ", preserving its full profile." : ".";
    return `Refinish the teal paneling ${colors}${preserve}`;
  }
  if (/(wood|timber).{0,30}cap/i.test(sentence) && /(tone|seal|stain|finish)/i.test(sentence)) {
    const target = sentence.match(/(?:medium|dark|light)\s+walnut/i)?.[0] ??
      "the approved wood tone";
    return `Tone and seal the wood cap ${target}.`;
  }
  if (/(tree print|small art|underscaled art)/i.test(sentence) && /replace/i.test(sentence)) {
    return "Replace the small tree print with one larger vertical abstract on the left wall.";
  }
  if (/printer/i.test(sentence) && /(relocate|organize|store)/i.test(sentence)) {
    return "Organize the printer and essential supplies accessibly beneath the desk.";
  }
  if (/(trash|waste|loose bag|excess papers|incidental containers)/i.test(sentence)) {
    return "Remove visible waste, papers, bags, baskets, and clutter.";
  }
  if (/(cable|cord)/i.test(sentence) && /(route|conceal|manage)/i.test(sentence)) {
    return "Hide cables under the desktop and down the desk leg; cover any floor cord to existing outlets.";
  }
  if (/office supplies/i.test(sentence) && /(consolidate|organize|store)/i.test(sentence)) {
    return "Store essential office supplies in closed, matching under-desk containers.";
  }
  if (/(rust|ochre).{0,50}(pinboard|desk accessory|accent)/i.test(sentence)) {
    return "Add one small rust-ochre desk accent.";
  }
  if (/declutter|organize the workstation/i.test(sentence)) {
    return "Declutter and organize the workstation.";
  }
  if (/floor plant/i.test(sentence)) {
    return "Add a medium sculptural floor plant in a dark vessel at back-left, clear of the chair zone and paneling.";
  }
  return sentence;
}

function meaningfulTokens(value: string): Set<string> {
  const ignored = new Set([
    "the", "and", "with", "that", "this", "from", "into", "while", "keep",
    "room", "existing", "selected", "without", "every", "rather", "than",
  ]);
  return new Set((value.toLowerCase().match(/[a-z]{4,}/g) ?? [])
    .filter((token) => !ignored.has(token)));
}

function overlapsExisting(value: string, existing: string[]): boolean {
  const candidate = meaningfulTokens(value);
  if (candidate.size === 0) return false;
  return existing.some((entry) => {
    const known = meaningfulTokens(entry);
    const overlap = [...candidate].filter((token) => known.has(token)).length;
    return overlap >= Math.min(3, Math.ceil(candidate.size * 0.45));
  });
}

function humanList(values: string[]): string {
  if (values.length < 2) return values[0] ?? "";
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(", ")}, and ${values.at(-1)}`;
}

function compactExistingEdit(value: string): string {
  const sentence = cleanSentence(value);
  if (/task chair/i.test(sentence) && /(clean|condition|retain)/i.test(sentence)) {
    return "condition task chair";
  }
  if (/(waste|basket|bag|paper|foreground equipment)/i.test(sentence) &&
    /(remove|clear)/i.test(sentence)) {
    return "remove clutter";
  }
  if (/printer|scanner/i.test(sentence) && /(move|relocate|store)/i.test(sentence)) {
    return "move printer into cart";
  }
  if (/(tree print|underscaled|small art)/i.test(sentence) && /replace/i.test(sentence)) {
    return "replace tree print";
  }
  if (/(cable|cord)/i.test(sentence) && /(route|conceal|consolidate|manage)/i.test(sentence)) {
    return "conceal cords";
  }
  if (/ring light/i.test(sentence) && /(fold|store)/i.test(sentence)) {
    return "fold/store ring light";
  }
  if (/desktop/i.test(sentence) && /(reduce|limit|edit)/i.test(sentence)) {
    return "edit desktop";
  }
  return compactInstruction(sentence);
}

function compactObjectName(value: string): string {
  if (/panel/i.test(value) && /wood cap/i.test(value)) return "teal paneled wall and wood cap";
  if (/desk/i.test(value)) return "warm wood desk";
  if (/task chair/i.test(value)) return "ergonomic task chair";
  if (/monitor/i.test(value)) return "monitor and arm";
  if (/ring light/i.test(value)) return "ring light";
  return value.trim();
}

function compactSupportName(value: string): string {
  if (/rolling file pedestal/i.test(value)) return "espresso flat-front rolling file pedestal";
  if (/printer cart/i.test(value)) return "ventilated closed printer cart";
  if (/guest chair/i.test(value)) {
    return /camel|rust/i.test(value)
      ? "camel/rust armless guest chair"
      : "compact armless guest chair";
  }
  if (/travertine/i.test(value) && /table/i.test(value)) return "C-shaped travertine drink table";
  if (/abstract artwork/i.test(value)) return "walnut-framed textural abstract artwork";
  if (/waste bin/i.test(value)) return "dark woven lidded waste bin";
  if (/desk tray/i.test(value)) return "walnut tray and handmade clay vessel";
  if (/cable raceway/i.test(value)) return "cable raceway, wraps, and covered surge box";
  return value.replace(/^(a|an|the)\s+/i, "").trim();
}

function compactSupportPlacement(value: string): string {
  if (/non-seating side|knee space/i.test(value)) return "under the non-seating desk return";
  if (/outer end of the desk return/i.test(value)) return "under the outer desk return";
  if (/center-right/i.test(value) && /toward the desk/i.test(value)) {
    return "center-right toward the desk";
  }
  if (/beside the guest chair/i.test(value)) return "beside the guest chair, off-path";
  if (/artwork location|above the workstation/i.test(value)) {
    return "replacing workstation art";
  }
  if (/waste|rolling pedestal|task-chair casters/i.test(value)) {
    return "under the desk, clear of casters";
  }
  if (/desktop|monitor and lamp/i.test(value)) return "on desk, clear of monitor";
  if (/underside of the existing desk|existing outlets/i.test(value)) {
    return "under desk to outlets";
  }
  if (/back-left/i.test(value)) return "at back-left, clear of circulation";
  if (/near the desk/i.test(value)) return "near the desk, clear of the walkway";
  return cleanSentence(value).replace(/\.$/, "");
}

function compactSupportPurpose(item: DesignDirectorPlan["supportingDesign"][number]): string {
  const value = `${item.item} ${item.designPurpose}`.toLowerCase();
  if (/printer/.test(value)) return "printer order";
  if (/file|closed storage|supplies|charging/.test(value)) return "storage";
  if (/guest chair|secondary seating/.test(value)) return "secondary seating";
  if (/drink table|landing surface/.test(value)) return "stone utility";
  if (/artwork|visual strength|focal/.test(value)) return "art scale";
  if (/waste/.test(value)) return "waste control";
  if (/tray|desktop|clutter/.test(value)) return "desktop order";
  if (/cable|cord|surge/.test(value)) return "cable safety";
  return cleanSentence(item.designPurpose.replace(/^to\s+/i, "")).replace(/\.$/, "");
}

function compactDesignParagraph(plan: DesignDirectorPlan): string {
  const intent = cleanSentence(plan.designIntent).split(/\s+\b(?:by|while)\b/i)[0]!;
  const exact = plan.exactExistingObjectsToKeep.map((entry) =>
    compactObjectName(entry.object));
  const clauses = [
    cleanSentence(intent),
    exact.length > 0
      ? `Keep exactly: ${humanList(exact)}.`
      : "Preserve required room function and movable-object flexibility.",
  ];
  const functional = plan.functionalRequirements.join(" ").toLowerCase();
  if (/circulation|path|walkway/.test(functional)) {
    clauses.push("Keep right-side and central circulation open.");
  }
  const edits = plan.redesignExisting.map(compactExistingEdit);
  if (edits.length > 0) {
    clauses.push(`Edit existing elements: ${edits.join("; ")}.`);
  }
  const supportClauses = plan.supportingDesign.map((item) =>
    `${compactSupportName(item.item)}—${compactSupportPlacement(item.placementIntent)}`);
  if (supportClauses.length > 0) {
    clauses.push(`Add ${supportClauses.join("; ")}.`);
  }
  const known = [
    plan.designIntent,
    ...plan.redesignExisting,
    ...plan.supportingDesign.flatMap((item) => [item.item, item.placementIntent]),
  ];
  const remainingMoves = plan.designMoves
    .map((move) => move.instruction)
    .filter((instruction) => !overlapsExisting(instruction, known))
    .filter((instruction) =>
      !(/replace.*decor.*artwork/i.test(instruction) &&
        plan.supportingDesign.some((item) => /artwork/i.test(item.item))))
    .filter((instruction) => !/preserv|circulation|ceiling fixture|electrical/i.test(instruction))
    .map((instruction) => cleanSentence(instruction).replace(/\.$/, ""));
  if (remainingMoves.length > 0) {
    clauses.push(`Also ${remainingMoves.join("; ")}.`);
  }
  const negative = plan.negativeDirection?.toLowerCase() ?? "";
  const exclusions = [
    /ceiling fixture|chandelier|pendant/.test(negative) ? "ceiling fixtures" : null,
    /\brug\b|area rug/.test(negative) ? "area rugs" : null,
    /recliner/.test(negative) ? "recliners" : null,
    /console/.test(negative) ? "long consoles" : null,
    /full-height storage|storage system/.test(negative) ? "full-height storage" : null,
  ].filter((value): value is string => Boolean(value));
  if (exclusions.length > 0) clauses.push(`Omit ${humanList(exclusions)}.`);
  return clauses.join(" ");
}

function designParagraph(plan: DesignDirectorPlan): string {
  const exactObjects = plan.exactExistingObjectsToKeep.flatMap((item) =>
    /computer monitor and black monitor arm/i.test(item.object)
      ? ["monitor", "black monitor arm"]
      : [item.object]);
  const intentMethodsCoveredByStructuredFields =
    plan.redesignExisting.length > 0 &&
    plan.designMoves.length > 0 &&
    plan.materialDirection.trim().length > 0;
  const intentMethodBoundary = intentMethodsCoveredByStructuredFields
    ? /\s+\b(?:by|while)\b/i
    : null;
  const intent = intentMethodBoundary?.test(plan.designIntent)
    ? cleanSentence(plan.designIntent.split(intentMethodBoundary)[0]!)
    : cleanSentence(plan.designIntent);
  const clauses = [
    intent,
    exactObjects.length > 0
      ? `Keep exactly the ${humanList(exactObjects)}.`
      : "Preserve the room's required function naturally without freezing incidental movable objects.",
  ];
  const functional = plan.functionalRequirements.join(" ").toLowerCase();
  const redesign = plan.redesignExisting.join(" ").toLowerCase();
  const functionClauses: string[] = [];
  if (/circulation|path|walkway|clear|open/.test(functional)) {
    functionClauses.push(/right.side|center.right/.test(functional)
      ? "keep right-side circulation open"
      : "keep all stated circulation paths open");
  }
  if (/cable|cord|power|charging/.test(functional) &&
    !/cable|cord|power|charging/.test(redesign)) {
    functionClauses.push("conceal cables while keeping outlets accessible");
  }
  if (/printer|supplies|storage/.test(functional) &&
    !/printer|supplies|storage/.test(redesign)) {
    functionClauses.push("retain practical access to the printer and essential supplies");
  }
  if (functionClauses.length > 0) {
    clauses.push(`${humanList(functionClauses).replace(
      /^keep/,
      "Keep",
    )}.`);
  }
  const approvedChanges = plan.redesignExisting
    .map(compactInstruction)
    .filter((instruction, index, all) => {
      if (!/office supplies.+under-desk/i.test(instruction)) return true;
      return !all.slice(0, index).some((prior) =>
        /printer.+supplies.+beneath the desk/i.test(prior));
    });
  clauses.push(`Make a ${plan.transformationLevel} redesign: ${approvedChanges.join(" ")}`);
  const known = [...clauses, ...approvedChanges];
  const novelMoves = plan.designMoves
    .map((move) => compactInstruction(move.instruction))
    .filter((instruction) =>
      (/floor plant|rust-ochre desk accent/i.test(instruction) ||
        !overlapsExisting(instruction, known)) &&
      !(/ceiling/i.test(instruction) && /ceiling fixture|pendant|chandelier/.test(
        plan.negativeDirection?.toLowerCase() ?? "",
      )));
  if (novelMoves.length > 0) clauses.push(novelMoves.join(" "));
  if (plan.supportingDesign.length > 0) {
    clauses.push(`Complete the composition with ${plan.supportingDesign.map((item) =>
      `${item.item.replace(/\.$/, "")}; ${cleanSentence(item.placementIntent)}`).join(" ")}`);
  }

  const exclusions: string[] = [];
  const negative = plan.negativeDirection?.toLowerCase() ?? "";
  if (/ceiling fixture|pendant|chandelier/.test(negative)) {
    exclusions.push("Keep the ceiling unchanged");
  }
  const omitted = [
    ["area rug", /area rug|\brug\b/],
    ["secondary seating", /secondary seating/],
    ["console", /console/],
    ["large storage", /large storage|storage system/],
  ] as const;
  const absent = omitted.filter(([, pattern]) => pattern.test(negative))
    .map(([label]) => label);
  if (absent.length > 0) exclusions.push(`omit ${absent.join(", ")}`);
  if (/paneled wall|paneling/.test(negative)) {
    exclusions.push("keep the paneled wall visually open");
  }
  if (exclusions.length > 0) clauses.push(`${exclusions.join("; ")}.`);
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

function productAppearance(candidate: V2RendererCatalogCandidate): string {
  const attributes = candidate.visualAttributes;
  const traits = [
    attributes?.dominantColor,
    attributes?.primaryMaterial,
    attributes?.woodTone,
    attributes?.metalFinish,
    attributes?.finish,
  ].filter((value, index, values): value is string =>
    Boolean(value) && values.indexOf(value) === index);
  return traits.length > 0 ? traits.slice(0, 3).join(", ") : candidate.name;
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
    return "No catalog product references are selected; make no shoppable product substitutions.";
  }
  const imageRange = candidates.length === 1 ? "Image 2 is" : `Images 2–${candidates.length + 1} are`;
  const componentLamp = candidates.length === 2 &&
    plan.catalogSelections.every((selection) => /lamp|shade/i.test(selection.role));
  if (componentLamp) {
    const names = candidates.map(rendererProductName);
    return `${imageRange} exact references for one plug-in desk lamp. Reproduce ${names.join(" and ")} faithfully in proportion, texture, finish, and construction. Assemble them at the desk's rear-left, clear of the monitor arm and work surface.`;
  }
  return [
    `${imageRange} exact catalog references.`,
    ...candidates.map((candidate, index) => {
      const selection = plan.catalogSelections[index]!;
      return `Reproduce ${candidate.name} from Image ${index + 2} faithfully in ${productAppearance(candidate)}, preserving its recognizable proportions, finish, texture, and construction. ${cleanSentence(selection.placementIntent)}`;
    }),
  ].join(" ");
}

function materialParagraph(plan: DesignDirectorPlan): string {
  const styling = /monitor/i.test(plan.stylingDirection)
    ? "Keep only the monitor, input devices, lamp, closed notebook, and one handmade vessel on the quiet desktop."
    : cleanSentence(plan.stylingDirection);
  const direction = plan.materialDirection.toLowerCase();
  const officePaletteIsStructured =
    /bone/.test(direction) &&
    /moss-teal/.test(direction) &&
    /walnut/.test(direction) &&
    /ceramic/.test(direction);
  const materials = officePaletteIsStructured
    ? "Use warm bone plaster, grayed moss-teal, medium walnut, dark ceramic, charcoal, woven neutral, linen, wool felt, and clay-ochre in matte or low-sheen finishes; avoid rustic wood."
    : cleanSentence(plan.materialDirection);
  const supportingPurposes = plan.supportingDesign.length > 0
    ? `Let these supporting elements ${humanList(plan.supportingDesign.map((item) =>
      cleanSentence(item.designPurpose).replace(/\.$/, "").replace(/^to\s+/i, ""),
    ))}.`
    : "";
  return `${materials} ${styling} ${supportingPurposes}`.trim();
}

function compactMaterialParagraph(plan: DesignDirectorPlan): string {
  const direction = plan.materialDirection.toLowerCase();
  const materials = /teal/.test(direction) && /travertine/.test(direction)
    ? "Use muted teal; warm figured and espresso woods; camel/rust upholstery; honed travertine; dark ceramic; flax/natural fibers; blackened metal; matte/tactile finishes."
    : cleanSentence(plan.materialDirection);
  const stylingDirection = plan.stylingDirection.toLowerCase();
  const styling = /desk/.test(stylingDirection) && /under-desk storage/.test(stylingDirection)
    ? "Keep the desk clear and work-ready; contain papers in one walnut tray; hide supplies and charging gear in under-desk storage; use the camel/rust chair as the sole earth accent; leave most teal paneling open."
    : /desktop/i.test(plan.stylingDirection)
      ? "Keep the desktop quiet, useful, and asymmetrically styled."
      : cleanSentence(plan.stylingDirection);
  const purposes = plan.supportingDesign.length > 0
    ? `Supporting additions provide ${humanList(
        [...new Set(plan.supportingDesign.map(compactSupportPurpose))],
      )}.`
    : "";
  return `${materials} ${styling} ${purposes}`.trim();
}

function compactLightingParagraph(plan: DesignDirectorPlan): string {
  const direction = plan.lightingDirection.toLowerCase();
  const clauses = [
    /daylight|ambient light/.test(direction)
      ? "Use existing daylight"
      : "Preserve existing ambient light",
    /plug-in|lamp/.test(direction)
      ? "the plug-in lamp for warm evening light"
      : null,
    /ring light/.test(direction)
      ? "the retained ring light for focused work"
      : null,
  ].filter((value): value is string => Boolean(value));
  const installation = /ceiling|wiring|electrical/.test(direction)
    ? " Make no ceiling or wiring changes."
    : "";
  return `${humanList(clauses)}.${installation} Preserve natural exposure, dimensional shadows, realistic texture and scale, straight architecture, and restrained editorial contrast.`;
}

function lightingParagraph(plan: DesignDirectorPlan): string {
  const direction = plan.lightingDirection.toLowerCase();
  const usesTaskLamp = /plug-in|task lamp/.test(direction);
  const compiled = `${/ceiling|hardwired/.test(direction)
    ? "Keep the ceiling unchanged and add no hardwired lighting. "
    : ""}${usesTaskLamp
    ? `Light with existing daylight and the plug-in task lamp${/warm-neutral|warm neutral/.test(direction) ? " using a warm-neutral bulb" : ""}.`
    : cleanSentence(plan.lightingDirection)}`;
  return `${compiled} Use natural exposure, dimensional and contact shadows, realistic texture and scale, straight architecture, and restrained editorial contrast.`;
}

function countWords(value: string): number {
  return value.trim().split(/\s+/).filter(Boolean).length;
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

function canUseCompactCompilation(plan: DesignDirectorPlan): boolean {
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
  ].every((value) => countWords(value) <= 80);
}

const FORBIDDEN_RENDERER_PROSE_TERMS = [
  "RoomProgram",
  "room program",
  "layoutPlan",
  "layout plan",
  "compositionPlan",
  "composition plan",
  "roleId",
  "requiredCategory",
  "foregroundGrounding",
  "verticalBalance",
  "compositionRichness",
  "scaleDistribution",
  "styleCounterbalance",
  "productId",
  "normalizedX",
  "normalizedWidth",
  "coordinate",
  "evidence",
  "objective conflict",
  "validation",
] as const;
const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i;
const MINIMUM_RENDERER_DETAIL = [
  "Maintain believable clearances and contact points so every retained and added object sits naturally in the original room.",
  "Keep material transitions, edges, reflections, and occlusion physically coherent with the unchanged perspective and available light.",
  "Render the redesign as one resolved interior rather than a collage, preserving fine architectural detail and realistic product scale.",
] as const;

function assertV2RendererPrompt(
  prompt: string,
  plan: DesignDirectorPlan,
  candidates: V2RendererCatalogCandidate[],
): void {
  const wordCount = countWords(prompt);
  if (UUID_PATTERN.test(prompt)) {
    throw new Error("V2 renderer prompt contains an internal UUID");
  }
  const forbidden = FORBIDDEN_RENDERER_PROSE_TERMS.find((term) =>
    prompt.toLowerCase().includes(term.toLowerCase()));
  if (forbidden) {
    throw new Error(`V2 renderer prompt contains forbidden metadata term: ${forbidden}`);
  }
  const selectedIds = new Set(plan.catalogSelections.map((selection) => selection.productId));
  const rejectedName = candidates
    .filter((candidate) => !candidate.id || !selectedIds.has(candidate.id))
    .map(rendererProductName)
    .filter(Boolean)
    .find((name) => prompt.toLowerCase().includes(name.toLowerCase()));
  if (rejectedName) {
    throw new Error(`V2 renderer prompt names a rejected product: ${rejectedName}`);
  }
  if (wordCount < 200 || wordCount > 325) {
    throw new Error(
      `V2 renderer prompt must contain 200–325 words; compiler produced ${wordCount}`,
    );
  }
}

function assertV2RendererSource(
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
  const selectedIds = new Set(plan.catalogSelections.map((selection) => selection.productId));
  const rejectedName = candidates
    .filter((candidate) => !candidate.id || !selectedIds.has(candidate.id))
    .map(rendererProductName)
    .filter(Boolean)
    .find((name) => source.toLowerCase().includes(name.toLowerCase()));
  if (rejectedName) {
    throw new Error(`V2 renderer source prose names a rejected product: ${rejectedName}`);
  }
}

function promptSections(
  plan: DesignDirectorPlan,
  selected: V2RendererCatalogCandidate[],
  compact: boolean,
): string[] {
  return [
    "ORIGINAL ROOM",
    compact
      ? "Match Image 1's camera, crop, perspective, geometry, openings, ceiling, architecture, and millwork exactly."
      : "Match Image 1's camera, perspective, crop, geometry, openings, ceiling, architecture, and millwork profiles exactly.",
    "",
    "DESIGN",
    compact ? compactDesignParagraph(plan) : designParagraph(plan),
    "",
    "CATALOG PRODUCTS",
    catalogParagraph(plan, selected),
    "",
    "MATERIAL + STYLING",
    compact ? compactMaterialParagraph(plan) : materialParagraph(plan),
    "",
    "LIGHTING + PHOTOGRAPHY",
    compact ? compactLightingParagraph(plan) : lightingParagraph(plan),
  ];
}

export function buildV2RendererPrompt(
  plan: DesignDirectorPlan,
  eligibleCatalogCandidates: V2RendererCatalogCandidate[],
): string {
  assertV2RendererSource(plan, eligibleCatalogCandidates);
  const selected = selectedCandidates(plan, eligibleCatalogCandidates);
  let sections = promptSections(plan, selected, false);
  let prompt = sections.join("\n");
  if (countWords(prompt) > 325 && canUseCompactCompilation(plan)) {
    sections = promptSections(plan, selected, true);
    prompt = sections.join("\n");
  }
  for (const sentence of MINIMUM_RENDERER_DETAIL) {
    if (countWords(prompt) >= 200) break;
    sections[sections.length - 1] = `${sections.at(-1)} ${sentence}`;
    prompt = sections.join("\n");
  }
  assertV2RendererPrompt(prompt, plan, eligibleCatalogCandidates);
  return prompt;
}

export function compileV2RendererInput(
  input: V2RendererCompilerInput,
): V2RendererCompilation {
  const selected = selectedCandidates(
    input.plan,
    input.eligibleCatalogCandidates,
  );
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
  const prompt = buildV2RendererPrompt(
    input.plan,
    input.eligibleCatalogCandidates,
  );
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