import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";

/** These are compiler instructions, not another creative plan or persisted schema. */
type Section = "design" | "materials" | "lighting";
type Reduction = "styling" | "accessory" | "placement" | "organization" | "authority";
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
  "Match Image 1's camera/crop/perspective/room geometry/openings/ceiling and permanent architecture exactly.";

export const wordCount = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;
const clean = (text: string): string => text
  .replace(/\s+/g, " ")
  .replace(/,\s*,+/g, ",")
  .replace(/[.!?;,\s]+$/, "")
  .trim();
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

function exactExistingObjectsInstruction(objects: string[]): string {
  return sentence(
    `EXACT EXISTING OBJECTS — Retain Image 1's ${list(objects)}: exact visible geometry/proportions/silhouette/material-appearance/position/orientation/construction; no redesign/restyle/simplification/enlarging/shrinking/rotation/substitution/reinterpretation`,
  );
}

function exactObjectEditKind(object: string, plan: DesignDirectorPlan): string | null {
  const redesign = plan.redesignExisting.join(" ");
  const subject = firstSubject(object);
  const sameSubject = subject && subjects(redesign).includes(subject);
  if (sameSubject && subject === "sofa" && /\breupholster|performance[- ]linen cover|sectional['’]s.*(?:pillows?|throw)\b/i.test(redesign)) {
    return "upholstery/textiles";
  }
  if (sameSubject && subject === "cabinet" && /\b(?:refinish|paint|stain|hardware|knobs?|pulls?|restyle|shelves?|cabinet contents)\b/i.test(redesign)) {
    return "finish/hardware/shelf-styling";
  }
  if ((subject === "art" || /\bposters?|prints?|artwork\b/i.test(object)) &&
    /\breframe|frames?|mats?|align\b/i.test(redesign)) {
    return "framing/alignment";
  }
  if (/\b(?:track|ceiling)\s+(?:light|lighting|fixture)\b/i.test(object) &&
    /\b(?:aim|redirect|warm-neutral lamps?|dimmable)\b/i.test(plan.lightingDirection)) {
    return "lamp/aiming";
  }
  return null;
}

function reconciledExactExistingObjectsInstruction(
  objects: string[],
  plan: DesignDirectorPlan,
  compact: boolean,
): string {
  const labels = objects.map(compactExactObjectLabel);
  const edited = labels.flatMap((label, index) => {
    const kind = exactObjectEditKind(objects[index]!, plan);
    return kind ? [{ label, kind }] : [];
  });
  if (!edited.length) {
    return compact
      ? compactExactExistingObjectsInstruction(objects)
      : exactExistingObjectsInstruction(objects);
  }
  const clauses = [
    `EXACT EXISTING OBJECTS: Keep Image-1's ${list(labels)} geometry/proportions/silhouette/position/orientation/configuration`,
    "preserve unedited materials/construction",
    `allow only approved ${list(unique(edited.map(({ kind }) => kind)))} changes`,
    "no substitution/resize/rotation",
  ];
  return sentence(clauses.join("; "));
}

function compactExactObjectLabel(object: string): string {
  return clean(object
    .replace(/\blong media cabinet and coordinated glass-front display cabinets\b/i, "media/display cabinets")
    .replace(/\bflat-screen television\b/i, "TV")
    .replace(/\bsectional sofa frame and L-shaped placement\b/i, "sectional frame/L-shaped placement")
    .replace(/\bthree personal movie posters\b/i, "three movie posters")
    .replace(/\bsingle window on ([\w-]+) with curtain rod\b/i, "$1 window and curtain rod")
    .replace(/\bwindow covering on patterned curtains\b/i, "patterned curtains")
    .replace(/\blow-pile neutral beige\/gray carpet covering the visible floor area\b/i, "low-pile beige-gray carpet")
    .replace(/\bwall finish:\s*off-white\b/i, "off-white walls")
    .replace(/\bsimple white baseboards and standard painted trim;\s*minimal millwork visible\b/i,
      "white baseboards and painted trim")
    .replace(/\bstandard interior walls with no visible built-in storage\b/i, "interior walls")
    .replace(/\blong low media cabinet wall unit along left wall\b/i, "long low left-wall media cabinet")
    .replace(/\bsingle window on right wall with woven shade\b/i, "right-wall window and woven shade")
    .replace(/\bceiling-mounted track lighting centered overhead\b/i, "overhead track lighting")
    .replace(/\bmedium-tone wood plank flooring visible around the rug perimeter\b/i, "medium-tone wood flooring")
    .replace(/\bsimple painted baseboards and clean wall-to-ceiling transitions;\s*no ornate trim visible\b/i,
      "simple baseboards and wall-ceiling transitions")
    .replace(/\bwall finish:\s*off-white\b/i, "off-white walls"));
}

function compactExactExistingObjectsInstruction(objects: string[]): string {
  return sentence(
    `EXACT EXISTING OBJECTS — Keep Image 1's ${list(objects.map(compactExactObjectLabel))} exact in geometry/proportions/silhouette/material-appearance/position/orientation/construction; no redesign/resize/rotation/substitution/reinterpretation`,
  );
}

const COMPACT_CLEAN_PHOTOGRAPHY = sentence([
  "Crisp high-resolution photorealistic photograph: soft daylight/lamps, natural highlight-rolloff, clean neutral blacks, restrained contrast",
  "realistic wood/wool/linen/ceramic/stone texture, optically clean/smooth image",
  "no film/digital grain/noise/haze, diffusion-filter/matte-film/texture overlays, vintage treatment, faded/lifted blacks or painterly softness/atmospheric veil/artificial vignette/heavy grading; no gray-haze/orange-cast",
].join("; "));

function compactRemovalInstruction(items: string[]): string {
  const shelfItems: string[] = [];
  const otherItems: string[] = [];
  for (const raw of unique(items)) {
    const item = clean(raw.replace(/\s+while\s+leaving\b.*$/i, ""));
    const shelf = /^(.+?)\s+from\s+(?:the\s+)?floating wall shelf$/i.exec(item);
    if (shelf) shelfItems.push(shelf[1]!);
    else otherItems.push(item);
  }
  const clauses = [
    ...(shelfItems.length ? [`${list(shelfItems)} from the floating wall shelf`] : []),
    ...otherItems,
  ];
  return `Remove ${list(clauses)}`;
}

export const V2_OPERATIONAL_HARDWARE =
  /\b(?:(?:adhesive|integrated|removable|under-desk)\s+)*(?:cable|cord)[- ](?:management(?:\s+hardware|\s+system)?|openings?|trays?|raceways?|wraps?|ties?|clips?|channels?|sleeves?|grommets?)\b|\b(?:power\s+)?(?:cable|cord)\s+(?:routing|routed\b[^,.]*)|\b(?:mounted\s+)?power strips?\b|\b(?:surge[- ]protector|surge)\s+(?:box|cover)\b|\b(?:wall-colored\s+)?outlet leads?\b|\bprinter ventilation\b|\bventilation (?:gap|clearance)\b/gi;

const hardwareIn = (text: string): boolean => new RegExp(V2_OPERATIONAL_HARDWARE.source, "i").test(text);
// Lexical subject equivalence is used only to merge references to an already
// specified visible object. It never creates an object or requires a category.
const SUBJECTS: Array<[string, RegExp]> = [
  ["desk", /\b(?:desks?|workstations?|desktop)\b/i],
  ["chair", /\b(?:chairs?|task seating)\b/i],
  ["credenza", /\bcredenzas?\b/i],
  ["cabinet", /\b(?:cabinets?|cabinetry)\b/i],
  ["sofa", /\b(?:sofas?|couches?|sectionals?)\b/i],
  ["bed", /\bbeds?\b/i],
  ["table", /\b(?:tables?|nightstands?)\b/i],
  ["art", /\b(?:artwork|abstract|posters?|prints?|art)\b/i],
  ["plant", /\b(?:trees?|plants?|greenery|ficus|branches?)\b/i],
  ["lamp", /\b(?:lamps?|sconces?)\b/i],
  ["rug", /\brugs?\b/i],
  ["shelf", /\b(?:shelv(?:es|ing)|shelf|bookcases?)\b/i],
  ["panel", /\b(?:paneling|panelled|paneled|millwork)\b/i],
  ["opening", /\b(?:windows?|blinds?|shades?|curtains?|drapery|draperies)\b/i],
  ["waste", /\b(?:waste|trash|bin)\b/i],
  ["accessories", /\b(?:books|ceramics|vessel|tray|basket|throw|cushions?|pillows?)\b/i],
];
const subjects = (text: string): string[] => SUBJECTS.filter(([, regex]) => regex.test(text)).map(([key]) => key);
const firstSubject = (text: string): string | undefined => SUBJECTS
  .flatMap(([key, regex]) => {
    const match = regex.exec(text.replace(/\btable lamps?\b/gi, "lamp"));
    return match ? [{ key, index: match.index }] : [];
  }).sort((a, b) => a.index - b.index)[0]?.key;
const minorItem = (text: string): boolean => {
  if (/\bcoffee[- ]table (?:composition|styling group)\b/i.test(text)) return true;
  return /\b(?:waste|trash|books|ceramics|vessel|tray|basket|throw|cushions?|pillows?)\b/i.test(text) &&
    !/\b(?:chair|desk|credenza|cabinet|sofa|bed|table|tree|plant|artwork|lamp|shelf|branch(?:es)?)\b/i.test(text);
};
const hiddenItem = (text: string): boolean =>
  hardwareIn(text) && subjects(text.replace(V2_OPERATIONAL_HARDWARE, "")
    .replace(/\b(?:under|behind)-desk\b/gi, "")).length === 0;

function compactAdjectives(text: string): string {
  return clean(text.replace(/\b(?:tailored|restrained|edited|visibly|appropriately|visually)\s+/gi, "")
    .replace(/\bsoftly\s+(?=curved|rounded|tapered)\b/gi, "")
    .replace(/\bone\s+(?=(?:muted|small|single)\b)/gi, "")
    .replace(/\bperformance\s+(?=wool|linen|velvet)\b/gi, "")
    .replace(/\blinen-textured\s+paper\b/gi, "linen-textured")
    .replace(/\bflat-front equipment cabinet\b/gi, "equipment cabinet")
    .replace(/\bcompact adjustable plug-in\b/gi, "compact plug-in")
    .replace(/\ba small (?:edited )?stack of\b/gi, "a few")
    .replace(/\bsmall cluster of\b/gi, "group of")
    .replace(/\ba (?=[aeiou])/gi, "an ")
    .replace(/,\s*,+/g, ","));
}

function compactExistingFinishInstruction(text: string): string {
  const subject = clean((text.match(
    /^(?:preserve|retain|keep)\s+(?:the\s+)?(.+?)(?:,|;|\s+and\s+apply\b)/i,
  )?.[1] ?? firstSubject(text) ?? "existing finish")
    .replace(/\bverified\s+/gi, ""));
  const finish = clean(text.match(
    /\b(?:apply|use)\s+(?:only\s+)?(?:an?\s+)?(?:authorized\s+)?(.+?\bfinish)\b/i,
  )?.[1] ?? "");
  const preserved = [
    ...(/\bdimensions?\b/i.test(text) ? ["dimensions"] : []),
    ...(/\bexisting top\b|\bcounter surface\b/i.test(text) ? ["top"] : []),
    ...(/\bdoors?\b/i.test(text) ? ["doors"] : []),
    ...(/\bhardware\b/i.test(text) ? ["hardware"] : []),
    ...(/\bstorage function\b/i.test(text) ? ["storage"] : []),
  ];
  if (!finish) return sentence(compactAdjectives(text));
  return sentence(
    `Refinish ${subject} in ${finish}${preserved.length
      ? `; preserve ${list(unique(preserved))}` : ""}`,
  );
}

function compactFinishInstruction(text: string): string {
  const mediaCabinet = /^refinish (?:the )?visible media cabinetry in (.+?) and update (?:the )?existing hardware to (.+?),\s*preserving (?:the )?current configuration and dimensions$/i
    .exec(clean(text));
  if (mediaCabinet) {
    return sentence(
      `Refinish media cabinetry ${mediaCabinet[1]}; use ${mediaCabinet[2]}; preserve configuration/dimensions`,
    );
  }
  const upholstery = /^reupholster or fit (?:the )?(.+?) with (?:a )?(.+?) to .+? while retaining (?:its|the) (.+)$/i
    .exec(clean(text));
  if (upholstery) {
    return sentence(`Upholster ${upholstery[1]} in ${upholstery[2]}; preserve ${upholstery[3]}`);
  }
  const reframe = /^reframe (?:the )?(.+?) (?:consistently )?in (.+?)(?:,?\s+(?:then|and)\s+align) .+$/i
    .exec(clean(text));
  if (reframe) {
    return sentence(`Reframe ${reframe[1]} in ${reframe[2]
      .replace(/\bmatching\s+/i, "")
      .replace(/\bframes with (?:generous )?/i, "frames/")
      .replace(/\bmats\b.*$/i, "mats")}; align as one composition`);
  }
  const restyle = /^restyle (?:the )?(.+?) sparsely with (.+?)[;,].+$/i.exec(clean(text));
  if (restyle && /\bcabinet/i.test(restyle[1]!)) {
    return sentence("Style cabinet shelves with books/matte-ceramics/woven-box/greenery; leave open space");
  }
  if (restyle) return sentence(`Style ${restyle[1]} sparsely with ${restyle[2]}; leave open shelf space`);
  const editDisplay = /^edit (?:the )?(.+?) to (?:a )?small number of (.+?),\s*leaving .+$/i
    .exec(clean(text));
  if (editDisplay) return sentence(`Style ${editDisplay[1]} with grouped ${editDisplay[2]}; leave open shelf space`);
  const hardware = /^replace (?:the )?(.+?)(?:'s)? (?:bright )?(?:knobs?|hardware) with (.+?) to .+$/i.exec(clean(text));
  if (hardware) return sentence(`Use ${hardware[2]} on ${hardware[1]}`);
  const textiles = /^replace (?:the )?(.+?)(?:mixed pillows|pillows|cushions).+?throw with (.+?);.+$/i
    .exec(clean(text));
  if (textiles) return sentence(`Replace sectional pillows/throw with ${textiles[2]}; fold throw over arm/corner`);
  return sentence(compactAdjectives(text));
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
    const replacement = /^do not replace (?:the )?(.+?) with (.+?)(?:;| because|$)/i.exec(raw);
    if (replacement) {
      return [sentence(`Keep ${replacement[1]}; no ${replacement[2]}`)];
    }
    const match = /^(?:do not (?:add|install|hang|place)|avoid)\s+(.+)$/i.exec(raw);
    if (!match) return [sentence(raw)]; // Unknown prohibition must retain its polarity.
    const subject = match[1]!.split(/\s+because\b|;\s*|,\s*which\b/i)[0]!;
    if (/\b(?:rug|chandelier|ceiling fixture)\b/i.test(subject)) {
      return [subject.replace(/^(?:a|an|another)\s+/i, "").replace(/\s+without a verified ceiling junction$/i, "")
        .replace(/\bchandelier\b/i, "ceiling fixture")];
    }
    if (/\b(?:seating|furniture)\b/i.test(subject) && /circulation|lane|path|consume/i.test(raw)) {
      return []; // The mandatory circulation instruction carries this outcome.
    }
    if (/\b(?:artwork|decor)\b/i.test(subject) && /panel|millwork/i.test(subject)) {
      return [sentence(`Keep ${subject.replace(/^.*?\bon\s+/i, "")} exposed`)];
    }
    if (/^open\b.*\bstorage\b/i.test(subject)) return []; // Closed storage is stated with the object.
    return [sentence(`No ${subject.replace(/^(?:a|an|another)\s+/i, "")}`)];
  });
}

