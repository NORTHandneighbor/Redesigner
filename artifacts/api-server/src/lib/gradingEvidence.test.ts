import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { assessObservedLandmarks, observationReasonCodes, parseGradingObservations, observationsJsonSchema } from "./gradingObservations.js";
import { assessRequirementEvidence, identifyRequirements, placementExpectations } from "./gradingRequirements.js";
import { evaluateFreshCatalogCompliance, hasCompleteRequiredVisibleInterventionResults, normalisePostRenderQualityReport } from "./designImageQuality.js";
import { gradeFromFrozenObservations, OBSERVATION_AUTHORITY } from "./managedPostRenderEvidence.js";
import { buildGradingImageInputs } from "./gradingImageIdentity.js";
import { addSyntheticEvidence, syntheticBindings, syntheticScene } from "./testFixtures/gradingEvidence.js";

const assets = new URL("../../../../attached_assets/", import.meta.url);
const receipt = new URL("live-grading-20261002-independent-single-check/", assets);
const loadSaved = async () => {
  const bytes = await readFile(new URL("response-body.json", receipt));
  const body = JSON.parse(bytes.toString());
  return { bytes, body, envelope: JSON.parse(body.choices[0].message.content) };
};
afterEach(() => vi.unstubAllGlobals());
describe("evidence-first grading — offline only", () => {
  it("saved falsely passing response cannot approve on labels, scores or exact description repair", async () => {
    const { envelope, bytes } = await loadSaved();
    const before = createHash("sha256").update(bytes).digest("hex");
    const references = envelope.report.catalogFidelity.map((p: { product_id: string }) => ({
      productId: p.product_id, productName: p.product_id, requiredRole: "test", url: "", prominent: true,
    }));
    expect(envelope.report.freshCatalogCompliance.status).toBe("pass");
    const expectations = identifyRequirements(envelope.report.requiredVisibleInterventions.map((r: { expectedDescription: string }) => ({
      expectedDescription: r.expectedDescription.replace(/^\d+\.\s*/, ""),
    })));
    const raw = { ...envelope.report, requiredVisibleInterventions: envelope.report.requiredVisibleInterventions.map((r: object, i: number) => ({
      ...r, requirementId: expectations[i].requirementId, observationIds: [],
    })) };
    const report = normalisePostRenderQualityReport(raw, true)!;
    expect(report).not.toBeNull();
    expect(hasCompleteRequiredVisibleInterventionResults(report, expectations)).toBe(true);
    const diagnostic = evaluateFreshCatalogCompliance({
      ...report, requirementExpectations: expectations,
      imageEvidence: { manifest: [], bindings: syntheticBindings(references, expectations) },
    }, references);
    expect(diagnostic.outcome).not.toBe("pass");
    expect(diagnostic.reasonCodes).toContain("observed_scene_missing");
    expect(createHash("sha256").update(await readFile(new URL("response-body.json", receipt))).digest("hex")).toBe(before);
  });
  it("derives expected spatial constraints from accepted intent, not audit verdicts", () => {
    const expected = placementExpectations([
      { productId: "console", placementIntent: "Center the console on the clear back-wall span opposite the Seat." },
    ], [{ id: "seat", name: "Seat" }])[0];
    expect(expected.spatialConstraints).toEqual([
      { subjectId: "console", relation: "against", targetId: "wall:back", referenceFrame: "room-fixed" },
      { subjectId: "console", relation: "opposite", targetId: "seat", referenceFrame: "target-facing" },
    ]);
    const scene = syntheticScene(["console", "seat"]);
    scene.relationships.push({ observationId: "behind", subjectId: "console", targetId: "seat",
      relation: "behind", referenceFrame: "target-facing", referenceEvidence: "Visible exposed back establishes seating direction.",
      status: "observed", confidence: .99, evidence: "Observed furniture-facing relationship." });
    const result = { requirementId: expected.requirementId, expectedDescription: "1. Arbitrary echoed text",
      realization: "realized" as const, confidence: .99, evidence: "Claimed pass", observationIds: ["object:console", "behind"] };
    expect(assessRequirementEvidence(result, expected, scene)).not.toBe("verified");
    const oppositeOnly = { ...expected, spatialConstraints: expected.spatialConstraints!.slice(1) };
    expect(assessRequirementEvidence(result, oppositeOnly, scene)).toBe("contradicted");
  });
  it.each(["arch", "window", "exterior-door", "vents", "fan", "wall-ceiling-boundaries"])("detects full-frame %s landmark drift despite high confidence", landmark => {
    const scene = syntheticScene(["seat"]);
    scene.landmarks.find(l => l.landmarkId === landmark)!.outputAnchors[0].y += .08;
    expect(assessObservedLandmarks(scene).find(l => l.landmarkId === landmark)?.outcome).toBe("changed");
    expect(observationReasonCodes(scene)).toContain("observed_landmark_drift");
  });
  it("missing, ambiguous or unmatched landmark extent cannot establish preservation", () => {
    const scene = syntheticScene(["seat"]);
    scene.landmarks[0].outputAnchors = [];
    expect(() => parseGradingObservations(scene, ["seat"])).toThrow();
    scene.landmarks[0].outputVisibility = "uncertain";
    expect(assessObservedLandmarks(scene)[0].outcome).toBe("uncertain");
    const duplicate = syntheticScene(["seat"]); duplicate.landmarks[1] = duplicate.landmarks[0];
    expect(() => parseGradingObservations(duplicate, ["seat"])).toThrow();
    const extent = syntheticScene(["seat"]); extent.landmarks[1].sourceAnchors.length = 1; extent.landmarks[1].outputAnchors.length = 1;
    expect(assessObservedLandmarks(extent)[1].outcome).toBe("uncertain");
    const degenerate = syntheticScene(["seat"]);
    for (const point of degenerate.landmarks[1].sourceAnchors) { point.x = .3; point.y = .3; }
    expect(assessObservedLandmarks(degenerate)[1].outcome).toBe("uncertain");
  });
  it("accounts for multiple visible vents instead of passing on a single matched vent", () => {
    const scene = syntheticScene(["seat"]);
    const vents = scene.landmarks.find(l => l.landmarkId === "vents")!;
    vents.sourceInstanceCount = 2;
    vents.sourceAnchors.push(...vents.sourceAnchors.map(a => ({ ...a, instanceId: "second" })));
    parseGradingObservations(scene, ["seat"]);
    expect(assessObservedLandmarks(scene).find(l => l.landmarkId === "vents")?.outcome).toBe("changed");
  });
  it("all-absent landmark claims cannot establish camera preservation", () => {
    const scene = syntheticScene(["seat"]);
    for (const l of scene.landmarks) {
      l.sourceVisibility = l.outputVisibility = "absent";
      l.sourceAnchors = l.outputAnchors = [];
      l.sourceInstanceCount = l.outputInstanceCount = 0;
    }
    parseGradingObservations(scene, ["seat"]);
    expect(observationReasonCodes(scene)).toContain("camera_landmark_coverage_uncertain");
  });
  it("unknown IDs, missing coordinates and contradictory scene relationships are blocked", () => {
    const scene = syntheticScene(["seat"]);
    scene.objects[0].bounds = null;
    expect(() => parseGradingObservations(scene, ["seat"])).toThrow();
    scene.objects[0].bounds = [.2, .2, .1, .1]; scene.objects[0].productId = "other";
    expect(() => parseGradingObservations(scene, ["seat"])).toThrow();
    const conflict = syntheticScene(["seat", "table"]);
    conflict.relationships.push(...(["behind", "opposite"] as const).map(relation => ({
      observationId: relation, subjectId: "table", targetId: "seat", relation, status: "observed" as const, evidence: "Mutually incompatible observations.", confidence: .99,
      referenceFrame: "target-facing" as const, referenceEvidence: "Visible seating orientation.",
    })));
    expect(observationReasonCodes(conflict)).toContain("contradictory_spatial_evidence");
  });
  it("requires valid citations and realized requirements even with fully passing legacy scores", async () => {
    const { envelope } = await loadSaved();
    const refs = envelope.report.catalogFidelity.map((p: { product_id: string }) => ({
      productId: p.product_id, productName: p.product_id, requiredRole: "test", url: "", prominent: true,
    }));
    const report = addSyntheticEvidence(normalisePostRenderQualityReport(envelope.report, true)!, refs);
    expect(evaluateFreshCatalogCompliance(report, refs)).toMatchObject({
      outcome: "uncertain", reasonCodes: expect.arrayContaining(["architecture_geometry_verification_uncertain"]),
    });
    report.requiredVisibleInterventions[0].observationIds = [];
    expect(evaluateFreshCatalogCompliance(report, refs).outcome).not.toBe("pass");
    report.requiredVisibleInterventions[0].observationIds = ["invented"];
    expect(evaluateFreshCatalogCompliance(report, refs).outcome).not.toBe("pass");
    report.requiredVisibleInterventions[0].observationIds = [`object:${refs[0].productId}`];
    report.requiredVisibleInterventions[0].realization = "requested";
    expect(evaluateFreshCatalogCompliance(report, refs).outcome).not.toBe("pass");
  });
  it("provider stages are separated; observations see neither requirements nor audit; IDs and citations drive comparison", async () => {
    const { envelope } = await loadSaved();
    const references = envelope.report.catalogFidelity.map((p: { product_id: string }) => ({
      productId: p.product_id, productName: p.product_id, requiredRole: "test", url: "", prominent: true,
    }));
    const requirements = identifyRequirements([{ requirementId: "stable:surface", expectedDescription: "Unusual placement instruction must not enter first stage." }]);
    const scene = syntheticScene(references.map((r: { productId: string }) => r.productId));
    const input = buildGradingImageInputs("data:image/png;base64,AA==", "data:image/png;base64,AQ==", references.map((r: object) => ({ ...r, url: "data:image/png;base64,Ag==" })));
    const call = vi.fn(async (name: string, prompt: string, content: unknown, schema: unknown) => {
      if (name === "post_render_observations") {
        expect(JSON.stringify({ prompt, content })).not.toContain(requirements[0].expectedDescription);
        expect(JSON.stringify(schema)).toContain('"observations"');
        expect(JSON.stringify(schema)).not.toContain('"placement_match"');
        expect(JSON.stringify(schema)).not.toContain('"architectureFidelity"');
        expect(JSON.stringify(schema)).not.toContain('"freshCatalogCompliance"');
        return { report: { observations: scene },
          imageBindings: syntheticBindings(references, []) };
      }
      expect(name).toBe("post_render_comparison");
      expect(JSON.stringify(content)).toContain(requirements[0].expectedDescription);
      expect(JSON.stringify(content)).not.toContain("image_url");
      return { report: { ...envelope.report, requiredVisibleInterventions: [{
        requirementId: "stable:surface", realization: "requested", confidence: .99,
        evidence: "Evidence does not establish the requirement.", observationIds: [`object:${references[0].productId}`],
      }] }, imageBindings: syntheticBindings(references, requirements) };
    });
    vi.stubGlobal("fetch", () => { throw new Error("Live network forbidden by offline test"); });
    const report = await gradeFromFrozenObservations(input, "test-style", requirements, references, true, call);
    expect(call).toHaveBeenCalledTimes(2);
    expect(report.requiredVisibleInterventions[0].requirementId).toBe("stable:surface");
    expect(evaluateFreshCatalogCompliance(report, references).outcome).not.toBe("pass");
    expect(OBSERVATION_AUTHORITY).not.toContain("Everett");
    expect(JSON.stringify(observationsJsonSchema([]))).not.toContain("Everett");
  });
  it("overrides a claimed realization when frozen relationships contradict accepted placement", async () => {
    const { envelope } = await loadSaved();
    const refs = envelope.report.catalogFidelity.map((p: { product_id: string }, i: number) => ({
      productId: p.product_id, productName: `Product ${i}`, requiredRole: "test", url: "data:image/png;base64,Ag==", prominent: true,
    }));
    const expected = placementExpectations([{
      productId: refs[1].productId, placementIntent: "Place this object on the back wall opposite Product 0.",
    }], refs.map((r: { productId: string; productName: string }) => ({ id: r.productId, name: r.productName })));
    const scene = syntheticScene(refs.map((r: { productId: string }) => r.productId));
    scene.relationships.push(
      { observationId: "wall-contact", subjectId: refs[1].productId, relation: "against", targetId: "wall:back", referenceFrame: "room-fixed", referenceEvidence: "Visible source wall contact.", status: "observed", evidence: "Observed wall contact.", confidence: .99 },
      { observationId: "behind", subjectId: refs[1].productId, relation: "behind", targetId: refs[0].productId, referenceFrame: "target-facing", referenceEvidence: "Visible exposed furniture back.", status: "observed", evidence: "Observed behind the furniture-facing side.", confidence: .99 },
    );
    const inputs = buildGradingImageInputs("data:image/png;base64,AA==", "data:image/png;base64,AQ==", refs);
    const call = vi.fn(async (name: string) => name === "post_render_observations"
      ? { report: { observations: scene }, imageBindings: syntheticBindings(refs, []) }
      : { report: { ...envelope.report, requiredVisibleInterventions: [{
        requirementId: expected[0].requirementId, realization: "realized", confidence: .99,
        evidence: "Unsupported claim that intended placement is satisfied.", observationIds: [`object:${refs[1].productId}`, "wall-contact", "behind"],
      }] }, imageBindings: syntheticBindings(refs, expected) });
    const report = await gradeFromFrozenObservations(inputs, "test", expected, refs, true, call);
    expect(report.requiredVisibleInterventions[0].realization).toBe("misplaced");
    expect(evaluateFreshCatalogCompliance(report, refs).reasonCodes).toContain("required_intervention_evidence_contradicted");
    expect(call).toHaveBeenCalledTimes(2);
  });
  it("uses strict schemas throughout both stages", async () => {
    const { envelope } = await loadSaved();
    const refs = envelope.report.catalogFidelity.map((p: { product_id: string }) => ({
      productId: p.product_id, productName: p.product_id, requiredRole: "test", url: "data:image/png;base64,Ag==", prominent: true,
    }));
    const expected = identifyRequirements([{ expectedDescription: "Assess the frozen visible scene." }]);
    const scene = syntheticScene(refs.map((r: { productId: string }) => r.productId));
    const walk = (schema: any) => {
      if (schema.type === "object") {
        expect(schema.additionalProperties).toBe(false);
        expect([...schema.required].sort()).toEqual(Object.keys(schema.properties).sort());
        Object.values(schema.properties).forEach(walk);
      }
      if (schema.items) walk(schema.items);
      if (schema.anyOf) schema.anyOf.forEach(walk);
    };
    await gradeFromFrozenObservations(buildGradingImageInputs("data:image/png;base64,AA==", "data:image/png;base64,AQ==", refs),
      "test", expected, refs, true, async (name, _prompt, _content, schema) => {
        walk(schema);
        return name === "post_render_observations"
          ? { report: { observations: scene }, imageBindings: syntheticBindings(refs, []) }
          : { report: { ...envelope.report, requiredVisibleInterventions: [{
            requirementId: expected[0].requirementId, realization: "requested", confidence: .9, evidence: "Uncertain.",
            observationIds: [],
          }] }, imageBindings: syntheticBindings(refs, expected) };
      });
  });
});