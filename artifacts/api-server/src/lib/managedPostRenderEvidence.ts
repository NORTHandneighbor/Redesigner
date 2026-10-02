import {
  postRenderQualityJsonSchema, normalisePostRenderQualityReport,
  hasCompleteRequiredVisibleInterventionResults, type CatalogGradeReference,
  type PostRenderQualityReport, type RequiredVisibleInterventionExpectation,
} from "./designImageQuality.js";
import { boundGradingSchema, parseBoundGradingResponse, GRADING_IMAGE_AUTHORITY, type buildGradingImageInputs } from "./gradingImageIdentity.js";
import { observationsJsonSchema, assessObservedLandmarks, parseGradingObservations, observationReasonCodes } from "./gradingObservations.js";
import { identifyRequirements, assessRequirementEvidence } from "./gradingRequirements.js";

type Inputs = ReturnType<typeof buildGradingImageInputs>;
type JsonCall = (name: string, system: string, content: unknown, schema: unknown) => Promise<unknown>;

export const OBSERVATION_AUTHORITY =
  "First observe the images independently. You have NOT been given intended furniture placements or an audit verdict. " +
  "Describe what is visibly there, not what a typical design would intend. Return report and imageBindings. " +
  "requiredVisibleInterventions must be empty. Report style/catalog fidelity and preliminary compliance, plus observations. " +
  "For every selected product record one object with its exact productId, full-frame normalized bounds [x,y,width,height], visibility, and observed location. " +
  "Also record actual visible unselected or unidentified movable objects with productId null; never omit an actually observed unknown object to obtain a pass. " +
  "If no additional movable objects are observed, add NO extra object entries; an empty additional inventory is valid. Never create a placeholder object to say 'none', 'no additional objects', or 'no unselected items'. " +
  "objects may be [] when there are no selected products to assess and no object observations; otherwise keep one visible, absent, or uncertain entry per selected product. " +
  "Use the productId as objectId for selected products. Absent objects have null bounds; occluded or ambiguous identity/location is uncertain. " +
  "For a specific checked object that is not present, use visibility absent and bounds null, never visible with [0,0,0,0]. " +
  "Every non-null bounds array must have positive width and height and remain inside the full image: x+width and y+height must not exceed 1. Visible objects require non-null bounds. Zero x or y at an image edge is valid; zero width or height is not. " +
  "Assign unique observationIds. Separately record observed spatial relationships between object IDs, product IDs, landmark:<landmarkId>, floor, or wall:back/left/right/front. " +
  "Keep object location separate from visible details: describe configuration, exposed backs, visible surface contents and components; explicitly note hidden or unresolved parts. " +
  "Wall names refer to the source room, not to the desired design. Distinguish exposed furniture backs, seating-facing sides, objects behind seating, and objects opposite its facing side. " +
  "Do not infer an opposite-wall location from an object's category or its usual purpose. If orientation/contact/relationship cannot be established, mark uncertain. " +
  "Assess each landmark separately: arch, window, exterior-door, vents (ALL instances), fan, wall-ceiling-boundaries. " +
  "Record sourceVisibility/outputVisibility and sourceInstanceCount/outputInstanceCount independently. Include ALL instances. Use normalized full-frame x/y anchors with the same instanceId and anchorId for corresponding points in both images. " +
  "For openings and vents include extent corners plus crown where applicable; for fan include mount and center; for wall/ceiling boundaries include corresponding endpoints and junctions. " +
  "Cover each visible instance, preserve point correspondence, and do not rescale/crop/recenter coordinates to make them match. " +
  "If a landmark is partially hidden, cropped, ambiguous, or point correspondence cannot be established, use uncertain. Use absent only for confidently absent features, not occlusion. " +
  "Absence in both views needs explicit inspection evidence; recognizable architecture alone does not establish matching framing. " +
  "Do not request another rendering pass.";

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
    `${OBSERVATION_AUTHORITY} Requested style: ${style}. ${fresh
      ? "Fresh-catalog policy: evaluate fixed finishes and removal of source movables; only selected catalog products may remain in output. Source-only objects are not retained output objects."
      : ""} ${GRADING_IMAGE_AUTHORITY}`,
    inputs.content, boundGradingSchema({
      ...base, required: [...base.required, "observations"],
      properties: {
        ...base.properties,
        requiredVisibleInterventions: { ...base.properties.requiredVisibleInterventions, maxItems: 0 },
        observations: observationsJsonSchema(references.map(r => r.productId)),
      },
    }, references, []));
  const observed = parseBoundGradingResponse(first, references, [], inputs.manifest);
  const report = normalisePostRenderQualityReport(observed.report, fresh);
  if (!report?.observations || report.requiredVisibleInterventions.length) throw new Error("Independent observed scene missing");
  const scene = parseGradingObservations(report.observations, references.map(r => r.productId));
  const landmarks = assessObservedLandmarks(scene);
  const cameraUncertain = observationReasonCodes(scene).includes("camera_landmark_coverage_uncertain");
  // Provider's blanket preservation statement cannot override anchor evidence.
  report.architectureFidelity = {
    preserved: !cameraUncertain && landmarks.every(l => l.outcome === "preserved"),
    confidence: Math.min(...scene.landmarks.map(l => l.confidence)),
    evidence: landmarks.map(l => `${l.landmarkId}: ${l.outcome}`).join("; ") +
      (cameraUncertain ? "; camera: uncertain (insufficient visible landmark coverage)" : ""),
  };
  if (report.freshCatalogCompliance && !report.architectureFidelity.preserved) {
    report.freshCatalogCompliance = {
      ...report.freshCatalogCompliance,
      status: landmarks.some(l => l.outcome === "changed") ? "fail" : "uncertain",
      cameraAndFixedArchitecturePreserved: false,
    };
  }
  if (!requirements.length) return {
    ...report, requirementExpectations: [], imageEvidence: observed.imageEvidence,
  };
  const ids = requirements.map(r => r.requirementId);
  const observationIds = [
    ...[...scene.objects, ...scene.relationships].map(o => o.observationId),
    ...scene.landmarks.map(l => `landmark:${l.landmarkId}`),
  ];
  const resultSchema = {
    type: "object", additionalProperties: false, required: ["requiredVisibleInterventions"],
    properties: { requiredVisibleInterventions: {
      type: "array", minItems: ids.length, maxItems: ids.length,
      items: {
        type: "object", additionalProperties: false,
        required: ["requirementId", "realization", "confidence", "evidence", "observationIds"],
        properties: {
          requirementId: { type: "string", enum: ids },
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
    "Return only requiredVisibleInterventions in report plus imageBindings. Do not invent locations, landmarks, relationships or observationIds to satisfy instructions. " +
    "Expected descriptions are application-owned display text: return requirementId instead of echoing descriptions. " +
    "A behind-seating observation does not satisfy an opposite-facing-side placement. Missing spatial evidence means requested/uncertain, not realized. " +
    GRADING_IMAGE_AUTHORITY,
    [{ type: "text", text: JSON.stringify({
      observations: scene, requirements, imageManifest: inputs.manifest,
      catalogImageBindings: observed.imageEvidence.bindings.catalogFindings,
    }) }], boundGradingSchema(resultSchema, references, ids));
  const bound = parseBoundGradingResponse(compared, references, ids, inputs.manifest);
  const rawResults = (bound.report as { requiredVisibleInterventions?: unknown }).requiredVisibleInterventions;
  if (!Array.isArray(rawResults)) throw new Error("Missing requirement comparison");
  const combined = normalisePostRenderQualityReport({
    ...report,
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
  return { ...combined, requirementExpectations: requirements, imageEvidence: bound.imageEvidence };
}