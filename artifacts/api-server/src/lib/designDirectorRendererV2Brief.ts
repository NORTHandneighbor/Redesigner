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
  ["plant", /\b(?:trees?|plants?|greenery|ficus|branches?)\b/i],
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
  const thesis = plan.designIntent.split(
    /\s+(?:that\s+(?:retains|preserves|keeps)|while|by|then)\b/i,
  )[0]!.split(/\s+/).slice(0, 8).join(" ");
  return sentence(thesis);
}

function circulation(text: string): string | null {
  if (!/\b(?:circulation|walkway|walking path|access path|clearances?)\b/i.test(text)) return null;
  if (/\bcenter[- ]right\b/i.test(text)) return "Preserve clear center-right circulation.";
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
  const palette = materialSentences[0]!.replace(
    /^(?:center the room on|use|layer|build (?:from|around))\s+/i, "");
  const adjectives = unique((`${plan.stylingDirection} ${plan.designIntent}`)
    .match(/\b(?:tactile|asymmetrical|collected|refined|layered|soft|quiet|tailored|uncluttered)\b/gi) ?? []);
  const style = adjectives.length ? sentence(`Keep styling ${list(adjectives.map(lower))}`) : "";
  return [
    { key: "palette", section: "materials", text: sentence(`Layer ${palette}`), major: true },
    ...(style ? [{ key: "style", section: "materials" as const, text: style }] : []),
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
  } else if (wordCount(text) > 25 && /\b(?:task|desk)\s+lamp\b/i.test(text)) {
    const daylightText = daylight ? `${daylight}, ` : "";
    lighting = sentence(`Use ${daylightText}focused plug-in task light${
      hasCatalogLamp ? " and warm ambient light from the catalog lamp" : ""
    } with realistic brightness and soft shadows`);
  } else {
    lighting = sentence(sentences(text)
      .filter((part) => !/^keep the ceiling unchanged$/i.test(part))
      .join("; "));
  }
  return {
    key: "lighting", section: "lighting", text: lighting, major: true,
  };
}

