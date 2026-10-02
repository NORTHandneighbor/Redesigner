import { LANDMARK_IDS, type GradingObservations } from "../gradingObservations.js";
import { identifyRequirements } from "../gradingRequirements.js";
import type { CatalogGradeReference, PostRenderQualityReport, RequiredVisibleInterventionExpectation } from "../designImageQuality.js";
import { buildGradingImageInputs } from "../gradingImageIdentity.js";

/** Synthetic evidence for contract tests, NOT a verdict on any real image. */
export function syntheticScene(productIds: string[]): GradingObservations {
  return {
    objects: productIds.map(productId => ({
      observationId: `object:${productId}`, objectId: productId, productId,
      visibility: "visible", bounds: [.3, .4, .15, .15], location: "Visible on the floor.",
      details: "Visible surfaces and configuration are unobstructed.", confidence: .95,
    })),
    relationships: productIds.map(productId => ({
      observationId: `relation:${productId}`, subjectId: productId, targetId: "floor",
      relation: "on", status: "observed", evidence: "Visible contact with the floor.", confidence: .95,
      referenceFrame: "world-vertical", referenceEvidence: "Visible floor support, not camera depth.",
    })),
    landmarks: LANDMARK_IDS.map(landmarkId => ({
      landmarkId, sourceVisibility: "visible", outputVisibility: "visible",
      sourceInstanceCount: 1, outputInstanceCount: 1,
      sourceAnchors: [{ instanceId: "primary", anchorId: "top-left", x: .1, y: .2 }, { instanceId: "primary", anchorId: "top-right", x: .5, y: .2 }, { instanceId: "primary", anchorId: "bottom-left", x: .1, y: .4 }, { instanceId: "primary", anchorId: "bottom-right", x: .5, y: .4 }],
      outputAnchors: [{ instanceId: "primary", anchorId: "top-left", x: .1, y: .2 }, { instanceId: "primary", anchorId: "top-right", x: .5, y: .2 }, { instanceId: "primary", anchorId: "bottom-left", x: .1, y: .4 }, { instanceId: "primary", anchorId: "bottom-right", x: .5, y: .4 }],
      evidence: "Corresponding visible anchors.", confidence: .95,
    })),
  };
}
export function syntheticBindings(references: readonly CatalogGradeReference[], requirements: readonly RequiredVisibleInterventionExpectation[]) {
  return {
    evaluatedImageId: "generated-output" as const, architectureSourceImageId: "source-room" as const,
    catalogFindings: references.map(r => ({
      productId: r.productId, observedImageId: "generated-output" as const, referenceImageId: `catalog:${r.productId}`,
    })),
    interventionFindings: identifyRequirements(requirements).map(e => ({ requirementId: e.requirementId, observedImageId: "generated-output" as const })),
  };
}
export function addSyntheticEvidence(report: PostRenderQualityReport, references: readonly CatalogGradeReference[]) {
  const requirements = identifyRequirements(report.requiredVisibleInterventions.map(e => ({
    requirementId: e.requirementId, expectedDescription: e.expectedDescription,
  })));
  return {
    ...report, observations: syntheticScene(references.map(r => r.productId)), requirementExpectations: requirements,
    requiredVisibleInterventions: report.requiredVisibleInterventions.map((r, i) => ({
      ...r, requirementId: requirements[i].requirementId,
      observationIds: references.flatMap(ref => [`object:${ref.productId}`, `relation:${ref.productId}`]),
    })),
    imageEvidence: {
      manifest: buildGradingImageInputs("data:image/png;base64,AA==", "data:image/png;base64,AQ==",
        references.map(r => ({ ...r, url: "data:image/png;base64,Ag==" }))).manifest,
      bindings: syntheticBindings(references, requirements),
    },
  };
}