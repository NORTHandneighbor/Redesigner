import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { buildGradingImageInputs } from "./gradingImageIdentity.js";
import { observationOnlyJsonSchema, parseObservationOnlyResponse, gradeFromFrozenObservations } from "./managedPostRenderEvidence.js";
import { assessObservedLandmarks, observationReasonCodes, parseGradingObservations, type ObservedRelationship } from "./gradingObservations.js";
import { assessRequirementEvidence, placementExpectations } from "./gradingRequirements.js";
import { evaluateFreshCatalogCompliance, normalisePostRenderQualityReport } from "./designImageQuality.js";
import { syntheticScene, syntheticBindings, addSyntheticEvidence } from "./testFixtures/gradingEvidence.js";

const savedDir = new URL("../../../../attached_assets/live-grading-20261002-two-stage-controlled/", import.meta.url);
async function savedEvidence() {
  const bytes = await readFile(new URL("stage-1-response-body.json", savedDir));
  const envelope = JSON.parse(JSON.parse(bytes.toString()).choices[0].message.content);
  const references = envelope.report.catalogFidelity.map((p: { product_id: string }) => ({
    productId: p.product_id, productName: p.product_id, requiredRole: "test",
    prominent: true, url: "data:image/png;base64,Ag==",
  }));
  // A synthetic comparison template, NOT a repaired observation response.
  const { observations: originalScene, ...comparisonTemplate } = envelope.report;
  return { bytes, envelope, originalScene, references, comparisonTemplate };
}
beforeEach(() => vi.stubGlobal("fetch", () => { throw new Error("Live network forbidden in separation regressions"); }));
afterEach(() => vi.unstubAllGlobals());

describe("observation/comparison separation — offline", () => {
  it("preserves the saved verdict-bearing request and rejects its response under the new observation contract", async () => {
    const { envelope, references } = await savedEvidence();
    const request = JSON.parse(await readFile(new URL("stage-1-request-body.json", savedDir), "utf8"));
    const old = request.response_format.json_schema.schema.properties.report.properties;
    expect(old.architectureFidelity.required).toContain("preserved");
    expect(old.freshCatalogCompliance.required).toContain("status");
    expect(old.catalogFidelity.items.required).toContain("placement_match");
    const schema = observationOnlyJsonSchema(references);
    expect(Object.keys(schema.properties.report.properties)).toEqual(["observations"]);
    expect(JSON.stringify(schema)).not.toMatch(/architectureFidelity|freshCatalogCompliance|placement_match|compositionStyleAssessment|holisticStyleAssessment|requiredVisibleInterventions/);
    expect(schema.properties.imageBindings.properties.interventionFindings.maxItems).toBe(0);
    const inputs = buildGradingImageInputs("data:image/png;base64,AA==", "data:image/png;base64,AQ==", references);
    expect(() => parseObservationOnlyResponse(envelope, references, inputs.manifest)).toThrow("observations only");
    const before = createHash("sha256").update(await readFile(new URL("stage-1-request-body.json", savedDir))).digest("hex");
    expect(before).toBe("a25686c89186470e195676b6eb9d7583dbe3df07f256479c3336f297372fa101");
  });
  it.each(["architectureFidelity", "freshCatalogCompliance", "catalogFidelity", "compositionStyleAssessment", "holisticStyleAssessment", "requiredVisibleInterventions"])(
    "rejects stage-one verdict field %s rather than silently discarding it", field => {
      const inputs = buildGradingImageInputs("data:image/png;base64,AA==", "data:image/png;base64,AQ==", []);
      expect(() => parseObservationOnlyResponse({
        report: { observations: syntheticScene([]), [field]: {} }, imageBindings: syntheticBindings([], []),
      }, [], inputs.manifest)).toThrow("observations only");
    });
  it("still rejects the exact saved zero-area object in an observations-only envelope before comparison", async () => {
    const { originalScene, references } = await savedEvidence();
    const inputs = buildGradingImageInputs("data:image/png;base64,AA==", "data:image/png;base64,AQ==", references);
    const call = vi.fn(async () => ({ report: { observations: originalScene }, imageBindings: syntheticBindings(references, []) }));
    await expect(gradeFromFrozenObservations(inputs, "style", [], references, true, call))
      .rejects.toThrow("Invalid or duplicate object observation");
    expect(call).toHaveBeenCalledOnce();
    expect(originalScene.objects.find((o: { observationId: string }) => o.observationId === "obs-4").bounds).toEqual([0, 0, 0, 0]);
  });
  it("always runs comparison, even with no placement requirements; stage one has no intended-style or policy grading", async () => {
    const { references, comparisonTemplate } = await savedEvidence();
    const scene = syntheticScene(references.map((r: { productId: string }) => r.productId));
    const inputs = buildGradingImageInputs("data:image/png;base64,AA==", "data:image/png;base64,AQ==", references);
    const call = vi.fn(async (name, prompt, content, schema) => {
      if (name === "post_render_observations") {
        expect(JSON.stringify({ prompt, content })).not.toContain("secret-requested-style");
        expect(prompt).not.toContain("Fresh-catalog policy:");
        return { report: { observations: scene }, imageBindings: syntheticBindings(references, []) };
      }
      expect(name).toBe("post_render_comparison");
      expect(JSON.stringify(content)).toContain("secret-requested-style");
      expect(JSON.stringify(content)).not.toContain("image_url");
      expect(schema.properties.report.properties).toHaveProperty("architectureFidelity");
      expect(schema.properties.report.properties).toHaveProperty("freshCatalogCompliance");
      expect(schema.properties.report.properties.catalogFidelity.items.properties).toHaveProperty("placement_match");
      expect(schema.properties.report.properties.requiredVisibleInterventions.maxItems).toBe(0);
      return { report: { ...comparisonTemplate, requiredVisibleInterventions: [] }, imageBindings: syntheticBindings(references, []) };
    });
    const result = await gradeFromFrozenObservations(inputs, "secret-requested-style", [], references, true, call);
    expect(call).toHaveBeenCalledTimes(2);
    expect(result.observations).toEqual(scene);
    expect(result.architectureFidelity).toMatchObject({ preserved: false, confidence: 0 });
    expect(result.freshCatalogCompliance?.status).toBe("uncertain");
    expect(result.catalogFidelity.every(f => f.placement_match === 0)).toBe(true);
    expect(evaluateFreshCatalogCompliance(result, references).outcome).toBe("uncertain");
  });
  it("rejects comparator attempts to overwrite frozen observations", async () => {
    const { references, comparisonTemplate } = await savedEvidence();
    const scene = syntheticScene(references.map((r: { productId: string }) => r.productId));
    const inputs = buildGradingImageInputs("data:image/png;base64,AA==", "data:image/png;base64,AQ==", references);
    const call = vi.fn(async name => ({
      report: name === "post_render_observations" ? { observations: scene }
        : { ...comparisonTemplate, requiredVisibleInterventions: [], observations: scene },
      imageBindings: syntheticBindings(references, []),
    }));
    await expect(gradeFromFrozenObservations(inputs, "style", [], references, true, call)).rejects.toThrow("Invalid comparison-only report");
  });
});