/* Historical specialized implementation retained temporarily for diff provenance.
 * It is deliberately non-executable; all plans use canonical normalization below.
function richGuestOfficeVisualBrief(
  plan: DesignDirectorPlan,
  hasCatalogLamp: boolean,
): V2VisualBrief {
  const source = [
    plan.designIntent,
    ...plan.functionalRequirements,
    ...plan.redesignExisting,
    ...plan.designMoves.map((move) => move.instruction),
    ...plan.supportingDesign.flatMap((item) => [
      item.item, item.placementIntent, item.designPurpose,
    ]),
    plan.materialDirection,
    plan.lightingDirection,
    plan.stylingDirection,
    plan.negativeDirection ?? "",
  ].join(" ");
  const support = (pattern: RegExp) =>
    plan.supportingDesign.find((item) =>
      pattern.test(`${item.item} ${item.placementIntent}`));
  const guestChair = support(/\bguest chair\b/i);
  const sideTable = support(/\b(?:pedestal|side|occasional) table\b/i);
  const taskChair = support(/\b(?:ergonomic|task) chair\b/i);
  const tree = support(/\bolive tree\b/i);
  const artwork = support(/\b(?:abstract|artwork)\b/i);
  const taskLamp = support(/\b(?:desk|task) lamp\b/i);
  const textiles = support(/\b(?:cushion|throw|lumbar)\b/i);
  const earthyModern =
    /\bclay\b/i.test(source) &&
    /\b(?:travertine|walnut)\b/i.test(source) &&
    /\bceramic\b/i.test(source)
      ? " Earthy Modern"
      : "";
  const residential = /\bresidential\b/i.test(source)
    ? " residential guest-and-reading"
    : " guest-and-reading";
  const design: string[] = [
    `Create a warm, collected${earthyModern} office with a compact${residential} zone.`,
  ];
  const retained = [
    ...(/\bteal\b.*\bpanel/i.test(source) ? ["teal paneled wall"] : []),
    ...(/\bnatural wood cap\b/i.test(source) ? ["natural wood cap"] : []),
    ...(/\bwall-to-wall carpet\b/i.test(source) ? ["wall-to-wall carpet"] : []),
    ...plan.exactExistingObjectsToKeep.map((item) => noun(item.object)),
  ];
  if (retained.length) {
    design.push(`Retain ${list(unique(retained.filter((item) =>
      item !== "wall-to-wall carpet")))} as the left workstation anchor; conceal cables, peripherals and supplies.`);
  }
  if (taskChair) {
    const dark = /\b(?:espresso|charcoal|dark)\b/i.test(taskChair.item)
      ? "dark "
      : "";
    const upholstery = /\b(?:leather|upholstery)\b/i.test(taskChair.item)
      ? " upholstered"
      : "";
    design.push(`Replace the existing task chair with ${dark}ergonomic${upholstery} seating.`);
  }
  if (guestChair || sideTable || tree) {
    const chair = guestChair
      ? `${/\blow[- ]profile\b/i.test(guestChair.item) ? "low " : ""}${
          /\bclay\b/i.test(guestChair.item) ? "clay" : "textured"
        }${/\btobacco\b/i.test(guestChair.item) ? " or tobacco" : ""} guest chair`
      : "compact guest chair";
    const table = sideTable
      ? `${/\b(?:compact|small)\b/i.test(sideTable.item) ? "compact " : ""}${
          /\bround\b/i.test(sideTable.item) ? "round " : ""
        }${/\btravertine\b/i.test(sideTable.item) ? "travertine or dark-walnut " : ""}pedestal table`
      : "small side table";
    const lamp = hasCatalogLamp ? ", the catalog lamp" : "";
    const plant = tree
      ? `; place a tall airy olive tree in a matte clay planter behind`
      : "";
    design.push(`On the open right side, group a ${chair} with a ${table}${lamp}${plant}.`);
  }
  if (textiles) {
    design.push("Add a restrained lumbar cushion and light wool throw to the guest chair.");
  }
  if (artwork) {
    design.push("Replace the small tree print with large abstract art on the white wall.");
  }
  if (taskLamp) {
    design.push("Add a blackened-metal plug-in task lamp at the desk's rear-left.");
  }
  if (/\b(?:open carpet|circulation|center-right floor)\b/i.test(source)) {
    design.push("Keep the teal paneling substantially visible and open carpet between the workstation and guest zone.");
  }
  const exclusions = [
    ...(/\bceiling fixture|hardwired lighting/i.test(plan.negativeDirection ?? "") ? ["ceiling fixture"] : []),
    ...(/\barea rug/i.test(plan.negativeDirection ?? "") ? ["area rug"] : []),
    ...(/\blong console\b/i.test(plan.negativeDirection ?? "") ? ["long console"] : []),
    ...(/\bstorage wall\b/i.test(plan.negativeDirection ?? "") ? ["storage wall"] : []),
    ...(/\bdeep recliner\b/i.test(plan.negativeDirection ?? "") ? ["deep recliner"] : []),
  ];
  if (exclusions.length) {
    const alternatives = exclusions.length < 2
      ? exclusions[0]!
      : `${exclusions.slice(0, -1).join(", ")} or ${exclusions.at(-1)}`;
    design.push(`No ${alternatives}.`);
  }

  const palette = [
    ...(/\bwarm dark wood\b/i.test(source) ? ["warm dark wood"] : []),
    ...(/\bmuted teal\b/i.test(source) ? ["muted teal"] : []),
    ...(/\bparchment\b/i.test(source) ? ["parchment"] : []),
    ...(/\bmushroom\b/i.test(source) ? ["mushroom"] : []),
    ...(/\bclay\b/i.test(source) ? ["clay"] : []),
    ...(/\bespresso\b/i.test(source) ? ["espresso"] : []),
    ...(/\bcharcoal\b/i.test(source) ? ["charcoal"] : []),
  ];
  const materials = [
    ...(/\bwool-linen\b/i.test(source) ? ["wool-linen"] : []),
    ...(/\btravertine\b/i.test(source) ? ["travertine or walnut"] : []),
    ...(/\b(?:matte )?ceramic\b/i.test(source) ? ["matte ceramic"] : []),
    ...(/\bnatural fiber\b/i.test(source) ? ["natural fiber"] : []),
    ...(/\baged brass\b/i.test(source) ? ["aged brass"] : []),
    ...(/\bblackened metal\b/i.test(source) ? ["blackened metal"] : []),
  ];
  const materialText = `Use ${list(unique(palette))}; layer ${list(unique(materials))} in tactile, low-sheen finishes.`;
  const lightingParts = [
    "Use layered plug-in lighting",
    ...(/\btask\b/i.test(plan.lightingDirection) ? ["a focused desk task lamp"] : []),
    ...(hasCatalogLamp ? ["warm ambient light from the catalog lamp"] : []),
  ];
  const bulb = /\bhigh-CRI\b/i.test(plan.lightingDirection)
    ? ", with warm-neutral high-CRI bulbs, realistic brightness and soft shadows"
    : "";
  const lightingText = `${lightingParts[0]}: ${list(lightingParts.slice(1))}${bulb}. Photorealistic interior photography with natural texture, straight architecture and restrained contrast.`;
  const mergedDesign = design.join(" ");
  const before = [
    plan.designIntent,
    ...plan.functionalRequirements,
    ...plan.redesignExisting,
    ...plan.designMoves.map((move) => move.instruction),
    ...plan.supportingDesign.map((item) => item.item),
  ].join(" ");
  return {
    paragraphs: {
      design: mergedDesign,
      materials: materialText,
      lighting: lightingText,
    },
    includedMajorVisualTransformations: design,
    omittedOperationalDetails: unique(source.match(V2_OPERATIONAL_HARDWARE) ?? []),
    compressionSteps: [{
      tier: "organization",
      instruction: "rich-plan-semantic-groups",
      before,
      after: mergedDesign,
    }],
  };
}

export interface V2VisualBrief {
*/
export interface V2VisualBrief {
  paragraphs: Record<Section, string>;
  includedMajorVisualTransformations: string[];
  omittedOperationalDetails: string[];
  compressionSteps: Array<{ tier: Reduction; instruction: string; before: string; after: string | null }>;
  canonicalVisualBrief?: {
    retainedMajorElements: string[];
    majorTransformations: string[];
    compositionGroups: string[];
    materialDirection: string[];
    lightingDirection: string[];
    essentialExclusions: string[];
  };
  mergedSemanticConcepts?: Array<{ concept: string; sources: string[] }>;
  collapsedOperationalConcepts?: string[];
  droppedConcepts?: string[];
}

