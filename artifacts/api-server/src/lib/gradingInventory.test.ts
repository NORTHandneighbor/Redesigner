import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { parseGradingObservations, observationsJsonSchema, observationReasonCodes, type GradingObservations } from "./gradingObservations.js";
import { gradeFromFrozenObservations, OBSERVATION_AUTHORITY } from "./managedPostRenderEvidence.js";
import { normalisePostRenderQualityReport } from "./designImageQuality.js";
import { buildGradingImageInputs } from "./gradingImageIdentity.js";
import { syntheticScene } from "./testFixtures/gradingEvidence.js";

const receipt = new URL("../../../../attached_assets/live-grading-20261002-two-stage-controlled/", import.meta.url);
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const loadSaved = async () => {
  const [requestBytes, responseBytes] = await Promise.all([
    readFile(new URL("stage-1-request-body.json", receipt)),
    readFile(new URL("stage-1-response-body.json", receipt)),
  ]);
  const request = JSON.parse(requestBytes.toString());
  const response = JSON.parse(responseBytes.toString());
  const envelope = JSON.parse(response.choices[0].message.content);
  const scene = envelope.report.observations as GradingObservations;
  const references = envelope.report.catalogFidelity.map((p: { product_id: string }) => ({
    productId: p.product_id, productName: p.product_id, requiredRole: "test",
    prominent: true, url: "data:image/png;base64,Ag==",
  }));
  return { requestBytes, responseBytes, request, envelope, scene, references };
};
beforeEach(() => vi.stubGlobal("fetch", () => { throw new Error("Live network forbidden in inventory regressions"); }));
afterEach(() => vi.unstubAllGlobals());

describe("empty grading inventory — offline saved-response regressions", () => {
  it("the saved schema did not force extra inventory and permitted the zero values returned by the model", async () => {
    const { request } = await loadSaved();
    const objects = request.response_format.json_schema.schema.properties.report.properties.observations.properties.objects;
    expect(objects.type).toBe("array");
    expect(objects.minItems ?? 0).toBe(0);
    expect(objects.items.properties.productId.anyOf).toContainEqual({ type: "null" });
    expect(objects.items.properties.visibility.enum).toContain("absent");
    expect(objects.items.properties.bounds.anyOf).toContainEqual({ type: "null" });
    const numericBounds = objects.items.properties.bounds.anyOf.find((s: { type: string }) => s.type === "array");
    expect(numericBounds.items.minimum).toBe(0);
    expect(request.messages[0].content).toContain("Absent objects have null bounds");
  });
  it("rejects the unchanged saved placeholder and stops before comparison, even though the provider returned a pass", async () => {
    const { requestBytes, responseBytes, envelope, scene, references } = await loadSaved();
    const object = scene.objects.find(o => o.observationId === "obs-4")!;
    expect(object.productId).toBeNull();
    expect(object.visibility).toBe("visible");
    expect(object.bounds).toEqual([0, 0, 0, 0]);
    expect(object.details).toContain("No clearly identifiable unselected movable objects");
    expect(envelope.report.freshCatalogCompliance.status).toBe("pass");
    expect(() => parseGradingObservations(scene, references.map((r: { productId: string }) => r.productId)))
      .toThrow("Invalid or duplicate object observation");
    expect(normalisePostRenderQualityReport(envelope.report, true)).toBeNull();
    const call = vi.fn(async () => envelope);
    await expect(gradeFromFrozenObservations(
      buildGradingImageInputs("data:image/png;base64,AA==", "data:image/png;base64,AQ==", references),
      "test", [{ expectedDescription: "Generic inventory check." }], references, true, call,
    )).rejects.toThrow("Observation-only report must contain observations only");
    expect(call).toHaveBeenCalledTimes(1);
    expect(scene.objects).toHaveLength(4); // No filtering/coercion of the rejected response.
    expect(hash(await readFile(new URL("stage-1-request-body.json", receipt)))).toBe(hash(requestBytes));
    expect(hash(await readFile(new URL("stage-1-response-body.json", receipt)))).toBe(hash(responseBytes));
  });
  it("explicitly allows an empty object list when no selected products or actual inventory exist", () => {
    const scene = syntheticScene([]);
    expect(observationsJsonSchema([]).properties.objects).toMatchObject({ minItems: 0 });
    expect(parseGradingObservations(scene, []).objects).toEqual([]);
    expect(OBSERVATION_AUTHORITY).toContain("add NO extra object entries");
    expect(OBSERVATION_AUTHORITY).toContain("objects may be []");
    expect(OBSERVATION_AUTHORITY).toContain("zero width or height is not");
  });
  it("selected products do not require fabricated additional inventory entries", () => {
    const scene = syntheticScene(["selected"]);
    expect(parseGradingObservations(scene, ["selected"]).objects).toHaveLength(1);
    expect(scene.objects.every(o => o.productId !== null)).toBe(true);
    scene.objects = []; scene.relationships = [];
    expect(() => parseGradingObservations(scene, ["selected"])).toThrow("Missing selected product observations");
  });
  it.each(["selected", null])("allows explicit absence with null bounds, productId=%s", productId => {
    const scene = syntheticScene([]);
    scene.objects.push({
      observationId: "checked-object", objectId: productId ?? "known-object", productId,
      visibility: "absent", bounds: null, location: "Not present in the output.",
      details: "The specific checked object is absent.", confidence: .95,
    });
    const refs = productId ? [productId] : [];
    expect(parseGradingObservations(scene, refs).objects[0].visibility).toBe("absent");
    if (productId) expect(observationReasonCodes(scene)).toContain("observed_selected_product_missing");
    scene.objects[0].bounds = [0, 0, 0, 0];
    expect(() => parseGradingObservations(scene, refs)).toThrow();
  });
  it.each([
    [0, 0, 0, 0], [.2, .2, 0, .2], [.2, .2, .2, 0], [.2, .2, -.1, .2],
    [.9, .2, .2, .2], [.2, .9, .2, .2], null,
  ].map(bounds => ({ bounds })))("continues rejecting invalid visible bounds: $bounds", ({ bounds }) => {
    const scene = syntheticScene(["selected"]);
    scene.objects[0].bounds = bounds as number[] | null;
    expect(() => parseGradingObservations(scene, ["selected"])).toThrow();
  });
  it("zero x/y at the image edge remains valid when width and height are positive", () => {
    const scene = syntheticScene(["selected"]);
    scene.objects[0].bounds = [0, 0, .2, .2];
    expect(parseGradingObservations(scene, ["selected"]).objects[0].bounds).toEqual([0, 0, .2, .2]);
  });
});