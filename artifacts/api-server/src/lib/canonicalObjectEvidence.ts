/** Shared, room-agnostic object identity rules for deterministic validation. */
const OBJECT_ALIASES: Array<[string, string]> = [
  ["sectional sofa", "sectional-sofa"], ["sectional", "sectional-sofa"],
  ["sofa", "sectional-sofa"], ["couch", "sectional-sofa"],
  ["built in media cabinet", "media-console"], ["built in media cabinetry", "media-console"],
  ["media storage cabinet", "media-console"],
  ["media cabinet", "media-console"], ["media cabinetry", "media-console"],
  ["media console", "media-console"], ["tv console", "media-console"], ["entertainment console", "media-console"],
  ["display cabinet", "display-cabinet"], ["display tower", "display-cabinet"],
  ["glass front cabinet", "display-cabinet"],
  ["display cabinetry", "display-cabinet"],
  ["display case", "display-cabinet"], ["storage case", "display-cabinet"],
  ["framed poster", "wall-art"], ["movie poster", "wall-art"], ["film poster", "wall-art"],
  ["art print", "wall-art"], ["wall art", "wall-art"], ["artwork", "wall-art"],
  ["gallery frames", "wall-art"], ["gallery frame", "wall-art"],
  ["decorative metal scroll", "wall-decor"], ["decorative metal wall piece", "wall-decor"],
  ["metal wall piece", "wall-decor"], ["metal wall decor", "wall-decor"],
  ["wall decoration", "wall-decor"], ["wall decor", "wall-decor"], ["wall sculpture", "wall-decor"],
  ["ceiling mounted light fixture", "ceiling-light"], ["ceiling mounted fixture", "ceiling-light"],
  ["ceiling light fixture", "ceiling-light"], ["ceiling light", "ceiling-light"],
  ["ceiling pendant shade", "ceiling-light"], ["ceiling pendant", "ceiling-light"],
  ["pendant light", "ceiling-light"], ["pendant fixture", "ceiling-light"],
  ["pendant", "ceiling-light"], ["chandelier", "ceiling-light"],
  ["track light", "ceiling-light"], ["track lighting", "ceiling-light"],
  ["track head", "ceiling-light"],
  ["window blind", "window-covering"], ["woven blind", "window-covering"],
  ["window shade", "window-covering"], ["woven shade", "window-covering"],
  ["window valance", "window-covering"], ["valance", "window-covering"],
  ["throw pillow", "throw-pillow"], ["accent pillow", "throw-pillow"],
  ["throw blanket", "throw-blanket"], ["area rug", "area-rug"], ["rug", "area-rug"],
  ["floating wall shelf", "wall-shelf"], ["wall shelf", "wall-shelf"], ["shelf", "wall-shelf"],
  ["window frame decor", "decorative-frame"], ["decorative frame", "decorative-frame"],
  ["mirror", "mirror"], ["wall mirror", "mirror"],
  ["table lamp", "table-lamp"], ["bedside lamp", "table-lamp"],
  ["window curtain", "curtain"], ["curtain panel", "curtain"], ["window panels", "curtain"], ["window panel", "curtain"],
  ["curtain", "curtain"], ["drape", "curtain"],
  ["laundry basket", "laundry-basket"], ["wire basket", "laundry-basket"],
  ["potted cactus", "plant"], ["cactus", "plant"], ["plant", "plant"],
  ["bed frame", "bed"], ["bedding", "bed"], ["bed", "bed"],
  ["flat screen tv", "television"], ["flat screen television", "television"],
  ["television", "television"], ["tv", "television"],
  ["window", "window"], ["door", "door"], ["doorway", "door"],
  ["hardwood flooring", "flooring"], ["wood flooring", "flooring"],
  ["carpet flooring", "flooring"], ["carpet", "flooring"], ["flooring", "flooring"],
  ["tile floor", "flooring"], ["floor", "flooring"],
  ["task chair", "chair"], ["dining chair", "chair"], ["armchair", "chair"], ["chair", "chair"],
  ["workstation", "desk"], ["work desk", "desk"], ["desk", "desk"],
  ["bedside table", "side-table"], ["nightstand", "side-table"], ["side table", "side-table"],
  ["dining table", "dining-table"], ["coffee table", "coffee-table"],
  ["ottoman", "coffee-table"], ["table", "table"],
  ["fireplace", "fireplace"], ["hearth", "fireplace"],
  ["vanity", "vanity"], ["bathroom vanity", "vanity"],
  ["console", "console"], ["console table", "console"],
  ["baseboard", "trim"], ["painted trim", "trim"], ["trim", "trim"],
  ["wall finish", "wall-finish"], ["wall", "wall-finish"],
  ["cabinet", "cabinet"], ["built in", "built-in"], ["millwork", "built-in"],
];

