import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";

/** These are compiler instructions, not another creative plan or persisted schema. */
type Section = "design" | "materials" | "lighting";
type Reduction = "styling" | "accessory" | "placement" | "organization";
interface Instruction {
  key: string;
  section: Section;
  text: string;
  major?: boolean;
  alternatives?: Partial<Record<Reduction, string | null>>;
}

export const V2_RENDERER_WORD_BUDGET = {
  targetMinimum: 220,
  targetMaximum: 300,
  hardMaximum: 325,
} as const;

export const V2_ARCHITECTURE_LOCK =
  "Match Image 1's camera, crop, perspective, room geometry, openings, ceiling and permanent architecture exactly.";

export const wordCount = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;
const clean = (text: string): string => text.replace(/\s+/g, " ").replace(/[.!?;,\s]+$/, "").trim();
const lower = (text: string): string => text.replace(/^./, (letter) => letter.toLowerCase());
const sentence = (text: string): string => `${clean(text)}.`;
const sentences = (text: string): string[] => text.split(/(?<=[.!?])\s+/).map(clean).filter(Boolean);
const list = (items: string[]): string => items.length < 2 ? items[0] ?? ""
  : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const norm = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const unique = (items: string[]): string[] =>
  items.filter((item, index) => items.findIndex((other) => norm(item) === norm(other)) === index);
const noun = (text: string): string => lower(clean(text).replace(/^(?:existing|computer)\s+/i, ""));
const article = (text: string): string =>
  /^(?:a|an|the|one|two|some)\b/i.test(text) ? text : `${/^[aeiou]/i.test(text) ? "an" : "a"} ${text}`;

export const V2_OPERATIONAL_HARDWARE =
  /\b(?:(?:adhesive|integrated|under-desk)\s+)*(?:cable|cord)[- ](?:management(?:\s+system)?|trays?|raceways?|wraps?|ties?|clips?|channels?|sleeves?|grommets?)\b|\b(?:mounted\s+)?power strips?\b|\b(?:surge[- ]protector|surge)\s+(?:box|cover)\b|\b(?:wall-colored\s+)?outlet leads?\b|\bprinter ventilation\b|\bventilation (?:gap|clearance)\b/gi;

const hardwareIn = (text: string): boolean => new RegExp(V2_OPERATIONAL_HARDWARE.source, "i").test(text);
// Lexical subject equivalence is used only to merge references to an already
// specified visible object. It never creates an object or requires a category.
const SUBJECTS: Array<[string, RegExp]> = [
  ["desk", /\b(?:desks?|workstations?|desktop)\b/i],
  ["chair", /\b(?:chairs?|task seating)\b/i],
  ["credenza", /\bcredenzas?\b/i],
  ["cabinet", /\bcabinets?\b/i],
  ["sofa", /\b(?:sofas?|couches?)\b/i],
  ["bed", /\bbeds?\b/i],
  ["table", /\b(?:tables?|nightstands?)\b/i],
  ["art", /\b(?:artwork|abstract|print|art)\b/i],
  ["plant", /\b(?:trees?|plants?|greenery)\b/i],
  ["lamp", /\b(?:lamps?|sconces?)\b/i],
  ["rug", /\brugs?\b/i],
  ["shelf", /\b(?:shelv(?:es|ing)|shelf|bookcases?)\b/i],
  ["panel", /\b(?:paneling|panelled|paneled|millwork)\b/i],
  ["waste", /\b(?:waste|trash|bin)\b/i],
  ["accessories", /\b(?:books|ceramics|vessel|tray|basket|throw|cushions?|pillows?)\b/i],
];
const subjects = (text: string): string[] => SUBJECTS.filter(([, regex]) => regex.test(text)).map(([key]) => key);
const firstSubject = (text: string): string | undefined => SUBJECTS
  .flatMap(([key, regex]) => {
    const match = regex.exec(text);
    return match ? [{ key, index: match.index }] : [];
  }).sort((a, b) => a.index - b.index)[0]?.key;
const minorItem = (text: string): boolean =>
  /\b(?:waste|trash|books|ceramics|vessel|tray|basket|throw|cushions?|pillows?)\b/i.test(text) &&
  !/\b(?:chair|desk|credenza|cabinet|sofa|bed|table|tree|plant|artwork|lamp|shelf)\b/i.test(text);
const hiddenItem = (text: string): boolean =>
  hardwareIn(text) && subjects(text.replace(V2_OPERATIONAL_HARDWARE, "")
    .replace(/\b(?:under|behind)-desk\b/gi, "")).length === 0;

