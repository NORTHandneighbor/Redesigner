import type { RoomPhotoObservations, FunctionalRole, Confidence, ObservationProvenance } from "./roomAnalysisPhoto.js";
import type { CustomerLayoutProduct, CustomerLayoutProposal } from "./roomLayoutPlan.js";
import { resolveProductLightingRole } from "./productLightingRole.js";
import { deduplicateCeilingFixtures, type FixtureSourceObservation } from "./ceilingFixtureIdentity.js";
import type { HomeownerObjectCorrection } from "./homeownerObjectCorrections.js";
import type { CustomerChangeCategoryId } from "@workspace/catalog-browser";

export interface ReplacementCandidate {
  id: string; role: FunctionalRole; source: "existing-furniture" | "window" | "ceiling-fixture" | "media-area";
  existingObjectIds: string[]; zoneId: string; wallId: string | null; position: string | null;
  description: string; confidence: Confidence; provenance: ObservationProvenance;
  replacesObject: boolean; requiresReview: boolean;
  sourceObservations?: FixtureSourceObservation[];
  classificationCorrection?: HomeownerObjectCorrection;
}
export interface ReplacementDecision {
  action: "replace" | "add" | "review"; candidate?: ReplacementCandidate; reason: string;
}

/** Context describes location, not the identity of the object being replaced. */
function objectIdentity(text: string): string {
  return text.split(/\b(?:draped|on|over|under|beneath|beside|near|with|in front of)\b/i)[0];
}
type RoleEvidence = FunctionalRole | "decor";
function classifyRoleEvidence(text: string): RoleEvidence {
  if (/\b(blankets?|throw(?:s)?|pillows?|cushions?|baskets?|art(?:work)?|prints?|paintings?|vases?|sculptures?|decor|decorations?)\b/i.test(text))
    return "decor";
  if (/\b(curtain|curtains|drapes?|drapery|window treatment|blinds?|shades?)\b/i.test(text)) return "window-treatment";
  if (/\b(pendants?|chandeliers?|ceiling[ -](?:lights?|lighting|fixtures?)|track(?:[ -]style)? (?:lights?|lighting|fixtures?)|(?:semi[ -]?)?flush[ -](?:mount|mounted)[ -](?:ceiling[ -])?(?:lights?|lighting|fixtures?)|light fixture)\b/i.test(text)) return "ceiling";
  if (/\b(rug|carpet|floor covering)\b/i.test(text)) return "rug";
  if (/\b(tv|television|media|entertainment)\b/i.test(text)) return "media-storage";
  if (/\b(desk|workstation)\b/i.test(text)) return "work";
  if (/\bbed\b/i.test(text)) return "sleep";
  if (/\bdining\b/i.test(text)) return "dining";
  if (/\b(sofa|couch|sectional|chair|seating|armchair|loveseat)\b/i.test(text)) return "seating";
  if (/\b(storage|cubby|bookcase|cabinet|shelf|shelving|dresser)\b/i.test(text)) return "storage";
  if (/\b(console|foyer)\b/i.test(text)) return "console";
  if (/\b(table|ottoman)\b/i.test(text)) return "table";
  if (/\b(sconce|mirror|art|print|painting|wall-mounted|wall hanging)\b/i.test(text)) return "wall";
  if (/\b(lamp|sideboard|bench|stool)\b/i.test(text)) return "supporting";
  return "unknown";
}
export function classifyFunctionalRole(text: string): FunctionalRole {
  const role = classifyRoleEvidence(text);
  return role === "decor" ? "unknown" : role;
}
export function productFunctionalRole(p: Pick<CustomerLayoutProduct, "category" | "name">): FunctionalRole {
  // "decor" is also a broad catalog bucket for real curtains/lights; actual
  // blanket/pillow/art/basket identities still cannot inherit those roles.
  if (classifyRoleEvidence(p.name) === "decor" ||
    classifyRoleEvidence(p.category) === "decor" && !/^\s*decor(?:ation)?s?\s*$/i.test(p.category)) return "unknown";
  const category = classifyFunctionalRole(p.category), name = classifyFunctionalRole(p.name);
  const lighting = resolveProductLightingRole(p, category, name);
  if (lighting) return lighting.role;
  if (category !== "unknown" && name !== "unknown" && category !== name &&
    !(category === "storage" && name === "media-storage")) return "unknown";
  return category === "unknown" || category === "storage" && name === "media-storage" ? name : category;
}
export function existingFunctionalRole(f: RoomPhotoObservations["existingFurniture"][number]): FunctionalRole {
  const typed = classifyRoleEvidence(f.productType ?? "");
  const identity = classifyRoleEvidence(objectIdentity(f.description ?? ""));
  if (typed === "decor" || identity === "decor") return "unknown";
  const evidence = typed === "unknown" || typed === "storage" && identity === "media-storage" ? identity : typed;
  // A provider-declared role cannot override an incompatible object identity.
  if (f.functionalRole !== undefined)
    return evidence === f.functionalRole ? f.functionalRole : "unknown";
  return evidence;
}

