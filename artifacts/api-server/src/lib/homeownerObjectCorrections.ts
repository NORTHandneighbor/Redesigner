import assert from "node:assert/strict";
import type { PhotoRoomAnalysis, RoomPhotoObservations } from "./roomAnalysisPhoto.js";
type Located = RoomPhotoObservations["permanentFeatures"][number];
export interface HomeownerObjectCorrection {
  observationId: string; classification: "permanent" | "removable" | "unknown";
  provenance: "user-supplied"; updatedAt: string; originalObservation: Located;
}
/** Only disputed media/storage cabinetry can enter this review workflow.
 * Structural millwork, kitchen/bath installations and every other collection
 * remain protected, regardless of what a client sends.
 */
export function eligibleCabinetry(o: RoomPhotoObservations): Located[] {
  const protectedIds = new Set([...o.visibleWalls, ...o.windows, ...o.doorsAndOpenings,
    ...o.ceilingFixtures, ...o.circulationPaths].map(f => f.id));
  return o.permanentFeatures.filter(f => !protectedIds.has(f.id) && f.wallId &&
    o.visibleWalls.some(w => w.id === f.wallId) && f.position &&
    /\b(?:media|storage)\b/i.test(f.description ?? "") &&
    /\b(?:cabinetry|cabinets?)\b/i.test(f.description ?? "") &&
    !/\b(?:structural|load[ -]bearing|millwork|masonry|beam|column|stair|kitchen|bathroom|sink|plumbing|countertop|electrical|vent|fireplace)\b/i.test(f.description ?? ""));
}
export function correctedRoomAnalysis(
  analysis: PhotoRoomAnalysis, corrections: HomeownerObjectCorrection[] = [],
): PhotoRoomAnalysis {
  if (!corrections.length) return analysis;
  const result = structuredClone(analysis), o = result.observations;
  assert.equal(new Set(corrections.map(c => c.observationId)).size, corrections.length, "Duplicate object corrections");
  for (const c of corrections) {
    const original = eligibleCabinetry(analysis.observations).find(f => f.id === c.observationId);
    assert(original && c.provenance === "user-supplied", "This observation cannot be corrected as removable cabinetry");
    assert.deepEqual(c.originalObservation, original, "Correction belongs to a different observation");
    assert(["permanent", "removable", "unknown"].includes(c.classification), "Invalid object classification");
    if (c.classification !== "removable") continue;
    // Reuse only an observed cabinetry footprint on the same wall, not a new
    // wall/zone. No trustworthy footprint means no automatically accepted fit.
    const zones = o.usableFurnitureZones.filter(z => z.wallId === original.wallId &&
      /\b(?:media|storage|cabinetry|cabinet)\b/i.test(z.description ?? "") &&
      z.provenance === "visually-observed" && z.confidence === "high");
    if (zones.length !== 1) continue;
    const zone = zones[0];
    // A TV explicitly observed above the cabinetry is not on its floor
    // footprint. Preserve it in the inventory and instructions; do not clear
    // any unrelated or uncertain obstruction.
    zone.blockedBy = zone.blockedBy.filter(id => !o.existingFurniture.some(f =>
      f.id === id && f.wallId === original.wallId && f.provenance === "visually-observed" &&
      f.confidence === "high" && /^\s*(?:tv|television)\s*$/i.test(f.productType ?? "") &&
      /\babove\s+(?:the\s+)?cabinetry\b/i.test(f.description ?? "")));
    o.permanentFeatures = o.permanentFeatures.filter(f => f.id !== original.id);
    o.existingFurniture.push({ ...original, productType: "media storage cabinet", functionalRole: "media-storage", zoneId: zone.id });
  }
  return result;
}