function compactAdjectives(text: string): string {
  return clean(text.replace(/\b(?:tailored|restrained|edited|visibly|appropriately|visually)\s+/gi, "")
    .replace(/\ba small (?:edited )?stack of\b/gi, "a few")
    .replace(/\bsmall cluster of\b/gi, "group of")
    .replace(/\ba (?=[aeiou])/gi, "an "));
}

function omitHardwareClauses(text: string): string {
  const withClause = /\s+(with|including|featuring)\s+(.+)$/i.exec(text);
  if (withClause && hardwareIn(withClause[2]!)) {
    const visible = withClause[2]!.split(/,\s*(?:and\s+)?|\s+and\s+/i)
      .filter((part) => !hardwareIn(part));
    return clean(`${text.slice(0, withClause.index)}${visible.length ? ` with ${list(visible)}` : ""}`);
  }
  if (hardwareIn(text) && /,/.test(text)) {
    return clean(text.split(/,\s*(?:and\s+)?/i).filter((part) => !hardwareIn(part)).join(", "));
  }
  return text;
}

/** Preserve unknown language. Only recognized implementation clauses are elided. */
function visiblePlacement(text: string): string {
  const visible = omitHardwareClauses(text)
    .replace(/(?:\.\s+)?(?:maintain|allow|provide)\s+(?:an?\s+)?(?:printer ventilation|ventilation gap)\b.*$/i, "")
    .replace(/\s+while\s+leaving\s+.+?\s+(?:visible|exposed)\b.*$/i, "")
    .replace(/\s+where\s+it\s+will\s+rise\s+against\s+.+?\s+without\s+blocking\s+.*(?:outlets|circulation).*$/i, "")
    .replace(/\s+after\s+removing\s+.+$/i, "") // Removal is compiled separately below.
    .split(/\s+rather than\b/i)[0]!
    .replace(/,\s*(?:leaving|clear of)\b.*(?:circulation|walkway|chair).*$/i, "")
    .replace(/\s+without\s+(?:blocking|obstructing|narrowing)\b.*(?:circulation|walkway|outlets).*$/i, "");
  return clean(visible
    .replace(/\blower (left|right) portion of\b/gi, "lower $1 of")
    .replace(/\bat the existing workstation\b/gi, "at the workstation")
    .replace(/\bvisibly worn\b/gi, "worn")
    .replace(/\bleft rear corner of the desk\b/gi, "rear-left of the desk"));
}

function supportInstruction(
  item: DesignDirectorPlan["supportingDesign"][number],
  index: number,
): Instruction {
  let object = article(noun(omitHardwareClauses(item.item)));
  let placement = visiblePlacement(item.placementIntent);
  const replacement = /^replace\s+(.+)$/i.exec(placement);
  let render: (label: string, secondary: boolean) => string;
  if (replacement) {
    const beforeWith = replacement[1]!.split(/\s+with\s+/i)[0]!;
    const location = /\s+((?:on|at|in)\s+.+)$/i.exec(beforeWith);
    const old = location ? beforeWith.slice(0, location.index) : beforeWith;
    if (/\bvertically oriented\b/i.test(item.placementIntent) && !/\bvertical\b/i.test(object)) {
      object = object.replace(/\b(?:textural\s+)?abstract\b/i, (word) => `vertical ${word}`);
    }
    // Only a chair's already-established workstation association is secondary.
    // Walls, corners, and relative positions of all other replacements stay locked.
    const secondaryLocation = /\b(?:task|ergonomic)\s+chair\b/i.test(old) &&
      /^at the (?:existing )?workstation$/i.test(location?.[1] ?? "");
    render = (label, secondary) => sentence(`Replace ${old} with ${label}${
      location && (!secondaryLocation || secondary) ? ` ${location[1]}` : ""
    }`);
  } else {
    placement = placement.replace(/^(?:place|position|set|style|tuck)\s+(?:it\s+)?/i, "");
    const subject = firstSubject(item.item);
    if (subject) placement = placement.replace(new RegExp(`^(?:the|a|an)\\s+${subject}\\s+`, "i"), "");
    if (hardwareIn(placement)) placement = "";
    const verb = /^style\b/i.test(item.placementIntent) ? "Style"
      : /^tuck\b/i.test(item.placementIntent) ? "Tuck" : "Place";
    render = (label) => sentence(`${verb} ${label}${placement ? ` ${placement}` : ""}`);
  }
  const minor = minorItem(item.item);
  const alternatives: Instruction["alternatives"] = {
    styling: render(compactAdjectives(object), true),
    placement: render(compactAdjectives(object), false),
  };
  if (minor) {
    // The object grouping remains visible until the minor-detail reduction tier.
    alternatives.accessory = /\b(?:books|ceramic|stone tray)\b/i.test(item.item)
      ? render(article(compactAdjectives(noun(item.item))), false) : null;
  }
  return { key: `support:${index}`, section: "design", text: render(object, true), major: !minor, alternatives };
}