/** Explicit role membership, never text similarity or incidental location words. */
export const REPLACEMENT_ROLE_COMPATIBILITY: Readonly<Record<FunctionalRole, readonly FunctionalRole[]>> = {
  seating: ["seating"], rug: ["rug"], "window-treatment": ["window-treatment"], ceiling: ["ceiling"],
  "media-storage": ["media-storage"], storage: ["storage", "media-storage"], table: ["table"],
  work: ["work"], sleep: ["sleep"], dining: ["dining"], wall: ["wall"],
  console: ["console"], supporting: ["supporting"], unknown: [],
};
export function isReplacementRoleCompatible(p: CustomerLayoutProduct, targetRole: FunctionalRole): boolean {
  const role = productFunctionalRole(p);
  if (!REPLACEMENT_ROLE_COMPATIBILITY[role].includes(targetRole)) return false;
  if (role === "storage" && targetRole === "media-storage") {
    const intent = p.placementPreference ?? "";
    return !/\b(?:do not|don't|never|avoid|keep|retain)\b/i.test(intent) &&
      /\b(?:replace|use|place)\b/i.test(intent) && /\b(?:media|tv|television|entertainment)\b/i.test(intent);
  }
  return true;
}
function suitableCeilingLight(description: string): boolean {
  const identity = objectIdentity(description);
  return classifyRoleEvidence(identity) !== "decor" &&
    /\b(light|lighting|pendant|chandelier|fixture)\b/i.test(identity) &&
    !/\b(fan|vent|sprinkler|detector|floor lamp|table lamp|desk lamp)\b/i.test(identity);
}

/** Only accessories visibly belonging to the replaced object can leave with it.
 * Sharing a zone, being decor, or being near furniture is not association evidence.
 */
export function isRemovableReplacementContent(
  o: RoomPhotoObservations, candidate: ReplacementCandidate, blockerId: string,
): boolean {
  const protectedObjects = [...o.visibleWalls, ...o.windows, ...o.permanentFeatures,
    ...o.doorsAndOpenings, ...o.ceilingFixtures, ...o.circulationPaths];
  if (protectedObjects.some(f => f.id === blockerId)) return false;
  const child = o.existingFurniture.find(f => f.id === blockerId);
  if (!child || child.provenance !== "visually-observed" || ["low", "unknown"].includes(child.confidence)) return false;
  const typed = classifyRoleEvidence(child.productType ?? "");
  const identity = classifyRoleEvidence(objectIdentity(child.description ?? ""));
  if (![typed, identity].includes("decor") ||
    [typed, identity].some(r => r !== "decor" && r !== "unknown") ||
    /\b(built[ -]in|fixed|permanent|mounted|bolted|attached|secured)\b/i.test(`${child.description} ${child.position}`))
    return false;
  const relations = [child.description, child.position].flatMap(text => {
    if (!text || /\b(?:not|never|no)\b/i.test(text)) return [];
    const relation = text.match(/\b(?:on|onto|atop|belonging to)\b\s+(.+)/i) ??
      (/\b(blanket|throw)\b/i.test(text) ? text.match(/\bover\b\s+(.+)/i) : null);
    // "On the floor beside a sofa" and "on the wall above a table" do not
    // establish ownership by that sofa/table.
    return relation ? [relation[1].split(/\b(?:beside|near|above|below|behind|beneath|under|next to|in front of|with)\b/i)[0].toLowerCase()] : [];
  });
  return relations.some(relation => {
    const parents = o.existingFurniture.filter(f => {
      if (f.id === child.id || existingFunctionalRole(f) === "unknown") return false;
      if (relation.includes(f.id.toLowerCase())) return true;
      const role = existingFunctionalRole(f);
      if (role === "seating")
        return seatingKind(`${f.productType ?? ""} ${f.description}`) === seatingKind(relation) &&
          seatingKind(relation) !== null;
      return role === "table" && /\b(table|ottoman)\b/i.test(relation) ||
        role === "work" && /\b(desk|workstation)\b/i.test(relation) ||
        role === "storage" && /\b(cabinet|shelf|shelving|bookcase|dresser)\b/i.test(relation);
    });
    // Ambiguous ownership never clears an obstruction.
    return parents.length === 1 && candidate.existingObjectIds.includes(parents[0].id);
  });
}

function replacementAllowedForCategories(candidate: ReplacementCandidate, categories: readonly CustomerChangeCategoryId[]): boolean {
  if (candidate.source === "media-area") return false;
  const text = candidate.description.toLowerCase();
  const has = (pattern: RegExp) => pattern.test(text);
  switch (candidate.role) {
    case "ceiling": return categories.includes("lighting");
    case "window-treatment": return categories.includes("window-treatments");
    case "rug": return categories.includes("rug");
    case "sleep": return categories.includes("bed");
    case "work": return categories.includes("desk") || categories.includes("office-chair");
    case "dining":
      return has(/\btable\b/) ? categories.includes("dining-table")
        : categories.includes("dining-chairs") || categories.includes("bar-seating");
    case "seating":
      if (has(/\b(?:sofa|couch|sectional|loveseat)\b/)) return categories.includes("sofa-sectional");
      if (has(/\b(?:office|task)\s+chair\b/)) return categories.includes("office-chair");
      if (has(/\b(?:dining|bar|counter)\s+(?:chair|stool)\b/))
        return categories.includes("dining-chairs") || categories.includes("bar-seating");
      if (has(/\b(?:outdoor|patio)\b/))
        return categories.includes("outdoor-seating") || categories.includes("bench-seating");
      return categories.includes("accent-chairs") || categories.includes("bench-seating");
    case "table":
      if (has(/\bcoffee\b/)) return categories.includes("coffee-table");
      if (has(/\b(?:side|end)\s+table\b/)) return categories.includes("side-tables");
      if (has(/\bdining\b/)) return categories.includes("dining-table");
      if (has(/\bdesk\b/)) return categories.includes("desk");
      if (has(/\bconsole\b/)) return categories.includes("console-table");
      return false;
    case "console": return categories.includes("console-table");
    case "storage":
      if (has(/\bdresser\b/)) return categories.includes("dresser");
      if (has(/\b(?:bookcase|bookshelf|shelving)\b/)) return categories.includes("storage-bookcase");
      if (has(/\bconsole\b/)) return categories.includes("console-table");
      return categories.includes("storage-bookcase") && has(/\b(?:storage|cabinet|shelf)\b/);
    case "wall":
      return has(/\bmirror\b/) ? categories.includes("bath-mirror") : categories.includes("wall-art");
    case "supporting":
      if (has(/\bbench\b/)) return categories.includes("bench-seating");
      if (has(/\b(?:bar|counter)\s+stool\b/)) return categories.includes("bar-seating");
      return categories.includes("lighting") && has(/\b(?:lamp|sconce)\b/);
    case "media-storage": return categories.includes("media-console") && candidate.source === "existing-furniture";
    case "unknown": return false;
  }
}

export function replacementCandidates(
  o: RoomPhotoObservations, changeCategories?: readonly CustomerChangeCategoryId[],
  keepCategories?: readonly CustomerChangeCategoryId[],
): ReplacementCandidate[] {
  const result: ReplacementCandidate[] = [];
  for (const f of o.existingFurniture) {
    const role = existingFunctionalRole(f);
    if (role === "unknown" || !f.description || role === "ceiling" &&
      !suitableCeilingLight(`${f.productType ?? ""} ${objectIdentity(f.description)}`)) continue;
    const zone = o.usableFurnitureZones.find(z => z.id === f.zoneId) ??
      o.usableFurnitureZones.find(z => z.blockedBy.includes(f.id));
    const tvOnly = role === "media-storage" && !/\b(storage|console|cabinet|unit|stand|shelving|sideboard)\b/i.test(`${f.productType} ${f.description}`);
    result.push({ id: `replacement-${f.id}`, role, source: tvOnly ? "media-area" : "existing-furniture",
      existingObjectIds: tvOnly ? [] : [f.id], zoneId: zone?.id ?? f.id, wallId: f.wallId ?? zone?.wallId ?? null,
      position: f.position ?? zone?.position ?? null, description: f.description,
      confidence: f.confidence, provenance: f.provenance, replacesObject: !tvOnly,
      requiresReview: f.provenance !== "visually-observed" || ["unknown", "low"].includes(f.confidence) || !(f.position ?? zone?.position) });
  }
  for (const w of o.windows) {
    if (result.some(c => c.role === "window-treatment" && c.wallId === w.wallId && w.wallId !== null)) continue;
    result.push({ id: `treatment-${w.id}`, role: "window-treatment", source: "window", existingObjectIds: [],
      zoneId: w.id, wallId: w.wallId, position: w.position, description: `Existing window: ${w.description ?? w.id}`,
      confidence: w.confidence, provenance: w.provenance, replacesObject: false,
      requiresReview: w.provenance !== "visually-observed" || ["unknown", "low"].includes(w.confidence) || !w.position });
  }
  const permanentLights = o.permanentFeatures.filter(f =>
    classifyFunctionalRole(objectIdentity(f.description ?? "")) === "ceiling" &&
    suitableCeilingLight(f.description ?? ""));
  for (const f of [...o.ceilingFixtures, ...permanentLights]) {
    // Membership in ceilingFixtures alone is not proof this is a light.
    if (classifyRoleEvidence(objectIdentity(f.description ?? "")) === "decor") continue;
    result.push({ id: `fixture-${f.id}`, role: "ceiling", source: "ceiling-fixture", existingObjectIds: [f.id],
      zoneId: f.id, wallId: f.wallId, position: f.position, description: f.description ?? "Existing ceiling fixture",
      confidence: f.confidence, provenance: f.provenance, replacesObject: true,
      requiresReview: f.provenance !== "visually-observed" || ["unknown", "low"].includes(f.confidence) ||
        !f.position || !suitableCeilingLight(f.description ?? ""),
      sourceObservations: [{ collection: o.ceilingFixtures.includes(f) ? "ceilingFixtures" : "permanentFeatures",
        observationId: f.id, description: f.description, position: f.position, wallId: f.wallId,
        confidence: f.confidence, provenance: f.provenance }] });
  }
  // A media wall is a placement area, never permission to replace a built-in or TV.
  for (const f of o.permanentFeatures) if (/\b(tv|television|media|entertainment)\b/i.test(f.description ?? "") &&
    !result.some(c => c.role === "media-storage" && c.wallId === f.wallId)) {
    result.push({ id: `media-area-${f.id}`, role: "media-storage", source: "media-area", existingObjectIds: [],
      zoneId: f.id, wallId: f.wallId, position: f.position, description: `Media wall area: ${f.description}`,
      confidence: f.confidence, provenance: f.provenance, replacesObject: false, requiresReview: true });
  }
  const deduplicated = deduplicateCeilingFixtures(result);
  const allowed = changeCategories?.length
    ? deduplicated.filter(candidate => replacementAllowedForCategories(candidate, changeCategories))
    : deduplicated;
  if (!keepCategories?.length) return allowed;
  return allowed.filter(candidate => !keepCategories.some(category => replacementAllowedForCategories(candidate, [category])));
}

function seatingKind(text: string) {
  text = objectIdentity(text);
  return /\b(sofa|couch|sectional|loveseat)\b/i.test(text) ? "sofa"
    : /\b(chair|armchair)\b/i.test(text) ? "chair" : null;
}
export function decideReplacement(
  p: CustomerLayoutProduct, candidates: ReplacementCandidate[], o: RoomPhotoObservations,
): ReplacementDecision {
  const role = productFunctionalRole(p);
  const preference = p.placementPreference ?? "";
  if (role === "unknown") return { action: "review", reason: "Product role is ambiguous; customer review required." };
  if (/\b(add|additional)\b|(?:keep|retain|do not replace|don't replace)\s+(?:the\s+)?existing/i.test(preference))
    return { action: "add", reason: "Customer requested an addition rather than replacement." };
  const compatible = candidates.filter(c => isReplacementRoleCompatible(p, c.role) &&
    // A TV/media area is not movable cabinetry. Explicit storage intent cannot
    // turn that area into an accepted cabinet replacement.
    !(role === "storage" && c.source === "media-area") &&
    classifyRoleEvidence(objectIdentity(c.description)) !== "decor" &&
    (role !== "ceiling" || suitableCeilingLight(c.description)) && (role !== "seating" ||
    !seatingKind(c.description) || !seatingKind(`${p.category} ${p.name}`) ||
    seatingKind(c.description) === seatingKind(`${p.category} ${p.name}`)));
  const named = compatible.filter(c => preference.includes(c.zoneId) || c.existingObjectIds.some(id => preference.includes(id)));
  const direct = compatible.filter(c => c.replacesObject);
  const eligible = named.length ? named : direct.length ? direct : compatible;
  if (!eligible.length) return { action: "add", reason: "No reliable same-role replacement target; evaluate an open photo zone." };
  if (eligible.length !== 1) return { action: "review", reason: "Several same-role replacement locations are visible; customer review required." };
  const candidate = eligible[0];
  if (candidate.requiresReview) return { action: "review", candidate, reason: "Replacement intent or mounting suitability is uncertain; customer review required." };
  if (role === "ceiling" && preference.split(/[.;\n]/).some(clause =>
    !/\b(?:do not|don't|never|without|avoid)\b/i.test(clause) &&
    /\b(?:move|relocate|reposition)\b|\b(?:new|different|another)\s+(?:ceiling\s+)?(?:location|position|connection|spot)\b/i.test(clause)))
    return { action: "review", candidate, reason: "A lighting replacement must use the observed existing connection; relocation requires architectural review." };
  const zone = o.usableFurnitureZones.find(z => z.id === candidate.zoneId);
  const otherBlockers = zone?.blockedBy.filter(id => !candidate.existingObjectIds.includes(id)) ?? [];
  const protectedIds = new Set([...o.visibleWalls, ...o.windows, ...o.permanentFeatures,
    ...o.doorsAndOpenings, ...o.circulationPaths].map(f => f.id));
  if (otherBlockers.some(id => protectedIds.has(id)))
    return { action: "review", candidate, reason: "Replacement footprint intersects protected architecture or circulation; customer review required." };
  return { action: candidate.replacesObject ? "replace" : "add", candidate,
    reason: candidate.replacesObject ? "Use the observed same-role footprint instead of requiring empty space."
      : "Use the observed mounting/media area without replacing its architecture." };
}

/** Old saved proposals must not bypass the current compatibility boundary. */
export function validateSavedReplacementRoles(
  o: RoomPhotoObservations, products: CustomerLayoutProduct[], proposal: CustomerLayoutProposal,
  changeCategories?: readonly CustomerChangeCategoryId[],
  keepCategories?: readonly CustomerChangeCategoryId[],
): void {
  const candidates = replacementCandidates(o, changeCategories, keepCategories);
  for (const item of proposal.items) {
    if (!("action" in item) || item.action !== "replace") continue;
    const p = products.find(p => p.id === item.productId);
    const expected = p ? decideReplacement(p, candidates, o) : undefined;
    if (!expected || expected.action !== "replace" || !expected.candidate ||
      expected.candidate.id !== item.replacementCandidateId) {
      throw new Error(`Incompatible saved replacement for ${item.productName}. Save measurements to replan from the saved analysis before preparing an image.`);
    }
  }
}

export function observedFocalWall(o: RoomPhotoObservations) {
  const media = [...o.existingFurniture, ...o.permanentFeatures].find(f => f.wallId &&
    f.provenance === "visually-observed" && !["low", "unknown"].includes(f.confidence) &&
    /\b(tv|television|media|entertainment)\b/i.test(f.description ?? ""));
  if (media) return { wallId: media.wallId, description: media.description ?? "Observed media wall",
    reason: "Visible TV/media evidence is evaluated as the likely focal wall, separately from the seating footprint." };
  const seatingOnly = o.focalArea.kind === "seating-zone" ||
    /\b(sofa|couch|sectional|seating)\b/i.test(o.focalArea.description ?? "") &&
    !/\b(tv|television|media|fireplace|art|built-in)\b/i.test(o.focalArea.description ?? "");
  return { wallId: seatingOnly ? null : o.focalArea.wallId,
    description: seatingOnly ? "Focal wall unknown; seating location alone is not focal-wall evidence." : o.focalArea.description ?? "Focal wall unknown",
    reason: seatingOnly ? "Seating zone and focal wall are distinct." : "Reported photo focal evidence; no unseen wall inferred." };
}