describe("explicit spatial frames", () => {
  const relation = (referenceFrame: ObservedRelationship["referenceFrame"], name: ObservedRelationship["relation"]): ObservedRelationship => ({
    observationId: `${referenceFrame}:${name}`, subjectId: "table", targetId: "seat", relation: name,
    referenceFrame, referenceEvidence: referenceFrame === "camera-depth" ? "Table occludes the sofa in the camera view." : "Visible seating cushions and exposed back establish the seating direction.",
    status: referenceFrame === "uncertain" ? "uncertain" : "observed", evidence: "Visible spatial relationship.", confidence: .99,
  });
  const expected = placementExpectations([{ productId: "table", placementIntent: "Place the table opposite the Seat." }], [{ id: "seat", name: "Seat" }])[0];
  it("camera-relative front and seating-relative behind can coexist without contradiction", () => {
    const scene = syntheticScene(["table", "seat"]);
    scene.relationships.push(relation("camera-depth", "in-front-of"), relation("target-facing", "behind"));
    expect(parseGradingObservations(scene, ["table", "seat"])).toEqual(scene);
    expect(observationReasonCodes(scene)).not.toContain("contradictory_spatial_evidence");
    const result = { realization: "realized" as const, confidence: .99, evidence: "Claim", expectedDescription: expected.expectedDescription,
      observationIds: ["object:table", "camera-depth:in-front-of", "target-facing:behind"] };
    expect(assessRequirementEvidence(result, expected, scene)).toBe("contradicted");
  });
  it("camera-relative front alone cannot satisfy a seating-facing placement", () => {
    const scene = syntheticScene(["table", "seat"]);
    scene.relationships.push(relation("camera-depth", "in-front-of"));
    expect(assessRequirementEvidence({ realization: "realized", confidence: 1, evidence: "Claim", expectedDescription: expected.expectedDescription,
      observationIds: ["object:table", "camera-depth:in-front-of"] }, expected, scene)).toBe("uncertain");
  });
  it("uncompiled seating intent cannot pass using unrelated floor contact plus camera-depth evidence", () => {
    const scene = syntheticScene(["table", "seat"]);
    scene.relationships.push(relation("camera-depth", "in-front-of"));
    expect(assessRequirementEvidence({ realization: "realized", confidence: 1, evidence: "Claim",
      expectedDescription: "Place the table on the seating-facing side.",
      observationIds: ["object:table", "relation:table", "camera-depth:in-front-of"] },
    { productId: "table", expectedDescription: "Place the table on the seating-facing side." }, scene)).toBe("uncertain");
  });
  it("a matching target-facing relationship can support placement without approving architecture", () => {
    const scene = syntheticScene(["table", "seat"]);
    scene.relationships.push(relation("target-facing", "opposite"));
    expect(assessRequirementEvidence({ realization: "realized", confidence: .99, evidence: "Claim", expectedDescription: expected.expectedDescription,
      observationIds: ["object:table", "target-facing:opposite"] }, expected, scene)).toBe("verified");
    expect(assessObservedLandmarks(scene).every(l => l.outcome === "uncertain")).toBe(true);
  });
  it.each(["missing-frame", "empty-reference-evidence", "uncertain-claimed-observed", "camera-opposite"])("rejects invalid frame contract: %s", invalid => {
    const scene = syntheticScene(["table", "seat"]);
    const r = relation("target-facing", "opposite");
    if (invalid === "missing-frame") delete (r as Partial<ObservedRelationship>).referenceFrame;
    if (invalid === "empty-reference-evidence") r.referenceEvidence = "";
    if (invalid === "uncertain-claimed-observed") r.referenceFrame = "uncertain";
    if (invalid === "camera-opposite") r.referenceFrame = "camera-depth";
    scene.relationships.push(r);
    expect(() => parseGradingObservations(scene, ["table", "seat"])).toThrow("Invalid or unbound spatial observation");
  });
});