function primaryIntent(plan: DesignDirectorPlan): string {
  // Intent is the finished-room thesis, not its trailing reasoning or inventory.
  return sentence(plan.designIntent.split(/\s+(?:that\s+(?:retains|preserves|keeps)|while|by)\b/i)[0]!);
}

function circulation(text: string): string | null {
  if (!/\b(?:circulation|walkway|walking path|access path|clearances?)\b/i.test(text)) return null;
  const side = /\b(right|left)[- ]side\b|\b(?:open|clear)\s+(right|left)\s+side\b/i.exec(text);
  return side ? `Preserve clear ${side[1] ?? side[2]}-side circulation.` : "Preserve clear circulation and access.";
}

function negativeOutcomes(text: string): string[] {
  return sentences(text).flatMap((raw) => {
    const match = /^(?:do not (?:add|install|hang|place)|avoid)\s+(.+)$/i.exec(raw);
    if (!match) return [sentence(raw)]; // Unknown prohibition must retain its polarity.
    const subject = match[1]!.split(/\s+because\b|;\s*|,\s*which\b/i)[0]!;
    if (/\b(?:rug|chandelier|ceiling fixture)\b/i.test(subject)) {
      return [subject.replace(/^(?:a|an)\s+/i, "").replace(/\s+without a verified ceiling junction$/i, "")
        .replace(/\bchandelier\b/i, "ceiling fixture")];
    }
    if (/\b(?:seating|furniture)\b/i.test(subject) && /circulation|lane|path|consume/i.test(raw)) {
      return []; // The mandatory circulation instruction carries this outcome.
    }
    if (/\b(?:artwork|decor)\b/i.test(subject) && /panel|millwork/i.test(subject)) {
      return [sentence(`Keep ${subject.replace(/^.*?\bon\s+/i, "")} exposed`)];
    }
    if (/^open\b.*\bstorage\b/i.test(subject)) return []; // Closed storage is stated with the object.
    return [sentence(`Do not add ${subject}`)];
  });
}

function materialInstructions(plan: DesignDirectorPlan): Instruction[] {
  const materialSentences = sentences(plan.materialDirection);
  const palette = materialSentences[0]!.replace(/^(?:center the room on|use|layer)\s+/i, "");
  const adjectives = unique((`${plan.stylingDirection} ${plan.designIntent}`)
    .match(/\b(?:tactile|asymmetrical|collected|refined|layered|soft|quiet|tailored|uncluttered)\b/gi) ?? []);
  const style = adjectives.length ? sentence(`Keep styling ${list(adjectives.map(lower))}`) : "";
  return [
    { key: "palette", section: "materials", text: sentence(`Layer ${palette}`), major: true },
    ...(style ? [{ key: "style", section: "materials" as const, text: style, alternatives: { styling: null } }] : []),
  ];
}

function lightingInstruction(plan: DesignDirectorPlan, hasCatalogLamp: boolean): Instruction {
  const text = plan.lightingDirection;
  const daylight = /\b((?:left[- ]side|right[- ]side|natural side|existing|natural)\s+daylight)\b/i.exec(text)?.[1];
  const knownTask = /\b(?:articulated|desk|task)\s+lamp\b/i.test(text);
  let lighting: string;
  if (daylight && hasCatalogLamp && knownTask && /\bambient\b/i.test(text)) {
    const warm = /\bwarm(?:[- ]neutral)?\b/i.exec(text)?.[0] ?? "";
    lighting = sentence(`Use ${daylight}, ${warm ? `${warm} ` : ""}ambient catalog lamp light and focused task lamp light`);
    if (/\bdimmable\b/i.test(text)) lighting = lighting.replace(/\.$/, " with dimmable bulbs.");
  } else {
    lighting = sentence(sentences(text)
      .filter((part) => !/^keep the ceiling unchanged$/i.test(part))
      .join("; "));
  }
  return {
    key: "lighting", section: "lighting", text: lighting, major: true,
  };
}

export interface V2VisualBrief {
  paragraphs: Record<Section, string>;
  includedMajorVisualTransformations: string[];
  omittedOperationalDetails: string[];
  compressionSteps: Array<{ tier: Reduction; instruction: string; before: string; after: string | null }>;
}

