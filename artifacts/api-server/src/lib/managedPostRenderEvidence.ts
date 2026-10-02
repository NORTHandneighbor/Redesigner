import {
  postRenderQualityJsonSchema, normalisePostRenderQualityReport,
  hasCompleteRequiredVisibleInterventionResults, type CatalogGradeReference,
  type PostRenderQualityReport, type RequiredVisibleInterventionExpectation,
} from "./designImageQuality.js";
import { boundGradingSchema, parseBoundGradingResponse, GRADING_IMAGE_AUTHORITY, type buildGradingImageInputs } from "./gradingImageIdentity.js";
import { observationsJsonSchema, parseGradingObservations } from "./gradingObservations.js";
import { identifyRequirements, assessRequirementEvidence } from "./gradingRequirements.js";

type Inputs = ReturnType<typeof buildGradingImageInputs>;
type JsonCall = (name: string, system: string, content: unknown, schema: unknown) => Promise<unknown>;

export const OBSERVATION_AUTHORITY =
  "First observe the images independently. You have NOT been given intended furniture placements or an audit verdict. " +
  "Describe what is visibly there, not what a typical design would intend. Return report and imageBindings. " +
  "report contains ONLY observations. Return descriptive image facts and image identities, never quality scores, preservation/compliance verdicts, placement matches, or required-intervention results. " +
  "For every selected product record one object with its exact productId, full-frame normalized bounds [x,y,width,height], visibility, and observed location. " +
  "Also record actual visible unselected or unidentified movable objects with productId null; never omit an actually observed unknown object. " +
  "If no additional movable objects are observed, add NO extra object entries; an empty additional inventory is valid. Never create a placeholder object to say 'none', 'no additional objects', or 'no unselected items'. " +
  "objects may be [] when there are no selected products to assess and no object observations; otherwise keep one visible, absent, or uncertain entry per selected product. " +
  "Use the productId as objectId for selected products. Absent objects have null bounds; occluded or ambiguous identity/location is uncertain. " +
  "For a specific checked object that is not present, use visibility absent and bounds null, never visible with [0,0,0,0]. " +
  "Every non-null bounds array must have positive width and height and remain inside the full image: x+width and y+height must not exceed 1. Visible objects require non-null bounds. Zero x or y at an image edge is valid; zero width or height is not. " +
  "Assign unique observationIds. Separately record observed spatial relationships between object IDs, product IDs, landmark:<landmarkId>, floor, or wall:back/left/right/front. " +
  "Keep object location separate from visible details: describe configuration, exposed backs, visible surface contents and components; explicitly note hidden or unresolved parts. " +
  "Wall names refer to the source room, not to the desired design. Distinguish exposed furniture backs, seating-facing sides, objects behind seating, and objects opposite its facing side. " +
  "Every relationship has an explicit referenceFrame and referenceEvidence describing visible cues. camera-depth means nearer/farther from the camera ONLY; in-front-of in this frame NEVER means on the sofa's seating-facing side. " +
  "target-facing means relative to the target furniture's own orientation: behind is its exposed-back side; in-front-of/opposite is its seating-facing side. Establish the seating direction from visible seats, backs or arms, not camera proximity. " +
  "room-fixed means source-room walls, planar placement or contact; world-vertical means above/below/support. If the frame or seating orientation cannot be determined, referenceFrame and status must both be uncertain. " +
  "Do not infer an opposite-wall location from an object's category or its usual purpose. If orientation/contact/relationship cannot be established, mark uncertain. " +
  "Assess each landmark separately: arch, window, exterior-door, vents (ALL instances), fan, wall-ceiling-boundaries. " +
  "Record sourceVisibility/outputVisibility and sourceInstanceCount/outputInstanceCount independently. Include ALL instances. Use normalized full-frame x/y anchors with the same instanceId and anchorId for corresponding points in both images. " +
  "For openings and vents include extent corners plus crown where applicable; for fan include mount and center; for wall/ceiling boundaries include corresponding endpoints and junctions. " +
  "Cover each visible instance, preserve point correspondence, and do not rescale/crop/recenter coordinates to make them match. " +
  "Inspect each image independently; never copy coordinates from one image to the other. Distinct wall/ceiling boundaries require distinct traced segments, not the same repeated line under different IDs. Coordinates are approximate observations, not verified measurements. " +
  "If a landmark is partially hidden, cropped, ambiguous, or point correspondence cannot be established, use uncertain. Use absent only for confidently absent features, not occlusion. " +
  "Absence in both views needs explicit inspection evidence; recognizable architecture alone does not establish matching framing. " +
  "Do not request another rendering pass.";

