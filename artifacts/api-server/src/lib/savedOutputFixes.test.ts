import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { compileV2RendererInput } from "./designDirectorRendererV2.js";
import { callInteriorDesign, gradeStructuralFidelity, gradePostRenderQuality, type CatalogPromptItem } from "./interiorRestyle.js";
import { evaluateFreshCatalogCompliance } from "./designImageQuality.js";
import { buildGradingImageInputs, boundGradingSchema, parseBoundGradingResponse } from "./gradingImageIdentity.js";
import { syntheticScene, syntheticBindings } from "./testFixtures/gradingEvidence.js";
import { identifyRequirements } from "./gradingRequirements.js";

const stem = "5ef32973-0018-482e-8be7-65bd5055afd9";
const assets = new URL("../../../../attached_assets/", import.meta.url);
const logger = { info: vi.fn() };
let saved: any;
let source: string, output: string, master: Buffer;
let products: CatalogPromptItem[];
let refs: Array<{ productId: string; productName: string; requiredRole: string; url: string; prominent: boolean }>;
beforeAll(async () => {
  saved = JSON.parse(await readFile(new URL(`saved-plan-render-${stem}-evidence.json`, assets), "utf8"));
  const trace = JSON.parse(await readFile(new URL(`qc-audit-${stem}-trace.json`, assets), "utf8"));
  const sourceBytes = await readFile(new URL(`qc-audit-${stem}-source.png`, assets));
  master = await readFile(new URL(`saved-plan-render-${stem}.png`, assets));
  expect(createHash("sha256").update(master).digest("hex")).toBe(saved.renderedImageSha256);
  expect(createHash("sha256").update(sourceBytes).digest("hex")).toBe(saved.sourceImageSha256);
  source = `data:image/png;base64,${sourceBytes.toString("base64")}`;
  output = `data:image/png;base64,${master.toString("base64")}`;
  products = await Promise.all(trace.selectedProducts.map(async (p: CatalogPromptItem, index: number) => ({
    ...p, primaryReferenceImage: undefined,
    imageUrls: [`data:image/png;base64,${(await readFile(new URL(`qc-audit-${stem}-catalog-${index + 3}.png`, assets))).toString("base64")}`],
  })));
  refs = products.map(p => ({ productId: p.id!, productName: p.name, requiredRole: p.category, url: p.imageUrls![0], prominent: true }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); logger.info.mockClear(); });

const bindings = (interventionCount = 0) => ({
  evaluatedImageId: "generated-output", architectureSourceImageId: "source-room",
  catalogFindings: refs.map(r => ({ productId: r.productId, observedImageId: "generated-output", referenceImageId: `catalog:${r.productId}` })),
  interventionFindings: Array.from({ length: interventionCount }, (_, index) => ({ index, observedImageId: "generated-output" })),
});
function mockVision(report: unknown, imageBindings = bindings()) {
  vi.stubEnv("REPLICATE_API_TOKEN", "mock-replicate");
  vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "mock-managed");
  vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://managed.test/v1");
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe("https://managed.test/v1/chat/completions");
    expect(JSON.parse(String(init?.body)).model).toBe("gpt-5.4-mini");
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ report, imageBindings }) } }] }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("saved-output grading fixes (all provider calls mocked)", () => {
  it("uses supported managed vision once, explicitly labels every frozen image, and preserves its hashes", async () => {
    const fetchMock = mockVision(saved.structuralGrade);
    const result = await gradeStructuralFidelity(source, output, logger, refs);
    expect(result?.total).toBe(105);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const content = body.messages[1].content;
    const manifest = result!.imageEvidence!.manifest;
    expect(manifest.map(x => x.imageId)).toEqual(["source-room", "generated-output", ...refs.map(r => `catalog:${r.productId}`)]);
    for (let i = 0; i < 5; i++) {
      expect(content[i * 2].text).toContain(`imageId=${manifest[i].imageId}`);
      const bytes = Buffer.from(content[i * 2 + 1].image_url.url.split(",")[1], "base64");
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(manifest[i].sha256);
    }
    expect(manifest[0].sha256).not.toBe(manifest[1].sha256);
    expect(body.messages[0].content).toContain("movable seen only in source-room is not retained");
    expect(result!.imageEvidence!.bindings.catalogFindings).toEqual(bindings().catalogFindings);
  });

  it.each(["source-room", "catalog:wrong-product"])("rejects structural findings attributed to %s", async wrong => {
    const b = bindings(); b.evaluatedImageId = wrong;
    mockVision(saved.structuralGrade, b);
    expect(await gradeStructuralFidelity(source, output, logger, refs)).toBeNull();
  });

  it("rejects cross-product reference attribution even when all scores pass", async () => {
    const b = bindings(); b.catalogFindings[0].referenceImageId = `catalog:${refs[1].productId}`;
    mockVision(saved.structuralGrade, b);
    expect(await gradeStructuralFidelity(source, output, logger, refs)).toBeNull();
  });

  it("does not send unsupported Scout image requests when managed vision is unavailable", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "mock-replicate");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    expect(await gradeStructuralFidelity(source, output, logger, refs)).toBeNull();
    expect(await gradePostRenderQuality(source, output, "earthy-modern", [], logger, refs, true)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps correct-image final QC failures blocked and rejects source-bound intervention findings", async () => {
    const expectations = identifyRequirements(saved.preflight.validation.plan.designMoves.map((m: any) => ({ expectedDescription: m.instruction })));
    const report = {
      requiredVisibleInterventions: expectations.map((e: any) => ({ ...e, realization: "misplaced", confidence: .95, evidence: "Table is behind seating, not opposite on the focal wall." })),
      compositionStyleAssessment: { score: 65, rationale: "Focal table placement is wrong." },
      holisticStyleAssessment: { requestedStyle: "earthy-modern", perceivedPrimaryStyle: "transitional", requestedStyleConfidence: .85, conflictingStyleSignals: [], strongestConflict: null },
      catalogFidelity: saved.structuralGrade.catalog_product_fidelity_details,
      architectureFidelity: { preserved: false, confidence: .95, evidence: "Fixed landmarks shifted in the generated frame." },
      freshCatalogCompliance: { status: "fail", confidence: .95, evidence: "Geometry drift.", cameraAndFixedArchitecturePreserved: false, fixedFinishesPreserved: true, sourceMovableFurnitureRemoved: true, allVisibleMovablesMatchSelectedCatalog: true, preservedSourceMovables: [], unselectedMovableItems: [], missingCatalogProductIds: [] },
    };
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "mock-managed");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://managed.test/v1");
    let sourceBoundComparison = false;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("https://managed.test/v1/chat/completions");
      const body = JSON.parse(String(init?.body));
      const envelope = body.response_format.json_schema.name === "post_render_observations"
        ? { report: { observations: syntheticScene(refs.map(r => r.productId)) }, imageBindings: syntheticBindings(refs, []) }
        : { report: { ...report, requiredVisibleInterventions: expectations.map(e => ({
          requirementId: e.requirementId, realization: "misplaced", confidence: .95, evidence: "Placement not established.",
          observationIds: [`object:${refs[0].productId}`],
        })) }, imageBindings: syntheticBindings(refs, expectations) };
      if (sourceBoundComparison && body.response_format.json_schema.name === "post_render_comparison") {
        envelope.imageBindings.interventionFindings[0].observedImageId = "source-room" as never;
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(envelope) } }] }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await gradePostRenderQuality(source, output, "earthy-modern", expectations, logger, refs, true);
    expect(result!.imageEvidence!.bindings.interventionFindings).toHaveLength(expectations.length);
    expect(evaluateFreshCatalogCompliance(result, refs).outcome).not.toBe("pass");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    sourceBoundComparison = true;
    expect(await gradePostRenderQuality(source, output, "earthy-modern", expectations, logger, refs, true)).toBeNull();
  });

  it("fails closed on missing, duplicate, and incomplete image bindings", () => {
    const inputs = buildGradingImageInputs(source, output, refs);
    const schema = boundGradingSchema({}, refs);
    expect(schema.properties.imageBindings.required).toContain("architectureSourceImageId");
    expect(() => parseBoundGradingResponse({ report: {} }, refs, 0, inputs.manifest)).toThrow();
    const b = bindings(); b.catalogFindings.push(b.catalogFindings[0]);
    expect(() => parseBoundGradingResponse({ report: {}, imageBindings: b }, refs, 0, inputs.manifest)).toThrow();
    b.catalogFindings = [];
    expect(() => parseBoundGradingResponse({ report: {}, imageBindings: b }, refs, 0, inputs.manifest)).toThrow();
  });
});