/**
 * Select visible decisions by subject/action, not by serialized field order.
 * Rich supporting entries are authoritative for their objects; duplicate
 * commentary about those objects is not another renderer instruction.
 */
export function compileV2VisualBrief(
  plan: DesignDirectorPlan,
  catalogParagraph: string,
  hasCatalogLamp: boolean,
  headings: readonly string[],
): V2VisualBrief {
  const allProse = [
    ...plan.functionalRequirements, ...plan.redesignExisting,
    ...plan.designMoves.map((move) => move.instruction),
    ...plan.supportingDesign.flatMap((item) => [item.item, item.placementIntent]),
  ].join(" ");
  const visibleSupport = plan.supportingDesign
    .map((item, index) => ({ item, index })).filter(({ item }) => !hiddenItem(item.item));
  const keep = unique(plan.exactExistingObjectsToKeep.map((item) => noun(item.object)));
  const covered = new Set([
    ...visibleSupport.flatMap(({ item }) => subjects(item.item)),
    ...keep.flatMap(subjects),
  ]);
  const instructions: Instruction[] = [
    { key: "intent", section: "design", text: primaryIntent(plan), major: true },
    ...(keep.length ? [{ key: "retained", section: "design" as const, text: sentence(`Keep ${list(keep)}`), major: true }] : []),
    ...visibleSupport.map(({ item, index }) => supportInstruction(item, index)),
  ];
  const add = (key: string, text: string, major = true) => {
    if (!instructions.some((item) => norm(item.text) === norm(text))) {
      instructions.push({ key, section: "design", text: sentence(text), major });
    }
  };
  const organizationOnly = (text: string) =>
    /^(?:clear|declutter|organize|edit|consolidate|conceal)\b/i.test(text) &&
    /\b(?:cables?|cords?|wiring|desktop|workstation|paper|supplies|clutter)\b/i.test(text) &&
    !/\b(?:install|add|introduce|mount|replace|repaint|paint|refinish|rotate|relocate|reposition|create|build|move|remove)\b/i.test(text);
  // Finish edits and genuinely new actions are mandatory; no substring/word-overlap
  // deletion is allowed for these. Replacement details already have one rich source.
  for (const [index, instruction] of plan.redesignExisting.entries()) {
    if (/^(?:repaint|paint|refinish|tone|stain|reupholster)\b/i.test(instruction)) {
      add(`finish:${index}`, instruction);
    } else if (/^replace\b/i.test(instruction)) {
      const subject = firstSubject(instruction.split(/\s+with\s+/i)[0]!);
      const represented = visibleSupport.some(({ item }) =>
        /^replace\b/i.test(item.placementIntent) && firstSubject(item.placementIntent) === subject);
      if (!represented) add(`replacement:${index}`, instruction);
    } else if (/^remove\b/i.test(instruction)) {
      const removal = instruction.split(/\s+and\s+(?:use|add|place)\b/i)[0]!;
      const objects = removal.replace(/^remove\s+/i, "").split(/,\s*|\s+and\s+/i)
        .filter((object) => !/\b(?:bag|waste|trash|cord|paper|clutter)\b/i.test(object));
      if (objects.length) add(`removal:${index}`, `Remove ${list(objects)}`);
    } else if (/^relocate\b/i.test(instruction)) {
      if (!/\b(?:printer|supplies|paper|documents|headphones)\b/i.test(instruction)) {
        add(`relocation:${index}`, instruction);
      }
    } else if (!organizationOnly(instruction)) {
      add(`change:${index}`, instruction);
    }
  }
  visibleSupport.forEach(({ item, index }) => {
    const removal = /\bafter removing\s+(.+?)[.!?]*$/i.exec(item.placementIntent)?.[1];
    if (removal) add(`support-removal:${index}`, `Remove ${removal}`);
  });
  for (const [index, move] of plan.designMoves.entries()) {
    if (circulation(move.instruction) && !/\b(?:install|add|introduce|replace|move|reposition)\b/i.test(move.instruction)) continue;
    if (organizationOnly(move.instruction)) continue;
    const moveSubjects = subjects(move.instruction);
    const coveredCommentary = /(?:as the (?:architectural )?focal point|to counterbalance|draw the eye|^resolve\b.+\bwith\b)/i.test(move.instruction) &&
      moveSubjects.length > 0 && moveSubjects.every((subject) => covered.has(subject)) &&
      !/\b(?:paint|refinish|rotate|angle|move|relocate|reposition)\b/i.test(move.instruction);
    if (!coveredCommentary) add(`move:${index}`, move.instruction);
  }
  const exposed = /\b(?:leaving|leave|keep)\s+(?:ample|generous|enough)\s+([\w -]+?)\s+(?:visible|exposed|open|clear)\b/i.exec(allProse);
  if (exposed) add("negative-space", `Leave generous ${exposed[1]} exposed`);
  const flow = circulation(plan.functionalRequirements.join(" ")) ?? circulation(allProse);
  if (flow) add("circulation", flow);
  const negatives = negativeOutcomes(plan.negativeDirection ?? "");
  const shortNegatives = negatives.filter((value) => !/[.!?]$/.test(value));
  if (shortNegatives.length) add("negatives", `No ${unique(shortNegatives).join(" or ")}`);
  negatives.filter((value) => /[.!?]$/.test(value)).forEach((value, index) => {
    if (exposed && /\bexposed\b/i.test(value) && firstSubject(exposed[1]!) === firstSubject(value)) return;
    add(`negative:${index}`, value);
  });

  if (/\b(?:clear|declutter|edit|organize)\b/i.test(allProse)) {
    const surface = /\b(?:workstation|desktop)\b/i.test(allProse) ? "workstation" : "surfaces";
    add("declutter", `Declutter the ${surface}`);
  }
  const cables = /\b(?:cables?|cords?|wiring)\b/i.test(allProse);
  const supplies = /\b(?:office supplies|printer|paper organizer)\b/i.test(allProse);
  if (cables || supplies) {
    instructions.push({
      key: "organization", section: "design",
      text: sentence(`Keep ${list([...(cables ? ["cables concealed"] : []), ...(supplies ? [`${/\bprinter\b/i.test(allProse) ? "the printer and " : ""}office supplies discreetly stored`] : [])])}`),
      alternatives: { organization: null },
    });
  }
  instructions.push(...materialInstructions(plan), lightingInstruction(plan, hasCatalogLamp), {
    key: "photography", section: "lighting",
    text: "Photorealistic editorial interior photography with believable scale, natural texture, dimensional shadows, straight architecture and restrained contrast.",
    major: true,
  });
  const current = new Map(instructions.map((item) => [item.key, item.text]));
  const paragraphs = (): V2VisualBrief["paragraphs"] => Object.fromEntries(
    (["design", "materials", "lighting"] as const).map((section) => [
      section, instructions.filter((item) => item.section === section).map((item) => current.get(item.key)).filter(Boolean).join(" "),
    ]),
  ) as V2VisualBrief["paragraphs"];
  const total = () => wordCount([
    ...headings, V2_ARCHITECTURE_LOCK, catalogParagraph, ...Object.values(paragraphs()),
  ].join(" "));
  const compressionSteps: V2VisualBrief["compressionSteps"] = [];
  for (const tier of ["styling", "accessory", "placement", "organization"] as const) {
    for (const instruction of instructions) {
      if (total() <= V2_RENDERER_WORD_BUDGET.targetMaximum) break;
      const before = current.get(instruction.key);
      const after = instruction.alternatives?.[tier];
      if (!before || after === undefined || (after && wordCount(after) >= wordCount(before))) continue;
      if (after) current.set(instruction.key, after); else current.delete(instruction.key);
      compressionSteps.push({ tier, instruction: instruction.key, before, after });
    }
  }
  return {
    paragraphs: paragraphs(),
    includedMajorVisualTransformations: instructions.filter((item) => item.major && item.section === "design")
      .map((item) => current.get(item.key)!).filter(Boolean),
    omittedOperationalDetails: unique(allProse.match(V2_OPERATIONAL_HARDWARE) ?? []),
    compressionSteps,
  };
}

/** Placement can refer to a uniquely specified scene object without restating its location. */
export function catalogPlacement(
  placement: string,
  support: DesignDirectorPlan["supportingDesign"],
  assembled: boolean,
): string {
  const object = /\b(on|beside|above|under)\s+(?:the|a|an)\s+([\w -]+?)(?:\s+(?:along|at|near|without|while)\b|[.!?]|$)/i.exec(placement);
  if (object) {
    const subject = firstSubject(object[2]!);
    if (subject && support.filter((item) => firstSubject(item.item) === subject).length === 1) {
      return sentence(`Place ${assembled ? "the assembled lamp" : "it"} ${object[1]} the ${subject}`);
    }
  }
  return sentence(placement.replace(/^place\s+(?:it\s+)?/i, `Place ${assembled ? "the assembled lamp" : "it"} `));
}