export const OBSERVATION_IMAGE_AUTHORITY =
  "Observe generated-output (Image 2); source-room (Image 1) is the original room, not the output. " +
  "Catalog images are product identity references, not output inventory or permitted staging props. " +
  "Return only observations in report plus imageBindings. Bind catalog observations to generated-output and catalog:<productId>. " +
  "architectureSourceImageId identifies source-room; interventionFindings must be []. These identities are not verdicts.";

export function observationOnlyJsonSchema(references: readonly CatalogGradeReference[]) {
  return boundGradingSchema({
    type: "object", additionalProperties: false, required: ["observations"],
    properties: { observations: observationsJsonSchema(references.map(r => r.productId)) },
  }, references, []);
}

export function parseObservationOnlyResponse(raw: unknown, references: readonly CatalogGradeReference[], manifest: Inputs["manifest"]) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length !== 2 ||
    !("report" in raw) || !("imageBindings" in raw)) throw new Error("Invalid observation-only envelope");
  const observed = parseBoundGradingResponse(raw, references, [], manifest);
  const report = observed.report;
  if (!report || typeof report !== "object" || Array.isArray(report) ||
    Object.keys(report).length !== 1 || !("observations" in report)) {
    throw new Error("Observation-only report must contain observations only");
  }
  return { scene: structuredClone(parseGradingObservations(report.observations, references.map(r => r.productId))),
    imageEvidence: observed.imageEvidence };
}

/**
 * Two stages, neither retried: image observation without intended placements,
 * then a text-only comparison using frozen facts and the accepted requirements.
 * No observation is replaced by text from the intended design.
 */
