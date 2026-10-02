import type { RoomPhotoObservations, FunctionalRole, Confidence, ObservationProvenance } from "./roomAnalysisPhoto.js";
import type { CustomerLayoutProduct } from "./roomLayoutPlan.js";

export interface ReplacementCandidate {
  id: string; role: FunctionalRole; source: "existing-furniture" | "window" | "ceiling-fixture" | "media-area";
  existingObjectIds: string[]; zoneId: string; wallId: string | null; position: string | null;
  description: string; confidence: Confidence; provenance: ObservationProvenance;
  replacesObject: boolean; requiresReview: boolean;
}
export interface ReplacementDecision {
  action: "replace" | "add" | "review"; candidate?: ReplacementCandidate; reason: string;
}

export function classifyFunctionalRole(text: string): FunctionalRole {
  if (/\b(curtain|curtains|drapes?|drapery|window treatment|blinds?|shades?)\b/i.test(text)) return "window-treatment";
  if (/\b(ceiling|pendant|chandelier)\b/i.test(text)) return "ceiling";
  if (/\b(rug|carpet)\b/i.test(text)) return "rug";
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
export function productFunctionalRole(p: Pick<CustomerLayoutProduct, "category" | "name">): FunctionalRole {
  const category = classifyFunctionalRole(p.category), name = classifyFunctionalRole(p.name);
  return category === "unknown" || category === "storage" && name === "media-storage" ? name : category;
}
export function existingFunctionalRole(f: RoomPhotoObservations["existingFurniture"][number]): FunctionalRole {
  if (f.functionalRole !== undefined) return f.functionalRole;
  const typed = classifyFunctionalRole(f.productType ?? "");
  return typed === "unknown" ? classifyFunctionalRole(f.description ?? "") : typed;
}

export function replacementCandidates(o: RoomPhotoObservations): ReplacementCandidate[] {
  const result: ReplacementCandidate[] = [];
  for (const f of o.existingFurniture) {
    const role = existingFunctionalRole(f);
    if (role === "unknown" || !f.description) continue;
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
  for (const f of o.ceilingFixtures) {
    result.push({ id: `fixture-${f.id}`, role: "ceiling", source: "ceiling-fixture", existingObjectIds: [f.id],
      zoneId: f.id, wallId: f.wallId, position: f.position, description: f.description ?? "Existing ceiling fixture",
      confidence: f.confidence, provenance: f.provenance, replacesObject: true,
      requiresReview: f.provenance !== "visually-observed" || ["unknown", "low"].includes(f.confidence) ||
        !f.position || /\b(fan|vent|sprinkler|detector)\b/i.test(f.description ?? "") });
  }
  // A media wall is a placement area, never permission to replace a built-in or TV.
  for (const f of o.permanentFeatures) if (/\b(tv|television|media|entertainment)\b/i.test(f.description ?? "") &&
    !result.some(c => c.role === "media-storage" && c.wallId === f.wallId)) {
    result.push({ id: `media-area-${f.id}`, role: "media-storage", source: "media-area", existingObjectIds: [],
      zoneId: f.id, wallId: f.wallId, position: f.position, description: `Media wall area: ${f.description}`,
      confidence: f.confidence, provenance: f.provenance, replacesObject: false, requiresReview: true });
  }
  return result;
}

function seatingKind(text: string) {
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
  const compatible = candidates.filter(c => c.role === role && (role !== "seating" ||
    !seatingKind(c.description) || !seatingKind(`${p.category} ${p.name}`) ||
    seatingKind(c.description) === seatingKind(`${p.category} ${p.name}`)));
  const named = compatible.filter(c => preference.includes(c.zoneId) || c.existingObjectIds.some(id => preference.includes(id)));
  const direct = compatible.filter(c => c.replacesObject);
  const eligible = named.length ? named : direct.length ? direct : compatible;
  if (!eligible.length) return { action: "add", reason: "No reliable same-role replacement target; evaluate an open photo zone." };
  if (eligible.length !== 1) return { action: "review", reason: "Several same-role replacement locations are visible; customer review required." };
  const candidate = eligible[0];
  if (candidate.requiresReview) return { action: "review", candidate, reason: "Replacement intent or mounting suitability is uncertain; customer review required." };
  const zone = o.usableFurnitureZones.find(z => z.id === candidate.zoneId);
  const otherBlockers = zone?.blockedBy.filter(id => !candidate.existingObjectIds.includes(id)) ?? [];
  const protectedIds = new Set([...o.permanentFeatures, ...o.doorsAndOpenings, ...o.circulationPaths].map(f => f.id));
  if (otherBlockers.some(id => protectedIds.has(id)))
    return { action: "review", candidate, reason: "Replacement footprint intersects protected architecture or circulation; customer review required." };
  return { action: candidate.replacesObject ? "replace" : "add", candidate,
    reason: candidate.replacesObject ? "Use the observed same-role footprint instead of requiring empty space."
      : "Use the observed mounting/media area without replacing its architecture." };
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