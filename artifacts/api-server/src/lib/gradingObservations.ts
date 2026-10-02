/**
 * Evidence-first QC. These are observations, not accepted-plan instructions.
 * Coordinates are normalized to the FULL uncropped image; source/output anchor
 * IDs identify corresponding visible points, including every vent instance.
 */
export const LANDMARK_IDS = ["arch", "window", "exterior-door", "vents", "fan", "wall-ceiling-boundaries"] as const;
export const SPATIAL_RELATIONS = ["against", "faces", "opposite", "behind", "in-front-of", "beneath", "on", "clear-of", "aligned-with", "near"] as const;
export type SpatialRelation = typeof SPATIAL_RELATIONS[number];
export const SPATIAL_REFERENCE_FRAMES = ["camera-depth", "target-facing", "room-fixed", "world-vertical", "uncertain"] as const;
export type SpatialReferenceFrame = typeof SPATIAL_REFERENCE_FRAMES[number];
// Old persisted intent may lack a frame; it cannot verify a framed relationship.
export interface SpatialConstraint { subjectId: string; relation: SpatialRelation; targetId: string; referenceFrame?: SpatialReferenceFrame }
export interface ObservedObject {
  observationId: string; objectId: string; productId: string | null;
  visibility: "visible" | "absent" | "uncertain";
  bounds: number[] | null; location: string; details: string; confidence: number;
}
export interface ObservedRelationship extends SpatialConstraint {
  referenceFrame: SpatialReferenceFrame; referenceEvidence: string;
  observationId: string; status: "observed" | "uncertain"; evidence: string; confidence: number;
}
export interface LandmarkAnchor { instanceId: string; anchorId: string; x: number; y: number }
export interface ObservedLandmark {
  landmarkId: typeof LANDMARK_IDS[number];
  sourceVisibility: "visible" | "absent" | "uncertain";
  outputVisibility: "visible" | "absent" | "uncertain";
  sourceInstanceCount: number; outputInstanceCount: number;
  sourceAnchors: LandmarkAnchor[]; outputAnchors: LandmarkAnchor[];
  evidence: string; confidence: number;
}
export interface GradingObservations {
  objects: ObservedObject[]; relationships: ObservedRelationship[]; landmarks: ObservedLandmark[];
}
const text = { type: "string", minLength: 1, maxLength: 500 };
const unit = { type: "number", minimum: 0, maximum: 1 };
const visibility = { type: "string", enum: ["visible", "absent", "uncertain"] };
const object = (properties: Record<string, unknown>) => ({
  type: "object", additionalProperties: false, required: Object.keys(properties), properties,
});
const anchor = object({ instanceId: text, anchorId: text, x: unit, y: unit });
export function observationsJsonSchema(productIds: readonly string[]) {
  return object({
    objects: {
      type: "array", minItems: 0, maxItems: 60,
      description: "Actual object observations only, not empty-inventory summaries. No extra unselected entries are required. An empty array is valid when no selected products or object observations exist; each selected product still needs a visible, absent or uncertain entry.",
      items: object({
      observationId: text, objectId: text,
      productId: { anyOf: [{ type: "string", ...(productIds.length ? { enum: productIds } : {}) }, { type: "null" }] },
      visibility: {
        ...visibility,
        description: "Use absent for a specific checked object not present, with null bounds. Do not encode an absence summary as a visible placeholder.",
      },
      bounds: {
        description: "Full-frame [x,y,width,height]. Visible objects require non-null bounds. All non-null bounds require positive width and height, x+width<=1 and y+height<=1. Absent objects require null. These positional and cross-field constraints are enforced by application validation.",
        anyOf: [{ type: "array", minItems: 4, maxItems: 4, items: unit }, { type: "null" }],
      },
      location: text, details: text, confidence: unit,
    }) },
    relationships: { type: "array", maxItems: 100, items: object({
      observationId: text, subjectId: text, targetId: text,
      relation: { type: "string", enum: SPATIAL_RELATIONS }, status: { type: "string", enum: ["observed", "uncertain"] },
      referenceFrame: {
        type: "string", enum: SPATIAL_REFERENCE_FRAMES,
        description: "camera-depth: nearer/farther from camera only; target-facing: relative to target's seating-facing front/exposed back, not the camera; room-fixed: source room walls/contact; world-vertical: above/below/support. Unresolved orientation is uncertain.",
      },
      referenceEvidence: { ...text, description: "Visible cues establishing the chosen frame, especially target seating-facing orientation; explain missing cues for uncertain relationships." },
      evidence: text, confidence: unit,
    }) },
    landmarks: { type: "array", minItems: 6, maxItems: 6, items: object({
      landmarkId: { type: "string", enum: LANDMARK_IDS }, sourceVisibility: visibility, outputVisibility: visibility,
      sourceInstanceCount: { type: "integer", minimum: 0, maximum: 20 },
      outputInstanceCount: { type: "integer", minimum: 0, maximum: 20 },
      sourceAnchors: { type: "array", maxItems: 40, items: anchor },
      outputAnchors: { type: "array", maxItems: 40, items: anchor }, evidence: text, confidence: unit,
    }) },
  });
}
const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const string = (x: unknown): x is string => typeof x === "string" && x.trim().length > 0 && x.length <= 500;
const score = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1;
const visible = (x: unknown) => ["visible", "absent", "uncertain"].includes(String(x));
const keys = (x: Record<string, unknown>, expected: string[]) => Object.keys(x).length === expected.length &&
  expected.every(k => k in x);