export async function gradeFromFrozenObservations(
  inputs: Inputs, style: string, expectations: readonly RequiredVisibleInterventionExpectation[],
  references: readonly CatalogGradeReference[], fresh: boolean, call: JsonCall,
): Promise<PostRenderQualityReport> {
  const requirements = identifyRequirements(expectations);
  const base = postRenderQualityJsonSchema(fresh);
  const first = await call("post_render_observations",
    `${OBSERVATION_AUTHORITY} ${OBSERVATION_IMAGE_AUTHORITY}`,
    inputs.content.map(c => c.type === "text" && c.text === GRADING_IMAGE_AUTHORITY
      ? { type: "text", text: OBSERVATION_IMAGE_AUTHORITY } : c),
    observationOnlyJsonSchema(references));
  const observed = parseObservationOnlyResponse(first, references, inputs.manifest);
  const scene = observed.scene;
  const ids = requirements.map(r => r.requirementId);
  const observationIds = [
    ...[...scene.objects, ...scene.relationships].map(o => o.observationId),
    ...scene.landmarks.map(l => `landmark:${l.landmarkId}`),
  ];
  const resultSchema = {
    ...base,
    properties: { ...base.properties, requiredVisibleInterventions: {
      type: "array", minItems: ids.length, maxItems: ids.length,
      items: {
        type: "object", additionalProperties: false,
        required: ["requirementId", "realization", "confidence", "evidence", "observationIds"],
        properties: {
          requirementId: { type: "string", ...(ids.length ? { enum: ids } : {}) },
          realization: { type: "string", enum: ["requested", "realized", "misplaced", "missing"] },
          confidence: { type: "number", minimum: 0, maximum: 1 },
          evidence: { type: "string", minLength: 1, maxLength: 500 },
          observationIds: { type: "array", maxItems: 100, items: {
            type: "string", ...(observationIds.length ? { enum: observationIds } : {}),
          } },
        },
      },
    } },
  };
  const compared = await call("post_render_comparison",
    "You compare accepted requirements with independently frozen image observations. Identify requirements by stable requirementId, never echoed description text. " +
    "Return exactly one requiredVisibleInterventions result per requirementId, citing observationIds. " +
    "Realized requires evidence of the complete object and required relationship; use misplaced for contradictions, missing for observed absence, and requested for missing or uncertain evidence. Confidence alone establishes nothing. " +
    "This is TEXT-ONLY comparison. The only permitted observed facts are the attached frozen observations. " +
    "Return the complete comparison report plus imageBindings: style assessments, catalog fidelity, architecture fidelity, compliance when requested, and requiredVisibleInterventions. No observations may be rewritten or invented. " +
    "Expected descriptions are application-owned display text: return requirementId instead of echoing descriptions. " +
    "Spatial relations match only within the same explicit referenceFrame. camera-depth in-front-of cannot satisfy a target-facing opposite/in-front-of requirement. A behind-seating observation does not satisfy an opposite-facing-side placement. Missing orientation/frame evidence means requested/uncertain, not realized. " +
    "All model landmark coordinates and confidence are UNVERIFIED. No reliable independent geometry verification is attached: architectureFidelity.preserved and cameraAndFixedArchitecturePreserved must be false (not verified, not proof of change); compliance cannot pass. " +
    "Judge catalog placement_match only against an accepted placement requirement for that product; use 0 and explain unverified placement when none exists or its cited evidence is inadequate. Do not compare placement to catalog staging. " +
    "Assess only what the frozen descriptive facts support. Missing finish, removal, style or product-detail evidence must remain uncertain, never inferred from the desired policy or category. " +
    GRADING_IMAGE_AUTHORITY,
    [{ type: "text", text: JSON.stringify({
      observations: scene, requirements, requestedStyle: style, requireFreshCatalogCompliance: fresh,
      selectedProducts: references.map(({ productId, productName, requiredRole }) => ({ productId, productName, requiredRole })),
      imageManifest: inputs.manifest,
      catalogImageBindings: observed.imageEvidence.bindings.catalogFindings,
    }) }], boundGradingSchema(resultSchema, references, ids));
  const bound = parseBoundGradingResponse(compared, references, ids, inputs.manifest);
  if (!bound.report || typeof bound.report !== "object" || Array.isArray(bound.report) ||
    Object.keys(bound.report).length !== base.required.length ||
    !base.required.every(k => k in (bound.report as object))) throw new Error("Invalid comparison-only report");
  const rawResults = (bound.report as { requiredVisibleInterventions?: unknown }).requiredVisibleInterventions;
  if (!Array.isArray(rawResults)) throw new Error("Missing requirement comparison");
  for (const result of rawResults) {
    const fields = ["requirementId", "realization", "confidence", "evidence", "observationIds"];
    if (!result || typeof result !== "object" || Array.isArray(result) || Object.keys(result).length !== fields.length ||
      !fields.every(k => k in result)) throw new Error("Invalid requirement comparison fields");
  }
  const combined = normalisePostRenderQualityReport({
    ...(bound.report as Record<string, unknown>), observations: scene,
    requiredVisibleInterventions: rawResults.map(r => {
      const requirement = requirements.find(e => e.requirementId === r?.requirementId);
      if (!requirement) throw new Error("Unknown requirement ID");
      return { ...r, expectedDescription: requirement.expectedDescription };
    }),
  }, fresh);
  if (!combined || !hasCompleteRequiredVisibleInterventionResults(combined, requirements)) throw new Error("Incomplete requirement comparison");
  combined.requiredVisibleInterventions = combined.requiredVisibleInterventions.map(result => {
    const expected = requirements.find(e => e.requirementId === result.requirementId)!;
    const support = assessRequirementEvidence(result, expected, scene);
    if (result.realization !== "realized" || support === "verified") return result;
    return {
      ...result, realization: support === "contradicted" ? "misplaced" : "requested",
      evidence: `Application evidence check: ${support}. ${result.evidence}`.slice(0, 500),
    };
  });
  // Fail closed pending a separately validated, image-bound geometry verifier.
  // false here means NOT VERIFIED, not an assertion that architecture changed.
  combined.architectureFidelity = {
    preserved: false, confidence: 0,
    evidence: "Independent pixel geometry verification pending. Model anchors/confidence cannot approve architecture.",
  };
  if (combined.freshCatalogCompliance) combined.freshCatalogCompliance = {
    ...combined.freshCatalogCompliance,
    status: combined.freshCatalogCompliance.status === "fail" ? "fail" : "uncertain",
    cameraAndFixedArchitecturePreserved: false,
    evidence: `Architecture verification pending. ${combined.freshCatalogCompliance.evidence}`.slice(0, 500),
  };
  combined.catalogFidelity = combined.catalogFidelity.map(finding => {
    const placements = requirements.filter(r => r.productId === finding.product_id);
    const verified = placements.length > 0 && placements.every(p => combined.requiredVisibleInterventions.some(r =>
      r.requirementId === p.requirementId && r.realization === "realized" &&
      assessRequirementEvidence(r, p, scene) === "verified"));
    return verified ? finding : { ...finding, placement_match: 0,
      evidence: `Placement not verified against accepted product requirements. ${finding.evidence}`.slice(0, 500) };
  });
  return { ...combined, requirementExpectations: requirements, imageEvidence: bound.imageEvidence };
}