const sceneZone = (text: string): string => {
  const value = text.toLowerCase();
  if (/\b(?:task chair|task lamp|printer cabinet|peripheral cabinet|wastebasket)\b/.test(value) &&
    /\b(?:desk|workstation|desktop)\b/.test(value)) return "workstation";
  if (/\b(?:outer|far)[- ]right\b|\bright[- ]side\b|\bright[- ]hand\b|\bguest chair\b/.test(value) &&
    !/\btask chair\b/.test(value)) return "outer-right";
  if (/\bwhite wall\b/.test(value)) return "white-wall";
  if (/\b(?:desk|workstation|desktop)\b/.test(value)) return "workstation";
  if (/\b(?:fireplace|hearth)\b/.test(value)) return "fireplace";
  if (/\b(?:garden|door|window)\b/.test(value)) return "opening";
  return firstSubject(text) ?? "room";
};

interface CanonicalVisualPhrase {
  object: string;
  scale?: string;
  form?: string;
  material?: string;
  upholstery?: string;
  base?: string;
  finish?: string;
  contents?: string;
  attributes?: string;
}

function canonicalPhrase(item: DesignDirectorPlan["supportingDesign"][number]): CanonicalVisualPhrase {
  const source = compactAdjectives(noun(omitHardwareClauses(item.item)));
  const objectMatch = /\b(chair|table|lamp|artwork|work|vessel|cabinet|wastebasket|sofa|bed|shelf)\b/i.exec(source);
  const object = objectMatch?.[1]?.toLowerCase() ?? source;
  const before = objectMatch ? source.slice(0, objectMatch.index).trim() : "";
  const after = objectMatch ? source.slice(objectMatch.index + object.length).trim() : "";
  const scale = before.match(/\b(?:petite|small|compact|tall|large|low-profile|shallow|narrow)\b/i)?.[0];
  const form = before.replace(/\b(?:petite|small|compact|tall|large|low-profile|shallow|narrow)\b/gi, "")
    .replace(/\s+/g, " ").trim();
  const inMatch = /^in\s+(.+?)(?:\s+with\s+(.+))?$/i.exec(after);
  const onMatch = /^(?:on|in)\s+(.+?)(?:\s+with\s+(.+))?$/i.exec(after);
  const material = inMatch?.[1] ?? onMatch?.[1];
  const attributes = inMatch?.[2] ?? onMatch?.[2];
  const contents = object === "vessel"
    ? attributes?.replace(/^a\s+/i, "") : undefined;
  const upholstery = object === "chair" ? material : undefined;
  const base = object === "chair"
    ? attributes?.match(/\b(?:dark walnut|dark wood|blackened metal) legs?\b/i)?.[0]
    : undefined;
  return {
    object: `${before ? `${before} ` : ""}${object}`.replace(/\s+/g, " ").trim(),
    scale,
    form,
    material: object === "chair" ? undefined : material,
    upholstery,
    base,
    contents,
    attributes: object === "chair" ? attributes : undefined,
    finish: undefined,
  };
}