describe("landmarks are unverified claims, not architecture approval", () => {
  it("finds the saved identical arrays and duplicated boundary line, without approving or declaring measured drift", async () => {
    const { originalScene, bytes } = await savedEvidence();
    expect(originalScene.landmarks).toHaveLength(6);
    for (const l of originalScene.landmarks) expect(l.sourceAnchors).toEqual(l.outputAnchors);
    const boundary = originalScene.landmarks.find((l: { landmarkId: string }) => l.landmarkId === "wall-ceiling-boundaries");
    expect(boundary.sourceInstanceCount).toBe(3);
    for (const id of ["wc-1", "wc-2", "wc-3"]) expect(
      boundary.sourceAnchors.filter((a: { instanceId: string }) => a.instanceId === id).map((a: { x: number; y: number }) => [a.x, a.y]),
    ).toEqual([[0, .083], [0, .083], [.999, .083]]);
    // Inspect only raw landmark claims. This is not a repaired grading report.
    const assessments = assessObservedLandmarks({ objects: [], relationships: [], landmarks: originalScene.landmarks });
    expect(assessments.every(l => l.outcome === "uncertain")).toBe(true);
    expect(assessments.find(l => l.landmarkId === "wall-ceiling-boundaries")?.evidence).toContain("repeat identical");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe("f7668c4dc234c208be3834d3f51a2ef47721e24dc3d56ba19899857cc3afe65e");
  });
  it("matching anchors/high confidence and passing booleans cannot bypass the final gate; equality is not a failure verdict", async () => {
    const { comparisonTemplate, references } = await savedEvidence();
    const report = addSyntheticEvidence(normalisePostRenderQualityReport({ ...comparisonTemplate, requiredVisibleInterventions: [] }, true)!, references);
    expect(report.architectureFidelity.preserved).toBe(true);
    const diagnostic = evaluateFreshCatalogCompliance(report, references);
    expect(diagnostic.outcome).toBe("uncertain");
    expect(diagnostic.reasonCodes).toContain("architecture_geometry_verification_uncertain");
    expect(diagnostic.reasonCodes).not.toContain("observed_landmark_drift");
    expect(diagnostic.reasonCodes).not.toContain("camera_or_fixed_architecture_changed");
  });
});