export function normalizedObjectWords(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\b(posters|prints|pillows|blankets|rugs|cabinets|cases|shades|blinds|televisions|curtains|drapes|baseboards|walls|lamps)\b/g,
      (word) => word.endsWith("s") ? word.slice(0, -1) : word);
}

/** Returns every distinct canonical identity explicitly named in a phrase. */
export function referencedCanonicalTypes(value: string): string[] {
  const normalized = normalizedObjectWords(value);
  const tokens = normalized.split(/\s+/);
  const found = OBJECT_ALIASES
    .sort(([a], [b]) => b.length - a.length)
    .filter(([name]) => {
      const phrase = normalizedObjectWords(name).split(/\s+/);
      return Array.from({ length: Math.max(0, tokens.length - phrase.length + 1) }, (_, start) => {
        if (tokens.slice(start, start + phrase.length).join(" ") !== normalizedObjectWords(name)) return false;
        const heads = new Set([
          "sofa", "couch", "sectional", "chair", "table", "desk", "cabinet", "console",
          "lamp", "bed", "bench", "cushion", "pillow", "cover",
        ]);
        return !((tokens[start - 1] && heads.has(tokens[start - 1]!)) ||
          (tokens[start + phrase.length] && heads.has(tokens[start + phrase.length]!)));
      }).some(Boolean);
    })
    .map(([, canonical]) => canonical);
  const distinct = [...new Set(found)];
  // Generic heads are useful only when no more specific identity was found.
  // Keeping both would turn one descriptive label into two operation targets.
  return distinct.filter((canonical) => {
    const hasSpecificCabinet = distinct.some((candidate) =>
      candidate === "media-console" || candidate === "display-cabinet");
    const hasSpecificTable = distinct.some((candidate) =>
      candidate === "side-table" || candidate === "dining-table" ||
      candidate === "coffee-table");
    const wallIsOnlyAQualifier = distinct.some((candidate) =>
      candidate === "window" || candidate === "door" ||
      candidate === "wall-shelf" || candidate === "wall-art" ||
      candidate === "wall-decor");
    const windowIsOnlyAQualifier = distinct.some((candidate) =>
      candidate === "decorative-frame" || candidate === "window-covering" ||
      candidate === "curtain") || /\bwindow\s+(?:frames?|panels?)\b/.test(normalized);
    if (canonical === "cabinet" && hasSpecificCabinet) return false;
    if (canonical === "built-in" && hasSpecificCabinet) return false;
    if (canonical === "table" && hasSpecificTable) return false;
    if (canonical === "wall-finish" && wallIsOnlyAQualifier) return false;
    if (canonical === "window" && windowIsOnlyAQualifier) return false;
    return true;
  });
}

export function canonicalizeObservedObject(value: string): { canonicalType: string } | null {
  const types = referencedCanonicalTypes(value);
  return types.length === 1 ? { canonicalType: types[0]! } : types.length > 1
    ? { canonicalType: types[0]! }
    : null;
}