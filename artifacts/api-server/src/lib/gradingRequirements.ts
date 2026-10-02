import { createHash } from "node:crypto";
import { assessObservedLandmarks, type GradingObservations, type SpatialConstraint } from "./gradingObservations.js";
import type { RequiredVisibleInterventionExpectation, RequiredVisibleInterventionResult } from "./designImageQuality.js";

export function requirementId(expectation: RequiredVisibleInterventionExpectation): string {
  return expectation.requirementId ??
    `requirement:${createHash("sha256").update(expectation.expectedDescription.trim().replace(/\s+/g, " ")).digest("hex").slice(0, 24)}`;
}
export function identifyRequirements(expectations: readonly RequiredVisibleInterventionExpectation[]) {
  const requirements = expectations.map(e => ({ ...e, requirementId: requirementId(e) }));
  if (new Set(requirements.map(e => e.requirementId)).size !== requirements.length ||
    requirements.some(e => !e.requirementId.trim() || e.requirementId.length > 500)) throw new Error("Duplicate, empty or oversized requirement IDs");
  return requirements;
}

/** Compile constraints from accepted intent, never from the saved audit.
 * Unsupported prose remains for the grounded comparison; no guessed location
 * or room-specific exception is inserted.
 */
export function placementExpectations(
  selections: readonly { productId: string; placementIntent: string }[],
  products: readonly { id?: string; name: string }[],
): RequiredVisibleInterventionExpectation[] {
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return selections.map(selection => {
    const text = selection.placementIntent;
    const constraints: SpatialConstraint[] = [];
    const add = (relation: SpatialConstraint["relation"], targetId: string) =>
      constraints.push({ subjectId: selection.productId, relation, targetId,
        referenceFrame: relation === "beneath" ? "world-vertical" : targetId.startsWith("wall:") ? "room-fixed" : "target-facing" });
    for (const wall of ["back", "left", "right", "front"]) {
      if (new RegExp(`\\b(fac(?:e|es|ing)|oriented toward)\\b[^.;]{0,80}\\b${wall}[ -]wall\\b`, "i").test(text)) add("faces", `wall:${wall}`);
      if (new RegExp(`\\b(on|against|along)\\b[^.;]{0,80}\\b${wall}[ -]wall\\b`, "i").test(text)) add("against", `wall:${wall}`);
    }
    for (const product of products) {
      if (!product.id || product.id === selection.productId) continue;
      for (const [words, relation] of [["opposite", "opposite"], ["behind", "behind"], ["beneath|under", "beneath"], ["facing", "faces"]] as const) {
        if (new RegExp(`\\b(?:${words})\\s+(?:the\\s+)?(?:exact\\s+)?${escape(product.name)}`, "i").test(text)) add(relation, product.id);
      }
    }
    return {
      requirementId: `placement:${selection.productId}`, productId: selection.productId,
      expectedDescription: text, spatialConstraints: constraints,
    };
  });
}

/** A comparison must cite previously frozen facts. Claimed realization never
 * overrides a missing object, unknown relation, or a contradictory observation.
 */
export function assessRequirementEvidence(
  result: RequiredVisibleInterventionResult,
  expected: RequiredVisibleInterventionExpectation,
  scene: GradingObservations,
): "verified" | "contradicted" | "uncertain" {
  const cited = new Set(result.observationIds ?? []);
  const objects = scene.objects.filter(o => cited.has(o.observationId));
  const relations = scene.relationships.filter(r => cited.has(r.observationId));
  const available = new Set([...scene.objects, ...scene.relationships].map(o => o.observationId));
  for (const landmark of scene.landmarks) available.add(`landmark:${landmark.landmarkId}`);
  if (!cited.size || [...cited].some(id => !available.has(id))) return "uncertain";
  const landmarks = assessObservedLandmarks(scene).filter(l => cited.has(`landmark:${l.landmarkId}`));
  if (landmarks.some(l => l.outcome === "changed")) return "contradicted";
  if (landmarks.some(l => l.outcome === "uncertain")) return "uncertain";
  if (objects.some(o => o.visibility === "uncertain" || o.confidence < .8) ||
    relations.some(r => r.status !== "observed" || r.confidence < .8)) return "uncertain";
  if (expected.productId) {
    // A generic contact or camera-depth fact cannot verify an uncompiled
    // seating-side/location instruction. Do not let unrelated citations fill
    // in the missing accepted spatial frame.
    if (!expected.spatialConstraints?.length) return "uncertain";
    const object = objects.find(o => o.productId === expected.productId);
    if (!object) return "uncertain";
    if (object.visibility === "absent") return "contradicted";
    // Placement requirements always need an observed relationship, even when
    // their free-form intent cannot be completely compiled deterministically.
    if (!relations.some(r => (r.subjectId === expected.productId || r.subjectId === object.objectId) &&
      r.referenceFrame !== "camera-depth" && r.referenceFrame !== "uncertain")) return "uncertain";
  }
  for (const c of expected.spatialConstraints ?? []) {
    if (!c.referenceFrame || c.referenceFrame === "uncertain") return "uncertain";
    const match = relations.find(r => r.subjectId === c.subjectId && r.targetId === c.targetId &&
      r.referenceFrame === c.referenceFrame && r.relation === c.relation);
    if (!match) {
      const alternative = scene.relationships.find(r => r.subjectId === c.subjectId && r.targetId === c.targetId &&
        r.referenceFrame === c.referenceFrame && r.status === "observed" && ((c.relation === "opposite" && r.relation === "behind") ||
          (c.relation === "against" && r.relation === "near")));
      return alternative ? "contradicted" : "uncertain";
    }
  }
  return "verified";
}