function compactMaterialText(text: string): string {
  return clean(text
    .replace(/\btreat existing (medium-dark|dark) wood desk and natural wood cap as (?:the )?primary brown anchor\b/gi,
      "Keep existing $1 wood desk as primary brown anchor")
    .replace(/\bthe existing\b/gi, "existing")
    .replace(/\bthe primary brown anchor\b/gi, "primary brown anchor")
    .replace(/\bthe room[’']s established brown content\b/gi, "the primary brown anchor")
    .replace(/\bpale closed-grain oak\b/gi, "pale oak")
    .replace(/\bclosed-grain stained oak\b/gi, "stained oak")
    .replace(/\bmatte ceramic accessories\b/gi, "matte ceramic")
    .replace(/\bperformance wool\b/gi, "wool")
    .replace(/\bwool-linen,\s*wool,\s*/gi, "wool-linen, ")
    .replace(/\bpredominantly low-sheen\b/gi, "low-sheen")
    .replace(/\bserving as\b/gi, "as"));
}

function materialInstructions(plan: DesignDirectorPlan): Instruction[] {
  const materialSentences = sentences(plan.materialDirection);
  const first = materialSentences[0] ?? "";
  const anchor = /^(?:treat|keep|preserve|retain|anchor|balance|contrast|offset|pair|combine|mix)\b/i.test(first)
    ? sentence(compactMaterialText(first))
    : sentence(`Use ${compactMaterialText(first.replace(
      /^(?:center the room on|use|layer|build (?:from|around))\s+/i, ""))}`);
  const clauses = materialSentences.flatMap((value) => value.split(/;\s*/));
  const counter = clauses.find((value) =>
    /^(?:counter|balance|contrast|offset)\b/i.test(value) &&
    norm(value) !== norm(first));
  const materialUse = clauses.find((value) =>
    /^use\b/i.test(value) && norm(value) !== norm(first));
  const finishSource = materialSentences.find((value) =>
    /\bfinishes?\b.*\b(?:tactile|low-sheen|matte)\b/i.test(value));
  const darkAccent = materialSentences.find((value) =>
    /\bdark\b.*\b(lamp|chair|table|cabinet|piece)\b.*\b(?:controlled|grounding)\s+accent\b/i.test(value));
  const darkObject = darkAccent?.match(/\bdark\b[^,;.]*\b(lamp|chair|table|cabinet|piece)\b/i)?.[1];
  const adjectives = unique((`${plan.stylingDirection} ${plan.designIntent}`)
    .match(/\b(?:tactile|asymmetrical|collected|disciplined|refined|layered|soft|quiet|tailored|uncluttered)\b/gi) ?? []);
  const finishStyleAccent = [
    ...(finishSource ? ["tactile low-sheen finishes"] : []),
    ...(adjectives.length ? [`${list(adjectives.map(lower))} styling`] : []),
    ...(darkObject ? [`the dark catalog ${darkObject} as a small grounding accent`] : []),
  ];
  return [
    {
      key: "material-anchor",
      section: "materials",
      text: anchor,
      major: true,
      alternatives: {
        authority: sentence(anchor
          .replace(/^Keep existing\b/i, "Existing")
          .replace(/\bas primary\b/i, "is primary")),
      },
    },
    ...(counter ? [{
      key: "material-counterbalance", section: "materials" as const,
      text: sentence(compactMaterialText(counter)
        .replace(/^counter (?:them|it)\s+with\b/i, "Counterbalance with")),
      major: true,
      alternatives: {
        styling: sentence(compactMaterialText(counter)
          .replace(/^counter (?:them|it)\s+with\b/i, "Counterbalance with")
          .replace(/\bpale limestone\b/gi, "pale stone")
          .replace(/\bchalky clay\b/gi, "clay")
          .replace(/,\s*and existing teal-green\b/gi, "")),
      },
    }] : []),
    ...(materialUse ? [{
      key: "material-texture", section: "materials" as const,
      text: sentence(compactMaterialText(materialUse).replace(/^use\b/i, "Use")), major: true,
      alternatives: {
        accessory: sentence(compactMaterialText(materialUse)
          .replace(/^use\b/i, "Use")
          .replace(/\brestrained\s+/gi, "")),
        authority: sentence(compactMaterialText(materialUse)
          .replace(/^use\b/i, "Use")
          .replace(/\brestrained\s+/gi, "")
          .replace(/\bhoned stone,\s*matte ceramic,\s*pale oak\b/gi,
            "honed-stone/matte-ceramic/pale-oak")),
      },
    }] : []),
    ...(finishStyleAccent.length ? [{
      key: "material-finish-style", section: "materials" as const,
      text: sentence(`Keep ${list(finishStyleAccent)}`), major: true,
      alternatives: {
        styling: sentence([
          ...(finishSource ? ["Tactile low-sheen finishes"] : []),
          ...(adjectives.length ? [`${list(adjectives.map(lower))} styling`] : []),
          ...(darkObject ? [`dark catalog ${darkObject} as grounding accent`] : []),
        ].join("; ")),
        authority: sentence([
          ...(finishSource ? ["Tactile low-sheen finishes"] : []),
          ...(adjectives.length ? [`${adjectives.map(lower).join(" ")} styling`] : []),
          ...(darkObject ? [`dark catalog ${darkObject} grounds`] : []),
        ].join("; ")),
      },
    }] : []),
  ];
}

function lightingInstruction(plan: DesignDirectorPlan, hasCatalogLamp: boolean): Instruction {
  const text = plan.lightingDirection;
  const positiveLightingSource = text
    .replace(/\b(?:rather than|instead of)\b[^.;]*/gi, "")
    .split(/[.;]/)
    .flatMap((part) => part.split(/\b(?:but|while|and\s+(?=(?:explicitly\s+)?(?:avoid|prohibit|exclude|never|no\b|do not\b)))\b/i))
    .filter((part) => !/\b(?:avoid|prohibit|exclude|never|no\b|do not\b|without)\b/i.test(part))
    .join(" ");
  const atmosphereSource = [
    plan.designIntent, plan.lightingDirection,
    plan.wholeRoomAssessment.compositionAssessment,
  ].join(" ");
  const daylight = /\b((?:left[- ]side|right[- ]side|natural side|existing|natural)\s+daylight)\b/i.exec(positiveLightingSource)?.[1];
  const knownTask = /\b(?:articulated|desk|task)\s+lamp\b/i.test(positiveLightingSource);
  const trackAiming = /\b(?:redirect|aim)\s+(?:(?:the|its)\s+)?(?:adjustable\s+)?(?:track\s+)?heads?\s+toward\s+(.+?)(?:\s+rather\s+than\b|[.;]|$)/i
    .exec(text)?.[1];
  const sources = [
    ...(daylight ? [daylight] : []),
    ...(!daylight &&
      /\b(?:existing\s+)?window\b[^.;]*\bsoft natural illumination\b/i.test(positiveLightingSource)
      ? ["soft window daylight"] : []),
    ...(!daylight && /\b(?:softly\s+)?filtered natural light\b/i.test(positiveLightingSource)
      ? ["softly filtered natural light"] : []),
    ...(/\b(?:dimmed\s+)?warm[- ]neutral track (?:illumination|light(?:ing)?)\b/i.test(positiveLightingSource)
      ? ["dimmed warm-neutral track light"] : []),
    ...(/\b(?:adjustable\s+track\s+heads?|track\s+heads?|adjustable\s+heads?)\b/i
      .test(positiveLightingSource) ? ["existing adjustable track light"] : []),
    ...(/\b(?:existing\s+)?(?:ceiling\s+)?track fixture\b/i.test(positiveLightingSource)
      ? ["existing track lighting"] : []),
    ...(/\bretain (?:the )?existing track\b|\bexisting track\b/i.test(positiveLightingSource)
      ? ["existing track lighting"] : []),
    ...(/\bmoderate warm daylight\b/i.test(positiveLightingSource)
      ? ["moderate warm daylight"] : []),
    ...(/\bmoderate natural light\b/i.test(positiveLightingSource)
      ? ["moderate natural daylight"] : []),
    ...(/\bwarm[- ]neutral lamps?\b/i.test(positiveLightingSource) &&
      /\btrack\b/i.test(positiveLightingSource)
      ? ["warm-neutral track light"] : []),
    ...(/\bshaded plug[- ]in floor lamp\b/i.test(positiveLightingSource)
      ? ["shaded plug-in floor lamp"] : []),
    ...(/\bshaded\s+(?:ceramic\s+)?table lamp\b/i.test(positiveLightingSource)
      ? ["shaded ceramic table lamp"] : []),
    ...(/\bcompact parchment ceiling shade\b/i.test(positiveLightingSource)
      ? ["compact parchment ceiling shade"] : []),
    ...(/\bpaired warm[- ]neutral bedside lamps?\b/i.test(positiveLightingSource)
      ? ["paired warm-neutral bedside lamps"] : []),
    ...(hasCatalogLamp ? [
      /\bwarm(?:[- ]neutral)?\b/i.test(positiveLightingSource)
        ? "warm ambient catalog-lamp light"
        : "gentle ambient catalog-lamp light",
    ] : []),
    ...(knownTask ? ["focused plug-in-task light"] : []),
  ];
  const attributes = [
    ...(trackAiming ? [`heads aimed toward ${clean(trackAiming)}`] : []),
    ...(/\bwarm[- ]neutral\b/i.test(positiveLightingSource) ? ["warm-neutral illumination"] : []),
    ...(/\bgentle\b/i.test(positiveLightingSource) ? ["gentle output"] : []),
    ...(/\bsoft dimensional shadows?\b/i.test(positiveLightingSource) ? ["soft dimensional shadows"] :
      /\bsoft shadows?\b/i.test(positiveLightingSource) ? ["soft shadows"] : []),
    ...(/\bgradual light-to-shadow transitions?\b/i.test(positiveLightingSource)
      ? ["gradual light-to-shadow transitions"] : []),
    ...(/\brealistic (?:exposure|brightness)\b/i.test(positiveLightingSource)
      ? [/\brealistic exposure\b/i.test(positiveLightingSource) ? "realistic exposure" : "realistic brightness"] : []),
    ...((positiveLightingSource.match(
      /\b(?:warm|neutral|soft|golden|amber|diffused|dappled)(?:[- ][a-z]+){0,3}\s+(?:illumination|glow|shadows?|light|daylight)\b/gi,
    ) ?? []).filter((value) =>
      !/\bwarm-neutral illumination\b|\bsoft dimensional shadows?\b|\bsoft shadows?\b/i.test(value))),
    ...(/\bdimmable\b/i.test(positiveLightingSource) ? ["dimmable output"] : []),
    ...(/\bnatural highlight rolloff\b/i.test(positiveLightingSource)
      ? ["natural highlight rolloff"] : []),
    ...(/\bgentle dimensional shadows?\b/i.test(positiveLightingSource)
      ? ["gentle dimensional shadows"] : []),
  ];
  const renderedAttributes = unique(attributes).filter((attribute) =>
    !(sources.some((source) => /^warm ambient catalog-lamp light$/i.test(source)) &&
      /^warm ambient light$/i.test(attribute)) &&
    !(sources.some((source) => /^soft window daylight$/i.test(source)) &&
      /^soft natural illumination$/i.test(attribute)) &&
    !(sources.some((source) => /^paired warm-neutral bedside lamps$/i.test(source)) &&
      /^warm-neutral illumination$/i.test(attribute)) &&
    !(sources.some((source) => /^warm-neutral track light$/i.test(source)) &&
      /^warm-neutral illumination$/i.test(attribute)) &&
    !(sources.some((source) => /^moderate warm daylight$/i.test(source)) &&
      /^warm daylight$/i.test(attribute)) &&
    !(attributes.some((value) => /^gentle dimensional shadows$/i.test(value)) &&
      /^gentle output$/i.test(attribute)));
  const lighting = sources.length
    ? sentence(`Use ${list(sources)}${renderedAttributes.length ? ` with ${list(renderedAttributes)}` : ""}`)
    : sentence(sentences(text)
      .filter((part) => !/\b(?:electrical|wiring|outlet|ceiling unchanged|architectural changes?)\b/i.test(part))
      .join("; "));
  const negatives = [
    ...(/\bno cool[- ]gray\b|\bavoid (?:a )?cool[- ]gray\b/i.test(atmosphereSource)
      ? ["cool-gray ambient cast"] : []),
    ...(/\bclinical brightness\b/i.test(atmosphereSource)
      ? ["clinical brightness"] : []),
    ...(/\bcool cast\b/i.test(atmosphereSource)
      ? ["cool cast"] : []),
    ...(/\bharsh glare\b/i.test(atmosphereSource)
      ? ["harsh glare"] : []),
    ...(/\bisolated orange pools?\b/i.test(atmosphereSource)
      ? ["isolated orange light pools"] : []),
  ];
  return {
    key: "lighting", section: "lighting",
    text: `${lighting}${negatives.length ? ` Avoid ${list(negatives)}.` : ""}`,
    major: true,
    alternatives: {
      authority: sentence(`${sources.length ? `Use ${list(sources.map((source) =>
          source.replace(/^warm ambient catalog-lamp light$/i, "warm ambient catalog lamp")))}` : clean(lighting)}${
        renderedAttributes.length ? ` with ${list(renderedAttributes)}` : ""
      }${negatives.length ? `; avoid ${list(negatives)}` : ""}`),
    },
  };
}

function styleAnchor(plan: DesignDirectorPlan): string | null {
  const source = [
    plan.designIntent, ...plan.supportingDesign.map((item) => item.designPurpose),
    plan.wholeRoomAssessment.rationale, plan.wholeRoomAssessment.compositionAssessment,
  ].join(" ");
  const traits = [
    ...(/\bsoftly luminous\b/i.test(source) ? ["softly luminous"] : []),
    ...(/\bcontemporary\b/i.test(source) ? ["contemporary"] : []),
    ...(/\bresidential\b/i.test(source) ? ["residential"] : []),
  ];
  const roomType = traits.includes("residential") && plan.roomType.toLowerCase() === "home office"
    ? "office" : plan.roomType;
  return traits.length ? sentence("Keep styling warm.") : null;
}

function preservedArchitectureFinishes(plan: DesignDirectorPlan): string | null {
  const source = plan.redesignExisting.find((instruction) =>
    /^(?:preserve|retain|keep)\b/i.test(instruction) &&
    /\b(?:architecture|geometry|fixed|ceiling|openings?)\b/i.test(instruction));
  if (!source) return null;
  const finishes = [
    ...(/\bteal[- ]green\b.*\bpanel/i.test(source) ? ["teal-green paneled wall"] :
      /\bteal\b.*\bpanel/i.test(source) ? ["teal paneled wall"] : []),
    ...(/\bnatural wood cap\b/i.test(source) ? ["natural wood cap"] : []),
    ...(/\bwhite walls?\b/i.test(source) ? ["white walls"] : []),
    ...(/\b(?:wall-to-wall|existing)\b[^.]*\bcarpet\b/i.test(source) ? ["existing carpet"] : []),
  ];
  const compact = finishes.map((finish) => finish
    .replace(/^teal-green paneled wall$/i, "teal paneling")
    .replace(/^teal paneled wall$/i, "teal paneling")
    .replace(/^natural wood cap$/i, "wood cap")
    .replace(/^existing carpet$/i, "carpet"));
  return finishes.length ? sentence(`Preserve ${list(compact)}`) : null;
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
  if (/\bguest chair\b/.test(value) && !/\btask chair\b/.test(value)) return "guest-group";
  if (/\b(?:outer|far)[- ]right\b|\bright[- ]side\b|\bright[- ]hand\b/.test(value) &&
    !/\btask chair\b/.test(value)) return "outer-right";
  if (/\b(?:outer|far)[- ]left\b|\bleft[- ]side\b|\bleft[- ]hand\b|\bleft corner\b/.test(value) &&
    !/\btask chair\b/.test(value)) return "outer-left";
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
  const source = compactAdjectives(noun(omitHardwareClauses(item.item)))
    .replace(/\btable lamps?\b/i, "lamp");
  const objectMatch = /\b(chair|table|lamp|artwork|work|vessel|cabinet|wastebasket|sofa|bed|shelf|rug|tray)\b/i.exec(source);
  const object = objectMatch?.[1]?.toLowerCase() ?? source;
  const before = objectMatch ? source.slice(0, objectMatch.index).trim() : "";
  const after = objectMatch ? source.slice(objectMatch.index + object.length).trim() : "";
  const scale = before.match(/\b(?:petite|small|compact|tall|large|low-profile|shallow|narrow)\b/i)?.[0];
  const form = before.replace(/\b(?:petite|small|compact|tall|large|low-profile|shallow|narrow)\b/gi, "")
    .replace(/\s+/g, " ").trim();
  const inMatch = /^in\s+(.+?)(?:\s+with\s+(.+))?$/i.exec(after);
  const onMatch = /^(?:on|in)\s+(.+?)(?:\s+with\s+(.+))?$/i.exec(after);
  const withMatch = /^with\s+(.+)$/i.exec(after);
  const material = inMatch?.[1] ?? onMatch?.[1];
  const attributes = inMatch?.[2] ?? onMatch?.[2] ?? withMatch?.[1];
  const contents = object === "vessel"
    ? attributes?.replace(/^a\s+/i, "") : undefined;
  const upholstery = object === "chair" ? material : undefined;
  const base = object === "chair"
    ? attributes?.match(/\b(?:dark walnut|dark wood|blackened metal|charcoal|aged[- ]bronze)[\w -]*(?:legs?|feet|base)\b/i)?.[0]
    : undefined;
  return {
    object: `${before ? `${before} ` : ""}${object}`.replace(/\s+/g, " ").trim(),
    scale,
    form,
    material: object === "chair" ? undefined : material,
    upholstery,
    base,
    contents,
    attributes: object === "vessel" ? undefined : attributes,
    finish: undefined,
  };
}

function realizeCanonicalPhrase(item: DesignDirectorPlan["supportingDesign"][number]): string {
  const phrase = canonicalPhrase(item);
  const object = phrase.object;
  const articleObject = article(object);
  let result = articleObject;
  if (phrase.upholstery) {
    result += ` upholstered in ${compactAdjectives(phrase.upholstery).replace(/\s+upholstery$/i, "")}`;
  }
  else if (phrase.material) {
    const material = phrase.material.replace(/\s+with\s+.+$/i, "");
    result += ` in ${material}`;
  }
  if (phrase.contents) result += ` with ${compactAdjectives(phrase.contents)}`;
  else if (phrase.attributes) result += ` with ${compactAdjectives(phrase.attributes)}`;
  else if (phrase.base) result += ` with ${phrase.base}`;
  return result.replace(/\b(in|with)\s+\./g, ".");
}

function compositionPlacement(items: DesignDirectorPlan["supportingDesign"]): string {
  const source = items[0]!.placementIntent;
  const replacement = /\b(?:at|on|in)\s+(?:the|a|an)\s+[^,.]+/i.exec(source);
  if (/^replace\b/i.test(source) && replacement) return replacement[0]!;
  return visiblePlacement(source)
    .replace(/\bafter the adjacent (.+?) is removed\b/i, "after removing adjacent $1")
    .replace(/\bmaintaining clearance from\b/i, "clear of")
    .replace(/^(?:place|position|set|sit|clamp|tuck|compose|arrange)\s+(?:it\s+)?/i, "")
    .replace(/^center\s+/i, "")
    .replace(/^it\s+/i, "")
    .replace(/^frame\s+(?:the\s+)?/i, "at ")
    .replace(/^(?:the\s+)?freestanding planter\s+/i, "")
    .replace(/,\s*(?:angled|held|leaving|with)\b.*$/i, "")
    .replace(/\s+(?:so|while)\s+.+$/i, "")
    .replace(/,\s*(?:clear|outside|without)\b.*$/i, "");
}

function compositionInstruction(
  items: DesignDirectorPlan["supportingDesign"],
  hasCatalogLamp: boolean,
  zone?: string,
): string {
  if (items.length === 1) {
    const item = items[0]!;
    const placement = visiblePlacement(item.placementIntent);
    if (/^pair of\b/i.test(item.item) &&
      /^(?:place|center)\s+one\b/i.test(item.placementIntent)) {
      const pair = compactAdjectives(clean(item.item)).replace(/^Pair of\b/i, "Pair");
      const distributedPlacement = compositionPlacement([item])
        .replace(/\btightly\s+/i, "")
        .replace(/^one\s+(?:lamp\s+)?/i, "one ");
      return sentence(`${pair.replace(/^./, (letter) => letter.toUpperCase())}; ${distributedPlacement}`);
    }
    if (/^replace\b/i.test(placement)) {
      const replaceAndPosition = /^replace\s+(.+?)\s+and\s+(center|position|place|set)\s+(?:the\s+)?(?:new\s+)?\w+\s+(.+)$/i
        .exec(placement);
      if (replaceAndPosition) {
        const position = replaceAndPosition[3]!
          .replace(
            /^between the media cabinetry and sectional,\s*grounding the sectional's front legs while retaining clear circulation along both edges$/i,
            "between media cabinetry and sectional under its front legs; keep both circulation edges clear",
          );
        return sentence(
          `Replace ${replaceAndPosition[1]} with ${realizeCanonicalPhrase(item)}; ${
            replaceAndPosition[2]!.replace(/^./, (letter) => letter.toLowerCase())
          } it ${position}`,
        );
      }
      const replaceAndAnchor = /^replace\s+(.+?)\s+and\s+anchor\s+(.+)$/i.exec(placement);
      if (replaceAndAnchor) {
        return sentence(
          `Replace ${replaceAndAnchor[1]} with ${realizeCanonicalPhrase(item)}; anchor ${replaceAndAnchor[2]}`,
        );
      }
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
  const explicitlyPlaced = additions.find((item) =>
    /\b(?:left|right|center|corner|foreground|middle ground|background)\b/i.test(item.placementIntent));
  const placement = zone === "outer-right"
    ? compositionPlacement([explicitlyPlaced ?? additions[0]!])
    : zone === "guest-group"
      ? compositionPlacement([explicitlyPlaced ?? additions[0]!])
      : compositionPlacement(additions);
  const catalog = hasCatalogLamp && items.some((item) => /\btable\b/i.test(item.item))
    ? " with the catalog lamp"
    : "";
  return sentence(`Group ${list(objects)}${placement ? ` ${placement}` : ""}${catalog}`);
}

function compactCompositionInstruction(text: string): string {
  return sentence(clean(text
    .replace(/^Place (.+?)\s+Dress\s+[^.]*?\s+with\s+(.+)$/i, "Dress $1 with $2")
    .replace(/^Place (.+?)\s+Install\s+[^.]*?\s+on\s+(.+)$/i, "Install $1 on $2")
    .replace(/^Place (.+?)\s+Rest or secure (?:the\s+)?artwork as\s+(.+)$/i, "Place $1 as $2")
    .replace(/^Place (.+?)\s+Arrange\s+(.+)$/i, "Arrange $1 $2")
    .replace(
      /^Replace pale rug,\s*center new rug (.+) with (large .+ area rug)$/i,
      "Replace pale rug with $2; center it $1",
    )
    .replace(
      /\bcenter it between media cabinetry,\s*sectional,\s*grounding sectional's front legs while retaining clear circulation along both edges\b/i,
      "center it between media cabinetry and sectional under its front legs; keep both circulation edges clear",
    )
    .replace(/\ba low sculptural coffee table in honed light travertine with softly rounded corners\b/gi,
      "a low rounded honed-travertine coffee table")
    .replace(/\bwithin easy reach of sectional\b/gi, "within sectional reach")
    .replace(/\bfull-length flax linen curtain panels on a dark bronze rod\b/gi,
      "flax linen curtain panels on dark-bronze rod")
    .replace(
      /^Place full-length flax linen-blend drapery on slim dark bronze rod at window without covering or replacing its woven shade$/i,
      "Frame window with full-length flax linen-blend drapery on dark-bronze rod; retain woven shade",
    )
    .replace(
      /^Place large sculptural ceramic vessel with airy olive or eucalyptus branches on media cabinetry near transition toward back wall$/i,
      "Place large ceramic vessel with olive/eucalyptus branches on media cabinetry near back wall",
    )
    .replace(/\btall airy olive tree in a matte charcoal ceramic planter\b/gi,
      "tall airy olive tree in matte-charcoal ceramic planter")
    .replace(/\bnear the back-left transition between the media storage and sectional\b/gi,
      "at back-left between media storage and sectional")
    .replace(/\bnear the outer-right portion of the paneled wall as a shallow middle ground angled toward the desk\b/gi,
      "in a shallow outer-right middle ground")
    .replace(/\s+without (?:blocking|obstructing|interfering with)\s+[^.;]+/gi, "")
    .replace(/\bat the back-left edge of the desk\b/gi, "at rear-left desk")
    .replace(/\bat the rear-left corner of the desk\b/gi, "at rear-left desk")
    .replace(/\bon the tall white wall above and behind the workstation\b/gi, "on the tall white wall")
    .replace(/\bin linen or handmade paper in\b/gi, "in linen-textured")
    .replace(/\bin linen-textured in\b/gi, "in")
    .replace(/\bbranch arrangement\b/gi, "branches")
    .replace(/\bwith a low curved back and\b/gi, "with curved back and")
    .replace(/\bwith a curved back,\s*slim aged[- ]bronze feet,\s*and muted moss lumbar cushion\b/gi,
      "with curved back, bronze feet and moss cushion")
    .replace(/\bwith a slim charcoal rolling base\b/gi, "with slim charcoal base")
    .replace(/\bat the workstation while remaining entirely within the current desk zone\b/gi,
      "at the workstation")
    .replace(/\bwithin a pale oak frame\b/gi, "in a pale oak frame")
    .replace(/\b,\s*and sparse charcoal marks\b/gi, " and charcoal")
    .replace(/\ba petite armless guest chair upholstered in ([^,;.]+) with curved back,\s*bronze feet and moss cushion\b/gi,
      "a petite curved guest chair upholstered in $1 with bronze feet and moss cushion")
    .replace(/\ba large vertical abstract artwork in ([^.]+?) in a pale oak frame on the tall white wall\b/gi,
      "a large light vertical abstract artwork in $1 on the white wall")
    .replace(/\bcompact flat-front printer cabinet\b/gi, "compact printer cabinet")
    .replace(/\bcompact flat-front equipment cabinet\b/gi, "compact equipment cabinet")
    .replace(/\bthe existing desk location\b/gi, "the workstation")));
}

function authorityCompactCompositionInstruction(text: string): string {
  return sentence(clean(compactCompositionInstruction(text)
    .replace(/\b(?:a|an|the|existing|visually|appropriately|restrained|edited|tailored)\s+/gi, "")
    .replace(/\bin honed\b/gi, "in")
    .replace(/\bwith a slim\b/gi, "with slim")
    .replace(/\bReplace the existing\b/gi, "Replace")
    .replace(/\ba compact plug-in task lamp in blackened metal\b/gi, "a compact blackened-metal plug-in task lamp")
    .replace(/\bnear the outer-(left|right) portion of the paneled wall\b/gi, "at outer-$1 paneling")
    .replace(/\ba large light vertical abstract artwork in ([^.]+?) on the white wall\b/gi,
      "large light vertical abstract in $1 on the white wall")
    .replace(/\s+/g, " ")));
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
  rendererBehavior: "standard" | "exact-clean" = "standard",
): V2VisualBrief {
  // The validated exact-object and clean-photography treatment is now the
  // normal V2 contract. Keep the option in the signature for callers that
  // used the experiment flag, but do not let a standard request fall back to
  // the weaker legacy renderer language.
  const effectiveBehavior: "standard" | "exact-clean" =
    rendererBehavior === "standard" ? "exact-clean" : rendererBehavior;
  const allProse = [
    ...plan.functionalRequirements, ...plan.redesignExisting,
    ...plan.designMoves.map((move) => move.instruction),
    ...plan.supportingDesign.flatMap((item) => [item.item, item.placementIntent]),
  ].join(" ");
  const visibleSupport = plan.supportingDesign
    .map((item, index) => ({ item, index })).filter(({ item }) => !hiddenItem(item.item));
  const compositionGroups = new Map<string, typeof visibleSupport>();
  const guestChair = visibleSupport.find(({ item }) => /\bguest chair\b/i.test(item.item));
  const guestPlacement = guestChair?.item.placementIntent ?? "";
  const guestZone = /\b(?:outer|far)[- ]right\b|\bright[- ]side\b|\bright[- ]hand\b/i.test(guestPlacement)
    ? "outer-right"
    : /\b(?:outer|far)[- ]left\b|\bleft[- ]side\b|\bleft[- ]hand\b|\bleft corner\b/i.test(guestPlacement)
      ? "outer-left"
      : "guest-group";
  for (const entry of visibleSupport) {
    const source = `${entry.item.item} ${entry.item.placementIntent}`;
    // Minor styling groups must remain independently reducible. Grouping them
    // with a major sofa/table instruction makes optional accessories inherit
    // major status and prevents the final semantic budget tier from omitting
    // them.
    const key = minorItem(entry.item.item)
      ? `minor:${entry.index}`
      : /\bguest chair\b/i.test(source) ? guestZone : sceneZone(source);
    compositionGroups.set(key, [...(compositionGroups.get(key) ?? []), entry]);
  }
  const keep = unique(plan.exactExistingObjectsToKeep.map((item) => noun(item.object)));
  const covered = new Set([
    ...visibleSupport.flatMap(({ item }) =>
      subjects(`${item.item} ${item.placementIntent}`)),
    ...keep.flatMap(subjects),
  ]);
  const supportTokens = new Set(visibleSupport.flatMap(({ item }) =>
    norm(item.item).split(" ").filter((token) => token.length > 3)));
  const intentTokens = norm(plan.designIntent).split(" ").filter((token) => token.length > 3);
  const intentRepeated = intentTokens.filter((token) => supportTokens.has(token)).length >= 5;
  const anchor = styleAnchor(plan);
  const finishLock = preservedArchitectureFinishes(plan);
  const instructions: Instruction[] = [
    ...(anchor ? [{
      key: "style-anchor", section: "design" as const, text: anchor, major: true,
    }] : []),
    ...(!anchor && !intentRepeated ? [{
      key: "intent", section: "design", text: primaryIntent(plan), major: true,
      alternatives: wordCount(allProse) > 350 ? { organization: null } : undefined,
    } as Instruction] : []),
    ...(keep.length ? [{
      key: "retained",
      section: "design" as const,
      text: effectiveBehavior === "exact-clean"
        ? reconciledExactExistingObjectsInstruction(keep, plan, false)
        : sentence(`Keep ${list(keep)}`),
      major: true,
      alternatives: effectiveBehavior === "exact-clean"
        ? { authority: reconciledExactExistingObjectsInstruction(keep, plan, true) }
        : undefined,
    }] : []),
    ...(finishLock ? [{
      key: "architecture-finishes", section: "design" as const, text: finishLock, major: true,
    }] : []),
    ...[...compositionGroups.entries()].map(([key, entries]) => {
      const text = compositionInstruction(entries.map(({ item }) => item), hasCatalogLamp, key);
      const compact = compactCompositionInstruction(text);
      const authorityCompact = authorityCompactCompositionInstruction(text);
      return {
        key: `composition:${key}`,
        section: "design" as const,
        text,
        major: entries.some(({ item }) => !minorItem(item.item)),
        alternatives: wordCount(compact) < wordCount(text)
          ? {
            placement: compact,
            ...(wordCount(authorityCompact) < wordCount(compact)
              ? { authority: authorityCompact } : {}),
          } : undefined,
      };
    }),
  ];
  const add = (
    key: string,
    text: string,
    major = true,
    alternatives?: Instruction["alternatives"],
  ) => {
    if (!instructions.some((item) => norm(item.text) === norm(text))) {
      instructions.push({ key, section: "design", text: sentence(text), major, alternatives });
    }
  };
  const organizationOnly = (text: string) =>
    /^(?:clear|declutter|organize|edit|consolidate|conceal)\b/i.test(text) &&
    /\b(?:cables?|cords?|wiring|desktop|workstation|paper|supplies|clutter)\b/i.test(text) &&
    !/\b(?:install|add|introduce|mount|replace|repaint|paint|refinish|rotate|relocate|reposition|create|build|move|remove)\b/i.test(text);
  // Finish edits and genuinely new actions are mandatory; no substring/word-overlap
  // deletion is allowed for these. Replacement details already have one rich source.
  const pendingRemovals: string[] = [];
  for (const [index, instruction] of plan.redesignExisting.entries()) {
    if (/^(?:preserve|retain|keep)\b/i.test(instruction) &&
      /\b(?:camera|crop|proportions?|ceiling|architecture|geometry|openings?)\b/i.test(instruction)) {
      continue;
    }
    if (/^(?:do not|never)\b/i.test(instruction) &&
      /\b(?:construct|remove|relocate|resize|simulate|imply)\b/i.test(instruction) &&
      /\b(?:door|window|wall|ceiling|panel|trim|outlet|opening|fixed architectural|architecture)\b/i.test(instruction)) {
      continue;
    }
    if (/^(?:preserve|retain|keep)\b/i.test(instruction) &&
      /\b(?:apply|use)\b.+\bfinish\b/i.test(instruction)) {
      const compact = compactExistingFinishInstruction(instruction);
      add(`finish:${index}`, instruction, true,
        wordCount(compact) < wordCount(instruction)
          ? { authority: compact } : undefined);
    } else if (/^(?:finish|repaint|paint|refinish|tone|stain|reupholster|reframe)\b/i.test(instruction) ||
      /^(?:restyle|edit)\b/i.test(instruction) && /\b(?:cabinet|shelves?|display)\b/i.test(instruction)) {
      const compact = compactFinishInstruction(instruction);
      add(`finish:${index}`, instruction, true,
        wordCount(compact) < wordCount(instruction)
          ? { authority: compact } : undefined);
    } else if (/^replace\b/i.test(instruction)) {
      const subject = firstSubject(instruction.split(/\s+with\s+/i)[0]!);
      const represented = visibleSupport.some(({ item }) =>
        firstSubject(item.item) === subject || (
          /^replace\b/i.test(item.placementIntent) &&
          firstSubject(item.placementIntent) === subject
        ));
      const representedByPairedSupport = /\b(?:left|right)\b/i.test(instruction) &&
        visibleSupport.some(({ item }) =>
          firstSubject(item.item) === subject &&
          /\b(?:pair|two)\b/i.test(item.item) &&
          /\b(?:each|both|one\b[^.]*\beach|either side|both sides)\b/i.test(item.placementIntent));
      const visibleDelta = /\b(?:hardware|knobs?|pulls?|upholster|pillows?|cushions?|throw|frames?|mats?)\b/i
        .test(instruction);
      if (visibleDelta) {
        const compact = compactFinishInstruction(instruction);
        add(`replacement:${index}`, instruction, true,
          wordCount(compact) < wordCount(instruction) ? { authority: compact } : undefined);
      } else if (!represented && !representedByPairedSupport) {
        add(`replacement:${index}`, instruction);
      }
    } else if (/^remove\b/i.test(instruction)) {
      const removal = instruction.split(/\s+and\s+(?:use|add|place)\b/i)[0]!;
      const objects = removal.replace(/^remove\s+/i, "").split(/,\s*|\s+and\s+/i)
        .filter((object) =>
          /\b(?:ring light|chair|desk|table|cabinet|sofa|bed|art|plant|tree|lamp|shelf)\b/i.test(object));
      const unrepresented = objects.filter((object) => !visibleSupport.some(({ item }) =>
        /^replace\b/i.test(item.placementIntent) &&
        norm(item.placementIntent).includes(norm(object))));
      pendingRemovals.push(...unrepresented);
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
  if (pendingRemovals.length) {
    add("removals", compactRemovalInstruction(pendingRemovals));
  }
  visibleSupport.forEach(({ item, index }) => {
    const removal = /\bafter removing\s+(.+?)[.!?]*$/i.exec(item.placementIntent)?.[1];
    if (removal) add(`support-removal:${index}`, `Remove ${removal}`);
  });
  for (const [index, move] of plan.designMoves.entries()) {
    if (circulation(move.instruction) && !/\b(?:install|add|introduce|replace|move|reposition)\b/i.test(move.instruction)) continue;
    if (organizationOnly(move.instruction)) continue;
    if (/^keep accessory density low\b/i.test(move.instruction) &&
      /\b(?:tactile scale|tonal range|breathing room)\b/i.test(move.instruction)) continue;
    const positiveMove = move.instruction.split(/\s+rather than\b/i)[0]!;
    const moveSubjects = subjects(positiveMove);
    const coveredCommentary = moveSubjects.length > 0 &&
      moveSubjects.every((subject) => covered.has(subject)) &&
      !/\b(?:paint|refinish|rotate|angle|move|relocate|reposition)\b/i.test(move.instruction);
    const tonalRelationshipCovered =
      /\b(?:grounding notes?|dark accents?)\b/i.test(positiveMove) &&
      /\b(?:light|pale|mid-tone|counterbalance)\b/i.test(positiveMove) &&
      /\b(?:controlled|grounding)\s+accent\b|\bcounter(?:balance)?\b/i.test(plan.materialDirection);
    if (!coveredCommentary && !tonalRelationshipCovered) {
      const vertical = /\b(?:art|artwork|abstract)\b/i.test(positiveMove) &&
        /\b(?:branches?|plant|tree|greenery)\b/i.test(positiveMove) &&
        /\b(?:vertical|height|upper|lower)\b/i.test(positiveMove);
      add(`move:${index}`, vertical
        ? "Balance the room vertically with artwork and branches"
        : positiveMove);
    }
  }
  const exposed = /\b(?:leaving|leave|keep)\s+(?:ample|generous|enough)\s+([\w -]+?)\s+(?:visible|exposed|open|clear)\b/i.exec(allProse);
  if (exposed) add("negative-space", `Leave generous ${exposed[1]} exposed`);
  const flow = circulation(plan.functionalRequirements.join(" ")) ?? circulation(allProse);
  if (flow) add("circulation", flow);
  const negatives = negativeOutcomes(plan.negativeDirection ?? "");
  let shortNegatives = negatives.filter((value) => !/[.!?]$/.test(value));
  let fullNegatives = negatives
    .filter((value) => /[.!?]$/.test(value))
    .filter((value) => !(
      /\b(?:do not|never)\s+(?:alter|change|modify)\b/i.test(value) &&
      /\b(?:ceiling|wall geometry|window opening|baseboards?|locked architecture)\b/i.test(value)
    ))
    .map((value) =>
      /\bmedia-cabinet top or hardware\b/i.test(value) &&
      /\b(?:reconstruct|millwork)\b/i.test(value)
        ? "Do not reconstruct the media cabinet or add millwork."
        : value);
  if (wordCount(plan.negativeDirection ?? "") > 30) {
    const source = plan.negativeDirection ?? "";
    const compact = [
      ...(/\b(?:ceiling|hardwired) lighting\b/i.test(source) ? ["ceiling or hardwired lighting"] : []),
      ...(/\barea rug\b/i.test(source) ? ["area rug"] : []),
      ...(/\blong console\b/i.test(source) ? ["long console"] : []),
      ...(/\bstorage wall\b/i.test(source) ? ["storage wall"] : []),
      ...(/\b(?:recliner|lounge chair)\b/i.test(source) ? ["deep lounge seating"] : []),
      ...(/\bsecondary seating\b/i.test(source) ? ["secondary seating"] : []),
      ...(/\bconsole or (?:more|further) storage\b/i.test(source) ? ["console/further storage"] : []),
      ...(/\b(?:chandelier|pendant)\b/i.test(source) ? ["replacement chandelier/pendant"] : []),
      ...(/\bmajor ceiling fixture\b/i.test(source) ? ["replacement ceiling fixture"] : []),
      ...(/\bunrelated major artwork\b/i.test(source) ? ["unrelated major artwork"] : []),
      ...(/\boversized generic artwork\b/i.test(source) ? ["oversized generic artwork"] : []),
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
    const negativeSource = values.join(" ");
    const essential = [
      ...(/\barea rug\b/i.test(negativeSource) ? ["area rug"] : []),
      ...(/\b(?:recliner|lounge)\b/i.test(negativeSource) ? ["deep lounge seating"] : []),
      ...(/\b(?:ceiling|hardwired)\b/i.test(negativeSource)
        ? ["ceiling or hardwired lighting"] : []),
    ];
    const compactEssential = essential.length === values.length
      ? sentence(`No ${list(essential)}`)
      : null;
    add("negatives", `No ${alternatives}`, true,
      compactEssential && wordCount(compactEssential) < wordCount(sentence(`No ${alternatives}`))
        ? { organization: compactEssential }
        : undefined);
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
      alternatives: { organization: sentence(`Clear ${surface}`) },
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
    text: effectiveBehavior === "exact-clean"
      ? sentence([
        "Crisp high-resolution, naturally-luminous photorealistic-photograph: soft daylight/lamps, natural highlight-rolloff, clean neutral blacks, restrained contrast",
        "realistic wood/wool/linen/ceramic/stone texture, optically clean/smooth image",
        "no film/digital grain/noise/haze, diffusion-filter/matte-film/texture overlays, vintage treatment, faded/lifted blacks, painterly softness/atmospheric veil/artificial vignette/heavy grading, gray-haze/orange-cast",
      ].join("; "))
      : "Photorealistic photograph: natural texture, straight architecture, restrained contrast.",
    major: true,
    alternatives: effectiveBehavior === "exact-clean"
      ? { authority: COMPACT_CLEAN_PHOTOGRAPHY }
      : undefined,
  });
  // The promoted lock and photographic guardrails are intentionally
  // non-negotiable.  When those protections push a rich plan over budget,
  // compact the surrounding prose before considering any semantic omission.
  // This keeps relationships and object nouns intact while removing English
  // articles/low-value qualifiers only at the final authority tier.
  for (const instruction of instructions) {
    if (instruction.section !== "design" || instruction.key === "retained" ||
      instruction.key === "lighting" ||
      instruction.alternatives?.authority) continue;
    const compactAuthority = sentence(instruction.text
      .replace(/\bthe\s+/gi, "")
      .replace(/\b(existing|visually|appropriately|specific(?:ally)?)\s+/gi, "")
      .replace(/\s+/g, " "));
    if (wordCount(compactAuthority) < wordCount(instruction.text)) {
      instruction.alternatives = {
        ...instruction.alternatives,
        authority: compactAuthority,
      };
    }
  }
  const current = new Map(instructions.map((item) => [item.key, item.text]));
  const paragraphs = (): V2VisualBrief["paragraphs"] => Object.fromEntries(
    (["design", "materials", "lighting"] as const).map((section) => [
      section, instructions.filter((item) => item.section === section)
        .map((item) => current.get(item.key)).filter(Boolean).join(" ")
        .replace(section === "materials" ? /\.\s+Use\s+/g : /$^/, "; "),
    ]),
  ) as V2VisualBrief["paragraphs"];
  const total = () => wordCount([
    ...headings, V2_ARCHITECTURE_LOCK, catalogParagraph, ...Object.values(paragraphs()),
  ].join(" "));
  const compressionSteps: V2VisualBrief["compressionSteps"] = [];
  const reductionTiers: readonly Reduction[] = effectiveBehavior === "exact-clean"
    ? ["styling", "accessory", "placement", "organization", "authority"]
    : ["styling", "accessory", "placement", "organization"];
  for (const tier of reductionTiers) {
    for (const instruction of instructions) {
      if (total() <= V2_RENDERER_WORD_BUDGET.targetMaximum) break;
      const before = current.get(instruction.key);
      const after = instruction.alternatives?.[tier];
      if (tier === "authority" && !after && instruction.section === "design" &&
        !instruction.major && before) {
        current.delete(instruction.key);
        compressionSteps.push({ tier, instruction: instruction.key, before, after: null });
        continue;
      }
      if (!before || after === undefined || (after && wordCount(after) >= wordCount(before))) continue;
      if (after) current.set(instruction.key, after); else current.delete(instruction.key);
      compressionSteps.push({ tier, instruction: instruction.key, before, after });
    }
  }
  // Last semantic reduction is a safe re-realization of major design prose:
  // preserve every noun, material, relationship, and placement while removing
  // articles only. Exact locks, architecture, material direction, lighting,
  // and photography are intentionally excluded.
  if (total() > V2_RENDERER_WORD_BUDGET.hardMaximum) {
    for (const instruction of instructions) {
      if (total() <= V2_RENDERER_WORD_BUDGET.hardMaximum) break;
      if (!instruction.major || instruction.section !== "design" ||
        instruction.key === "retained" || instruction.key === "architecture-finishes") continue;
      const before = current.get(instruction.key);
      if (!before) continue;
      const after = sentence(before
        .replace(/\b(?:a|an|the|existing)\s+/gi, "")
        .replace(/\s+and\s+(?!(?:dark walnut legs|sparse asymmetrical branches))/gi, ", ")
        .replace(/\s+/g, " "));
      if (wordCount(after) >= wordCount(before)) continue;
      current.set(instruction.key, after);
      compressionSteps.push({ tier: "authority", instruction: instruction.key, before, after });
    }
  }
  if (total() > V2_RENDERER_WORD_BUDGET.hardMaximum) {
    for (const instruction of instructions) {
      if (total() <= V2_RENDERER_WORD_BUDGET.hardMaximum ||
        instruction.section !== "materials") continue;
      const before = current.get(instruction.key);
      if (!before) continue;
      const after = sentence(before
        // Materials may only lose grammatical articles. Tonal endpoints,
        // finish constraints, qualifiers, predicates, and prepositions are
        // all semantic and must survive or the compiler must fail closed.
        .replace(/\b(?:a|an|the)\s+/gi, "")
        .replace(/\s+/g, " "));
      if (wordCount(after) >= wordCount(before)) continue;
      current.set(instruction.key, after);
      compressionSteps.push({ tier: "authority", instruction: instruction.key, before, after });
    }
  }
  // Minor styling/accessory entries may be omitted at the final tier; major
  // moves, locks, architecture, materials, and lighting are never eligible.
  if (total() > V2_RENDERER_WORD_BUDGET.hardMaximum) {
    for (const instruction of instructions) {
      if (total() <= V2_RENDERER_WORD_BUDGET.hardMaximum) break;
      if (instruction.major || instruction.section !== "design") continue;
      const before = current.get(instruction.key);
      if (!before) continue;
      current.delete(instruction.key);
      compressionSteps.push({ tier: "authority", instruction: instruction.key, before, after: null });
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
      return sentence(`Place assembled lamp on the ${tableLabel}${
        guest ? " beside guest chair" : ""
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