export function parseGradingObservations(raw: unknown, productIds: readonly string[]): GradingObservations {
  if (!record(raw) || !keys(raw, ["objects", "relationships", "landmarks"]) ||
    !Array.isArray(raw.objects) || raw.objects.length > 60 ||
    !Array.isArray(raw.relationships) || raw.relationships.length > 100 ||
    !Array.isArray(raw.landmarks) || raw.landmarks.length !== LANDMARK_IDS.length) throw new Error("Missing observed scene evidence");
  const ids = new Set<string>(), objects = new Set<string>(), products = new Set<string>();
  // Intentional post-provider validation: the scalar array schema cannot
  // express per-position width/height or x+width/y+height constraints. Never
  // remove/coerce a provider's invalid "empty inventory" placeholder here.
  for (const o of raw.objects) {
    if (!record(o) || !keys(o, ["observationId", "objectId", "productId", "visibility", "bounds", "location", "details", "confidence"]) ||
      !string(o.observationId) || ids.has(o.observationId) || !string(o.objectId) || objects.has(o.objectId) ||
      !visible(o.visibility) || !string(o.location) || !string(o.details) || !score(o.confidence) ||
      !(o.productId === null || typeof o.productId === "string" && productIds.includes(o.productId) && !products.has(o.productId)) ||
      !(o.bounds === null || Array.isArray(o.bounds) && o.bounds.length === 4 && o.bounds.every(score) &&
        o.bounds[2] > 0 && o.bounds[3] > 0 && o.bounds[0] + o.bounds[2] <= 1.001 && o.bounds[1] + o.bounds[3] <= 1.001) ||
      (o.visibility === "visible" && o.bounds === null) || (o.visibility === "absent" && o.bounds !== null)) {
      throw new Error("Invalid or duplicate object observation");
    }
    if (o.productId !== null && o.objectId !== o.productId) throw new Error("Selected object/product identity mismatch");
    ids.add(o.observationId); objects.add(o.objectId);
    if (typeof o.productId === "string") products.add(o.productId);
  }
  if (products.size !== new Set(productIds).size) throw new Error("Missing selected product observations");
  const targetExists = (id: string) => objects.has(id) || productIds.includes(id) ||
    LANDMARK_IDS.some(l => id === `landmark:${l}`) || ["wall:back", "wall:left", "wall:right", "wall:front", "floor"].includes(id);
  for (const r of raw.relationships) {
    if (!record(r) || !keys(r, ["observationId", "subjectId", "targetId", "relation", "referenceFrame", "referenceEvidence", "status", "evidence", "confidence"]) ||
      !string(r.observationId) || ids.has(r.observationId) || !string(r.subjectId) || !targetExists(r.subjectId) ||
      !string(r.targetId) || !targetExists(r.targetId) || r.subjectId === r.targetId ||
      !SPATIAL_RELATIONS.includes(r.relation as SpatialRelation) ||
      !SPATIAL_REFERENCE_FRAMES.includes(r.referenceFrame as SpatialReferenceFrame) || !string(r.referenceEvidence) ||
      (r.referenceFrame === "uncertain" && r.status !== "uncertain") ||
      (["behind", "in-front-of"].includes(String(r.relation)) && !["camera-depth", "target-facing", "uncertain"].includes(String(r.referenceFrame))) ||
      (["opposite", "faces"].includes(String(r.relation)) && !["target-facing", "room-fixed", "uncertain"].includes(String(r.referenceFrame))) ||
      (r.referenceFrame === "target-facing" && !objects.has(String(r.targetId))) ||
      (["on", "beneath"].includes(String(r.relation)) && !["world-vertical", "uncertain"].includes(String(r.referenceFrame))) ||
      !["observed", "uncertain"].includes(String(r.status)) || !string(r.evidence) || !score(r.confidence)) {
      throw new Error("Invalid or unbound spatial observation");
    }
    ids.add(r.observationId);
  }
  const landmarks = new Set<string>();
  for (const l of raw.landmarks) {
    if (!record(l) || !keys(l, ["landmarkId", "sourceVisibility", "outputVisibility", "sourceInstanceCount", "outputInstanceCount", "sourceAnchors", "outputAnchors", "evidence", "confidence"]) ||
      !LANDMARK_IDS.includes(l.landmarkId as ObservedLandmark["landmarkId"]) || landmarks.has(String(l.landmarkId)) ||
      !visible(l.sourceVisibility) || !visible(l.outputVisibility) || !string(l.evidence) || !score(l.confidence)) throw new Error("Incomplete landmark observations");
    for (const [side, anchors] of [["source", l.sourceAnchors], ["output", l.outputAnchors]] as const) {
      if (!Array.isArray(anchors) || anchors.length > 40) throw new Error("Invalid landmark anchors");
      const names = new Set<string>();
      const instances = new Set<string>();
      for (const a of anchors) {
        if (!record(a) || !keys(a, ["instanceId", "anchorId", "x", "y"]) || !string(a.instanceId) ||
          !string(a.anchorId) || names.has(`${a.instanceId}:${a.anchorId}`) ||
          !score(a.x) || !score(a.y)) throw new Error("Invalid landmark coordinates");
        names.add(`${a.instanceId}:${a.anchorId}`); instances.add(a.instanceId);
      }
      const count = l[`${side}InstanceCount`];
      if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > 20 ||
        (l[`${side}Visibility`] === "visible" && (count === 0 || count !== instances.size)) ||
        (l[`${side}Visibility`] === "absent" && count !== 0)) throw new Error("Incomplete landmark instances");
      if (l[`${side}Visibility`] === "visible" && anchors.length === 0 ||
        l[`${side}Visibility`] === "absent" && anchors.length !== 0) throw new Error("Landmark visibility contradicts coordinates");
    }
    landmarks.add(String(l.landmarkId));
  }
  return raw as unknown as GradingObservations;
}