function realizeCanonicalPhrase(item: DesignDirectorPlan["supportingDesign"][number]): string {
  const phrase = canonicalPhrase(item);
  const object = phrase.object;
  const articleObject = article(object);
  let result = articleObject;
  if (phrase.upholstery) result += ` upholstered in ${phrase.upholstery}`;
  else if (phrase.material) {
    const material = phrase.material.replace(/\s+with\s+.+$/i, "");
    result += ` in ${material}`;
  }
  if (phrase.contents) result += ` with ${phrase.contents}`;
  else if (phrase.attributes) result += ` with ${phrase.attributes}`;
  else if (phrase.base) result += ` with ${phrase.base}`;
  return result.replace(/\b(in|with)\s+\./g, ".");
}

function compositionPlacement(items: DesignDirectorPlan["supportingDesign"]): string {
  const source = items[0]!.placementIntent;
  const replacement = /\b(?:at|on|in)\s+(?:the|a|an)\s+[^,.]+/i.exec(source);
  if (/^replace\b/i.test(source) && replacement) return replacement[0]!;
  return visiblePlacement(source)
    .replace(/^(?:place|position|set|sit|clamp|tuck)\s+(?:it\s+)?/i, "")
    .replace(/,\s*(?:angled|held|leaving|with)\b.*$/i, "")
    .replace(/\s+(?:so|while)\s+.+$/i, "")
    .replace(/,\s*(?:clear|outside|without)\b.*$/i, "");
}