describe("saved-plan renderer request fixes (generation mocked)", () => {
  it("passes the exact accepted placements and camera locks through the real outbound adapter", async () => {
    const plan = saved.preflight.validation.plan;
    const before = JSON.stringify(plan);
    const compilation = compileV2RendererInput({
      plan, originalRoomImage: source, eligibleCatalogCandidates: products, freshCatalogFurnishing: true,
      freshPromptPolicy: "north-neighbor-v2",
    });
    for (const s of plan.catalogSelections) expect(compilation.prompt).toContain(s.placementIntent);
    expect(compilation.prompt).toContain("preserve them");
    expect(compilation.wordCount).toBeLessThanOrEqual(560);
    expect(compilation.prompt).toContain("warm, golden, cozy editorial lighting");
    expect(compilation.prompt).not.toContain("room-appropriate position");
    expect(JSON.stringify(plan)).toBe(before);
    vi.stubEnv("REPLICATE_API_TOKEN", "mock-replicate");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.startsWith("data:image/")) return new Response(Buffer.from(url.split(",")[1], "base64"));
      if (url.endsWith("/models/openai/gpt-image-2/predictions")) return new Response(JSON.stringify({
        id: "mock-render", status: "succeeded", output: ["https://mock.test/saved-output.png"],
      }));
      expect(url).toBe("https://mock.test/saved-output.png");
      return new Response(new Uint8Array(master));
    });
    vi.stubGlobal("fetch", fetchMock);
    await callInteriorDesign(source, compilation.prompt, logger, {
      products, candidateCount: 1, allowRenderRetry: false,
    });
    const imageRequests = fetchMock.mock.calls.filter(([url]) => url.endsWith("/models/openai/gpt-image-2/predictions"));
    expect(imageRequests).toHaveLength(1);
    const outbound = JSON.parse(String(imageRequests[0][1]?.body));
    expect(outbound.input.prompt).toBe(compilation.prompt);
    expect(outbound.input.number_of_images).toBe(1);
    expect(outbound.input.input_images).toEqual([source, ...products.map(p => p.imageUrls![0])]);
    expect(fetchMock.mock.calls.filter(([url]) => !url.startsWith("data:image/"))).toHaveLength(2);
  });
});