// Diagnostic consistency checks on MODEL CLAIMS, never a geometry verifier.
// Even matching complete anchors or absence claims cannot establish preservation.
export const LANDMARK_FRAME_TOLERANCE = 0.025;
export function assessObservedLandmarks(scene: GradingObservations): Array<{ landmarkId: string; outcome: "preserved" | "changed" | "uncertain"; evidence: string }> {
  return LANDMARK_IDS.map(landmarkId => {
    const l = scene.landmarks.find(x => x.landmarkId === landmarkId);
    if (!l || l.confidence < .8 || l.sourceVisibility === "uncertain" || l.outputVisibility === "uncertain") {
      return { landmarkId, outcome: "uncertain", evidence: "Landmark preservation cannot be established." };
    }
    if (l.sourceVisibility !== l.outputVisibility) return { landmarkId, outcome: "changed", evidence: l.evidence };
    if (l.sourceVisibility === "absent") return { landmarkId, outcome: "uncertain", evidence: "Model-reported absence is not independent architecture verification." };
    if (l.sourceInstanceCount !== l.outputInstanceCount) return { landmarkId, outcome: "changed", evidence: "Visible landmark instance count changed." };
    const key = (a: LandmarkAnchor) => `${a.instanceId}:${a.anchorId}`;
    if (landmarkId === "wall-ceiling-boundaries") {
      // Distinct boundary instances cannot be substantiated by repeating the
      // same polyline under different IDs. This is uncertainty, not proven drift.
      const repeatedBoundary = (anchors: LandmarkAnchor[]) => {
        const signatures = [...new Set(anchors.map(a => a.instanceId))].map(id =>
          JSON.stringify(anchors.filter(a => a.instanceId === id).map(a => [a.x, a.y]).sort()));
        return new Set(signatures).size !== signatures.length;
      };
      if (repeatedBoundary(l.sourceAnchors) || repeatedBoundary(l.outputAnchors)) {
        return { landmarkId, outcome: "uncertain", evidence: "Distinct boundary instances repeat identical model-generated geometry; pixel verification required." };
      }
    }
    const output = new Map(l.outputAnchors.map(a => [key(a), a]));
    // Single points cannot establish opening size/shape or wall boundaries.
    const minimum = landmarkId === "fan" ? 2 : ["window", "exterior-door", "vents"].includes(landmarkId) ? 4 : 3;
    const instances = new Set(l.sourceAnchors.map(a => a.instanceId));
    const insufficientExtent = (anchors: LandmarkAnchor[]) => [...instances].some(id => {
      const points = anchors.filter(a => a.instanceId === id);
      if (points.length < minimum) return true;
      const dx = Math.max(...points.map(p => p.x)) - Math.min(...points.map(p => p.x));
      const dy = Math.max(...points.map(p => p.y)) - Math.min(...points.map(p => p.y));
      return landmarkId === "wall-ceiling-boundaries" || landmarkId === "fan"
        ? Math.max(dx, dy) < .005 : Math.min(dx, dy) < .005;
    });
    if (insufficientExtent(l.sourceAnchors) || insufficientExtent(l.outputAnchors) ||
      l.sourceAnchors.length !== output.size ||
      l.sourceAnchors.some(a => !output.has(key(a)))) return { landmarkId, outcome: "uncertain", evidence: "Corresponding extent/shape anchors are incomplete." };
    const changed = l.sourceAnchors.some(a => {
      const b = output.get(key(a))!;
      return Math.abs(a.x - b.x) > LANDMARK_FRAME_TOLERANCE || Math.abs(a.y - b.y) > LANDMARK_FRAME_TOLERANCE;
    });
    return { landmarkId, outcome: changed ? "changed" : "uncertain", evidence: changed
      ? `Model-reported displacement, not independently measured: ${l.evidence}`
      : "Model-generated matching anchors are unverified; independent pixel geometry required." };
  });
}
export function observationReasonCodes(scene: GradingObservations): string[] {
  const reasons = new Set<string>();
  const landmarks = assessObservedLandmarks(scene);
  const visiblePreserved = landmarks.filter(l => l.outcome === "preserved" &&
    scene.landmarks.some(o => o.landmarkId === l.landmarkId && o.sourceVisibility === "visible" && o.outputVisibility === "visible"));
  if (visiblePreserved.length < 2 && !landmarks.some(l => l.outcome === "changed")) reasons.add("camera_landmark_coverage_uncertain");
  if (landmarks.some(l => l.outcome === "uncertain")) reasons.add("landmark_evidence_uncertain");
  if (landmarks.some(l => l.outcome === "changed")) reasons.add("observed_landmark_drift");
  if (scene.objects.some(o => o.visibility === "uncertain" || o.confidence < .8)) reasons.add("object_evidence_uncertain");
  if (scene.objects.some(o => o.productId && o.visibility === "absent")) reasons.add("observed_selected_product_missing");
  if (scene.objects.some(o => o.productId === null && o.visibility === "visible")) reasons.add("observed_unselected_object");
  if (scene.relationships.some(r => r.status === "uncertain" || r.confidence < .8)) reasons.add("spatial_evidence_uncertain");
  for (const r of scene.relationships) {
    const contradictory = scene.relationships.some(other => other !== r && other.subjectId === r.subjectId && other.targetId === r.targetId &&
      other.referenceFrame === r.referenceFrame &&
      ((r.relation === "behind" && ["opposite", "in-front-of"].includes(other.relation)) ||
        (r.relation === "clear-of" && other.relation === "on")));
    const absent = scene.objects.some(o => (o.objectId === r.subjectId || o.productId === r.subjectId ||
      o.objectId === r.targetId || o.productId === r.targetId) && o.visibility !== "visible");
    if (contradictory || absent) reasons.add("contradictory_spatial_evidence");
  }
  return [...reasons];
}