function compositionInstruction(
  items: DesignDirectorPlan["supportingDesign"],
  hasCatalogLamp: boolean,
): string {
  if (items.length === 1) {
    const item = items[0]!;
    const placement = visiblePlacement(item.placementIntent);
    if (/^replace\b/i.test(placement)) {
      const before = placement.replace(/^replace\s+/i, "")
        .split(/\s+with\s+|\s+and\s+(?:place|position|set|sit|clamp)\b/i)[0]!;
      const location = /\b(?:at|on|in)\s+(?:the|a|an)\s+[^,.]+/i.exec(placement)?.[0];
      const old = before.replace(/\s+(?:at|on|in)\s+.+$/i, "");
      return sentence(`Replace ${old} with ${realizeCanonicalPhrase(item)}${location ? ` ${location}` : ""}`);
    }
    return sentence(`Place ${realizeCanonicalPhrase(item)} ${compositionPlacement(items)}`);
  }
  const replacements = items.filter((item) => /^replace\b/i.test(item.placementIntent));
  const additions = items.filter((item) => !/^replace\b/i.test(item.placementIntent));
  if (replacements.length) {
    const clauses = replacements.map((item) => {
      const placement = visiblePlacement(item.placementIntent);
      const old = placement.replace(/^replace\s+/i, "")
        .split(/\s+with\s+|\s+and\s+(?:place|position|set|sit|clamp)\b/i)[0]!
        .replace(/\s+at\s+.+$/i, "");
      const location = /\b(?:at|on|in)\s+(?:the|a|an)\s+[^,.]+/i.exec(placement)?.[0];
      return `replace ${old} with ${realizeCanonicalPhrase(item)}${location ? ` ${location}` : ""}`;
    });
    if (additions.length) {
      clauses.push(`add ${list(additions.map(realizeCanonicalPhrase))}`);
    }
    return sentence(`${clauses.map((clause, index) => index ? clause : clause.replace(/^./, (letter) => letter.toUpperCase())).join("; ")}`);
  }
  const objects = additions.map(realizeCanonicalPhrase);
  const placement = compositionPlacement(additions);
  const catalog = hasCatalogLamp && items.some((item) => /\btable\b/i.test(item.item))
    ? " with the catalog lamp"
    : "";
  return sentence(`Group ${list(objects)}${placement ? ` ${placement}` : ""}${catalog}`);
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
  const compositionGroups = new Map<string, typeof visibleSupport>();
  for (const entry of visibleSupport) {
    const key = sceneZone(`${entry.item.item} ${entry.item.placementIntent}`);
    compositionGroups.set(key, [...(compositionGroups.get(key) ?? []), entry]);
  }
  const keep = unique(plan.exactExistingObjectsToKeep.map((item) => noun(item.object)));
  const covered = new Set([
    ...visibleSupport.flatMap(({ item }) => subjects(item.item)),
    ...keep.flatMap(subjects),
  ]);
  const supportTokens = new Set(visibleSupport.flatMap(({ item }) =>
    norm(item.item).split(" ").filter((token) => token.length > 3)));
  const intentTokens = norm(plan.designIntent).split(" ").filter((token) => token.length > 3);
  const intentRepeated = intentTokens.filter((token) => supportTokens.has(token)).length >= 5;
  const instructions: Instruction[] = [
    ...(!intentRepeated ? [{
      key: "intent", section: "design", text: primaryIntent(plan), major: true,
      alternatives: wordCount(allProse) > 350 ? { organization: null } : undefined,
    } as Instruction] : []),
    ...(keep.length ? [{ key: "retained", section: "design" as const, text: sentence(`Keep ${list(keep)}`), major: true }] : []),
    ...[...compositionGroups.entries()].map(([key, entries]) => ({
      key: `composition:${key}`,
      section: "design" as const,
      text: compositionInstruction(entries.map(({ item }) => item), hasCatalogLamp),
      major: entries.some(({ item }) => !minorItem(item.item)),
    })),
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
    if (/^preserve\b/i.test(instruction) &&
      /\b(?:camera|crop|proportions?|ceiling|architecture|geometry|openings?)\b/i.test(instruction)) {
      continue;
    }
    if (/^(?:finish|repaint|paint|refinish|tone|stain|reupholster)\b/i.test(instruction)) {
      add(`finish:${index}`, instruction);
    } else if (/^replace\b/i.test(instruction)) {
      const subject = firstSubject(instruction.split(/\s+with\s+/i)[0]!);
      const represented = visibleSupport.some(({ item }) =>
        firstSubject(item.item) === subject || (
          /^replace\b/i.test(item.placementIntent) &&
          firstSubject(item.placementIntent) === subject
        ));
      if (!represented) add(`replacement:${index}`, instruction);
    } else if (/^remove\b/i.test(instruction)) {
      const removal = instruction.split(/\s+and\s+(?:use|add|place)\b/i)[0]!;
      const objects = removal.replace(/^remove\s+/i, "").split(/,\s*|\s+and\s+/i)
        .filter((object) =>
          /\b(?:ring light|chair|desk|table|cabinet|sofa|bed|art|plant|tree|lamp|shelf)\b/i.test(object));
      const unrepresented = objects.filter((object) => !visibleSupport.some(({ item }) =>
        /^replace\b/i.test(item.placementIntent) &&
        norm(item.placementIntent).includes(norm(object))));
      if (unrepresented.length) add(`removal:${index}`, `Remove ${list(unrepresented)}`);
    } else if (/^relocate\b/i.test(instruction)) {
      if (!/\b(?:printer|supplies|paper|documents|headphones)\b/i.test(instruction)) {
        add(`relocation:${index}`, instruction);
      }
    } else {
      const changedSubjects = subjects(instruction);
      if (!organizationOnly(instruction) && !(changedSubjects.length > 0 &&
        changedSubjects.every((subject) => covered.has(subject)))) {
      add(`change:${index}`, instruction);
      }
    }
  }
  visibleSupport.forEach(({ item, index }) => {
    const removal = /\bafter removing\s+(.+?)[.!?]*$/i.exec(item.placementIntent)?.[1];
    if (removal) add(`support-removal:${index}`, `Remove ${removal}`);
  });
  for (const [index, move] of plan.designMoves.entries()) {
    if (circulation(move.instruction) && !/\b(?:install|add|introduce|replace|move|reposition)\b/i.test(move.instruction)) continue;
    if (organizationOnly(move.instruction)) continue;
    const positiveMove = move.instruction.split(/\s+rather than\b/i)[0]!;
    const moveSubjects = subjects(positiveMove);
    const coveredCommentary = moveSubjects.length > 0 &&
      moveSubjects.every((subject) => covered.has(subject)) &&
      !/\b(?:paint|refinish|rotate|angle|move|relocate|reposition)\b/i.test(move.instruction);
    if (!coveredCommentary) add(`move:${index}`, positiveMove);
  }
  const exposed = /\b(?:leaving|leave|keep)\s+(?:ample|generous|enough)\s+([\w -]+?)\s+(?:visible|exposed|open|clear)\b/i.exec(allProse);
  if (exposed) add("negative-space", `Leave generous ${exposed[1]} exposed`);
  const flow = circulation(plan.functionalRequirements.join(" ")) ?? circulation(allProse);
  if (flow) add("circulation", flow);
  const negatives = negativeOutcomes(plan.negativeDirection ?? "");
  let shortNegatives = negatives.filter((value) => !/[.!?]$/.test(value));
  let fullNegatives = negatives.filter((value) => /[.!?]$/.test(value));
  if (wordCount(plan.negativeDirection ?? "") > 30) {
    const source = plan.negativeDirection ?? "";
    const compact = [
      ...(/\b(?:ceiling|hardwired) lighting\b/i.test(source) ? ["ceiling or hardwired lighting"] : []),
      ...(/\barea rug\b/i.test(source) ? ["area rug"] : []),
      ...(/\blong console\b/i.test(source) ? ["long console"] : []),
      ...(/\bstorage wall\b/i.test(source) ? ["storage wall"] : []),
      ...(/\b(?:recliner|lounge chair)\b/i.test(source) ? ["deep lounge seating"] : []),
    ];
    if (compact.length) {
      shortNegatives = compact;
      fullNegatives = [];
    }
  }
  if (shortNegatives.length) {
    const values = unique(shortNegatives);
    const alternatives = values.length < 2
      ? values[0]!
      : `${values.slice(0, -1).join(", ")} or ${values.at(-1)}`;
    add("negatives", `No ${alternatives}`);
  }
  fullNegatives.forEach((value, index) => {
    if (exposed && /\bexposed\b/i.test(value) && firstSubject(exposed[1]!) === firstSubject(value)) return;
    add(`negative:${index}`, value);
  });

  if (/\b(?:clear|declutter|edit|organize)\b/i.test(allProse)) {
    const surface = /\b(?:workstation|desktop)\b/i.test(allProse) ? "workstation" : "surfaces";
    instructions.push({
      key: "declutter",
      section: "design",
      text: sentence(`Declutter the ${surface}`),
      alternatives: { organization: null },
    });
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
    text: "Photorealistic photography: natural texture, architecture, restrained contrast.",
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
  const finalParagraphs = paragraphs();
  const droppedConcepts = compressionSteps
    .filter((step) => step.after === null).map((step) => step.instruction);
  return {
    paragraphs: finalParagraphs,
    includedMajorVisualTransformations: instructions.filter((item) => item.major && item.section === "design")
      .map((item) => current.get(item.key)!).filter(Boolean),
    omittedOperationalDetails: unique(allProse.match(V2_OPERATIONAL_HARDWARE) ?? []),
    compressionSteps,
    canonicalVisualBrief: {
      retainedMajorElements: keep,
      majorTransformations: instructions.filter((item) =>
        item.major && item.section === "design" && !item.key.startsWith("composition:"))
        .map((item) => current.get(item.key)!).filter(Boolean),
      compositionGroups: instructions.filter((item) => item.key.startsWith("composition:"))
        .map((item) => current.get(item.key)!).filter(Boolean),
      materialDirection: [finalParagraphs.materials],
      lightingDirection: [finalParagraphs.lighting],
      essentialExclusions: instructions.filter((item) =>
        item.key === "negatives" || item.key.startsWith("negative:"))
        .map((item) => current.get(item.key)!).filter(Boolean),
    },
    mergedSemanticConcepts: [...compositionGroups.entries()]
      .filter(([, entries]) => entries.length > 1)
      .map(([concept, entries]) => ({
        concept,
        sources: entries.map(({ index }) => `supportingDesign[${index}]`),
      })),
    collapsedOperationalConcepts: unique([
      ...(allProse.match(V2_OPERATIONAL_HARDWARE) ?? []),
      ...plan.supportingDesign.filter((item) => hiddenItem(item.item)).map((item) => item.item),
    ]),
    droppedConcepts,
  };
}

/** Placement can refer to a uniquely specified scene object without restating its location. */
export function catalogPlacement(
  placement: string,
  support: DesignDirectorPlan["supportingDesign"],
  assembled: boolean,
): string {
  if (assembled && /\btable\b/i.test(placement)) {
    const table = support.find((item) => firstSubject(item.item) === "table");
    if (table) {
      const tableLabel = /\bpedestal\b/i.test(table.item)
        ? "pedestal table"
        : /\b(?:side|occasional)\b/i.test(table.item)
          ? "side table"
          : "table";
      const guest = /\bguest chair\b/i.test(
        `${placement} ${table.placementIntent} ${support.map((item) => item.item).join(" ")}`,
      );
      return sentence(`Place the assembled lamp on the ${tableLabel}${
        guest ? " beside the guest chair" : ""
      }`);
    }
  }
  const object = /\b(on|beside|above|under)\s+(?:the|a|an)\s+([\w -]+?)(?:\s+(?:along|at|near|without|while)\b|[.!?]|$)/i.exec(placement);
  if (object) {
    const subject = firstSubject(object[2]!);
    if (subject && support.filter((item) => firstSubject(item.item) === subject).length === 1) {
      return sentence(`Place ${assembled ? "the assembled lamp" : "it"} ${object[1]} the ${subject}`);
    }
  }
  return sentence(placement.replace(/^place\s+(?:it\s+)?/i, `Place ${assembled ? "the assembled lamp" : "it"} `));
}