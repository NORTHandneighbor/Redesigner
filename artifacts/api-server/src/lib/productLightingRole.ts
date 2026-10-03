import type { FunctionalRole } from "./roomAnalysisPhoto.js";

export type LightingSubtype = "chandelier" | "pendant" | "ceiling-light" | "flush-mount" |
  "track-light" | "table-lamp" | "floor-lamp" | "desk-lamp" | "wall-sconce";
const patterns: Array<{ subtype: LightingSubtype; role: FunctionalRole; pattern: RegExp }> = [
  { subtype: "wall-sconce", role: "wall", pattern: /\b(?:sconces?|wall[ -](?:lights?|lamps?))\b/i },
  { subtype: "table-lamp", role: "supporting", pattern: /\btable[ -]lamps?\b/i },
  { subtype: "floor-lamp", role: "supporting", pattern: /\bfloor[ -]lamps?\b/i },
  { subtype: "desk-lamp", role: "supporting", pattern: /\bdesk[ -]lamps?\b/i },
  { subtype: "chandelier", role: "ceiling", pattern: /\bchandeliers?\b/i },
  { subtype: "pendant", role: "ceiling", pattern: /\bpendants?\b/i },
  { subtype: "flush-mount", role: "ceiling", pattern: /\b(?:semi[ -]?)?flush[ -](?:mount|mounted)\b/i },
  { subtype: "track-light", role: "ceiling", pattern: /\btrack(?:[ -]style)?[ -](?:ceiling[ -])?(?:lights?|lighting|fixtures?)\b/i },
  { subtype: "ceiling-light", role: "ceiling", pattern: /\bceiling[ -](?:lights?|lighting|fixtures?)\b/i },
];

/** Specific lighting identity refines a broad retailer bucket, never a
 * contradictory specific mounting identity or an unrelated furnishing role.
 * Returns null when ordinary non-lighting classification should handle it.
 */
export function resolveProductLightingRole(
  p: { name: string; category: string }, categoryRole: FunctionalRole, nameRole: FunctionalRole,
): { role: FunctionalRole; subtype: LightingSubtype | null } | null {
  const title = patterns.filter(e => e.pattern.test(p.name));
  const category = patterns.filter(e => e.pattern.test(p.category));
  const evidence = [...title, ...category];
  if (!evidence.length) return null;
  const roles = new Set(evidence.map(e => e.role));
  if (roles.size !== 1) return { role: "unknown", subtype: null };
  const role = evidence[0].role;
  const broadCategory = /^\s*(?:lamps?|lights?|lighting|light fixtures?|fixtures?|decor(?:ation)?s?|unknown)\s*$/i.test(p.category);
  // The legacy generic classifier reads "table lamp" as table and "desk lamp"
  // as work; the complete lighting identity is more specific than those words.
  const lampNoun = nameRole === "table" && title.some(e => e.subtype === "table-lamp") ||
    nameRole === "work" && title.some(e => e.subtype === "desk-lamp");
  const categoryLampNoun = categoryRole === "table" && category.some(e => e.subtype === "table-lamp") ||
    categoryRole === "work" && category.some(e => e.subtype === "desk-lamp");
  const broadTitle = /^\s*(?:lamps?|lights?|lighting|fixtures?)\s*$/i.test(p.name);
  if (!broadCategory && !categoryLampNoun && categoryRole !== "unknown" && categoryRole !== role ||
    !broadTitle && !lampNoun && nameRole !== "unknown" && nameRole !== role)
    return { role: "unknown", subtype: null };
  // Table and floor placement are contradictory even though both are supporting.
  if (evidence.some(e => e.subtype === "floor-lamp") &&
    evidence.some(e => e.subtype === "table-lamp" || e.subtype === "desk-lamp"))
    return { role: "unknown", subtype: null };
  return { role, subtype: (title[0] ?? category[0]).subtype };
}