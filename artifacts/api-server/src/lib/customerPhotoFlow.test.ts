import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { AppDraftService, type AppDraftDependencies, type DraftPrepareInput, type DraftState } from "./appDraftService.js";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import { validatePhotoObservations, applyCustomerMeasurements, PHOTO_ROOM_OBSERVATIONS_SCHEMA, validateCustomerMeasurements } from "./roomAnalysisPhoto.js";
import { proposePhotoAwareRoomLayout } from "./roomLayoutPlan.js";
import { analyzeSourceRoom, clearRoomAnalysisCache } from "./roomAnalysis.js";
import { sha256 } from "./draftOnlyRender.js";

const id = "10000000-0000-4000-8000-000000000001";
let d: AppDraftDependencies, service: AppDraftService, image: Buffer, files: Map<string, Buffer>;
const input = (): DraftPrepareInput => ({
  customerFlow: true, storageKey: "/objects/uploads/30000000-0000-4000-8000-000000000001",
  sourceToken: "4102444800.offline", roomType: "living-room", direction: "Use my selected chair.",
  products: [{ productId: id, placementIntent: "Keep the chair facing the back wall." }],
  measurements: { roomWidthFt: 12, wallWidthsIn: { "back-wall": 80 } },
});
describe("optional customer product measurements — offline", () => {
  it("saves measured product sizes and uses them only for that selected product's placement", async () => {
    d.planRoom = vi.fn(async (a, m, products, request) => proposePhotoAwareRoomLayout(a, m, products, request));
    const data = input();
    data.measurements!.productDimensionsIn = { [id]: { widthIn: 42 } };
    const state = await service.prepare(data), planned = await analyze(state);
    expect(planned.measurements?.productDimensionsIn).toEqual({ [id]: { widthIn: 42 } });
    const product = (d.planRoom as ReturnType<typeof vi.fn>).mock.calls[0][2][0];
    expect(product.id).toBe(id); expect(product.widthIn).toBe(42); expect(product.depthIn).toBe(20);
    expect(planned.products[0].productId).toBe(id);
  });
  it("rejects dimensions of an unselected product before saving a selection", async () => {
    const data = input(); data.measurements!.productDimensionsIn = { unselected: { widthIn: 42 } };
    await expect(service.prepare(data)).rejects.toThrow("selected product");
    expect(files.size).toBe(0);
  });
  it("rejects invalid or empty product dimensions", () => {
    expect(() => validateCustomerMeasurements({ productDimensionsIn: { [id]: { widthIn: -1 } } }, [id])).toThrow();
    expect(() => validateCustomerMeasurements({ productDimensionsIn: { [id]: {} } }, [id])).toThrow();
  });
  it("retains the saved record when measurement updates target another product", async () => {
    const state = await analyze(await service.prepare(input()));
    const before = JSON.stringify(await service.status(state.id));
    await expect(service.updateMeasurements(state.id, { productDimensionsIn: { unselected: { widthIn: 42 } } })).rejects.toThrow("selected product");
    expect(JSON.stringify(await service.status(state.id))).toBe(before);
  });
});
async function analyze(state: DraftState) {
  const claim = await service.claimAnalysis(state.id); await service.runAnalysis(claim);
  return service.status(claim.id);
}
beforeEach(async () => {
  files = new Map();
  image = await sharp({ create: { width: 24, height: 18, channels: 3, background: "#fed" } }).png().toBuffer();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External network is forbidden"); }));
  d = {
    source: async () => image, product: vi.fn(async productId => ({ candidate: { id: productId, name: "Selected exact chair", category: "chair" }, bytes: image })),
    selection: vi.fn(async productId => ({ candidate: { id: productId, name: "Selected exact chair", category: "chair" },
      widthIn: 30, depthIn: 20, references: [{ bytes: image }] })),
    read: async (key, name) => { const v = files.get(`${key}/${name}`); if (!v) throw new Error("Missing"); return v; },
    write: async (key, name, bytes, exclusive = true) => {
      if (exclusive && files.has(`${key}/${name}`)) throw new Error("Already claimed");
      files.set(`${key}/${name}`, Buffer.from(bytes));
    },
    analyzeRoom: vi.fn(async ({ sourceSha256 }) => offlinePhotoAnalysis(sourceSha256)),
    planRoom: vi.fn(async (a, m, p, changes) => proposePhotoAwareRoomLayout(a, m, p, changes)),
    proposeLayout: vi.fn(() => { throw new Error("Generic fallback is forbidden"); }),
    execute: vi.fn(() => { throw new Error("No image execution is permitted"); }),
  };
  service = new AppDraftService(d);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); clearRoomAnalysisCache(); });

describe("saved customer photo analysis and measurement workflow — no image generation", () => {
  it("prepares a furnished room with sofa, rug, curtains and pendant replacements using only saved evidence", async () => {
    const categories = ["sofa", "rug", "curtains", "chandelier"];
    const data = input();
    data.products = categories.map((_, i) => ({
      productId: `10000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, placementIntent: "",
    }));
    d.selection = vi.fn(async productId => {
      const category = categories[data.products.findIndex(p => p.productId === productId)];
      return { candidate: { id: productId, name: `Selected ${category}`, category },
        widthIn: 30, depthIn: 20, references: [{ bytes: image }] };
    });
    d.analyzeRoom = vi.fn(async ({ sourceSha256 }) => {
      const a = offlinePhotoAnalysis(sourceSha256), o = a.observations;
      o.permanentFeatures = [];
      o.existingFurniture[0].zoneId = "main-zone";
      o.existingFurniture.push(
        { ...o.existingFurniture[0], id: "old-rug", productType: "rug", functionalRole: "rug", description: "Existing rug" },
        { ...o.existingFurniture[0], id: "old-curtains", productType: "curtains", functionalRole: "window-treatment",
          description: "Existing curtains", wallId: "back-wall", position: "left part of back wall", zoneId: null },
      );
      o.usableFurnitureZones[0].blockedBy = ["old-sofa", "old-rug"];
      o.ceilingFixtures[0].description = "Existing pendant light";
      return a;
    });
    const saved = await service.prepare(data);
    const before = Buffer.from(await d.read(saved.id, "customer-selection.json"));
    const reviewed = await analyze(saved);
    expect(reviewed.status).toBe("layout-review");
    expect(reviewed.proposal!.items.every(i => "action" in i && i.action === "replace")).toBe(true);
    expect(reviewed.proposal!.conflicts.filter(c => c.blocking)).toEqual([]);
    expect((await service.prepareSelection(saved.id)).status).toBe("prepared");
    const body = JSON.parse((await d.read(saved.id, "outbound-request-body.json")).toString()).input;
    expect(body.input_images).toHaveLength(5);
    expect(body.prompt).not.toContain("PERSISTED ROOM ANALYSIS + AUTHORITATIVE MEASUREMENTS");
    expect(body.prompt).toContain("Selected categories: Sofa / sectional, Accent chairs, Coffee table, Side tables, Console table, Ottomans / benches, Rug, Storage / bookcase, Lighting, Wall art, Curtains / window treatments, Decor / plants / mirrors");
    expect(body.prompt).toContain("Replace only Existing rug with this product.");
    expect(body.prompt).not.toMatch(/Keep observed:[^\n]*Existing rug/);
    expect(body.prompt).toContain("Use the existing suitable light connection without changing ceiling geometry");
    expect(body.prompt).toContain("without changing ceiling geometry");
    expect(await d.read(saved.id, "customer-selection.json")).toEqual(before);
    expect(d.execute).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("replans a stale lighting-to-blanket match from saved analysis with unchanged measurements and zero vision calls", async () => {
    d.selection = vi.fn(async productId => ({
      candidate: { id: productId, name: "Lucca Iron Chandelier", category: "chandelier" },
      references: [{ bytes: image }],
    }));
    const saved = await service.prepare(input());
    const a = offlinePhotoAnalysis(sha256(image));
    a.observations.existingFurniture.push({
      id: "throw-blanket", productType: "blanket", functionalRole: "ceiling", zoneId: null, wallId: null,
      position: "front-right chaise", description: "Throw blanket draped over the front-right chaise/seat of the sectional",
      confidence: "high", provenance: "visually-observed",
    });
    a.observations.ceilingFixtures[0].description = "Existing central track-style ceiling light fixture";
    const proposal = proposePhotoAwareRoomLayout(a, applyCustomerMeasurements(a, saved.measurements ?? {}),
      [{ id, name: "Lucca Iron Chandelier", category: "chandelier", placementPreference: input().products[0].placementIntent }]);
    proposal.items[0].replacementCandidateId = "replacement-throw-blanket"; // Persisted obsolete proposal.
    await d.write(saved.id, "state.json", Buffer.from(JSON.stringify({
      ...saved, status: "layout-review", roomAnalysis: a, proposal,
      effectiveMeasurements: applyCustomerMeasurements(a, saved.measurements ?? {}),
    })), false);
    const selection = Buffer.from(await d.read(saved.id, "customer-selection.json"));
    const original = Buffer.from(await d.read(saved.id, "original-room.png"));
    // The old wrong match cannot be prepared before an explicit replan.
    await expect(service.prepareSelection(saved.id)).rejects.toThrow(/Incompatible saved replacement/);
    const updated = await service.updateMeasurements(saved.id, saved.measurements ?? {});
    expect(updated.status).toBe("layout-review");
    expect(updated.roomAnalysis).toEqual(a); // Never edit or re-request provider observations.
    expect(updated.measurements).toEqual(saved.measurements);
    expect(updated.products.map(p => p.productId)).toEqual(saved.products.map(p => p.productId));
    expect(updated.proposal!.items[0]).toMatchObject({ action: "replace", replacementCandidateId: "fixture-fan-1" });
    expect(await d.read(saved.id, "customer-selection.json")).toEqual(selection);
    expect(await d.read(saved.id, "original-room.png")).toEqual(original);
    expect(d.analyzeRoom).not.toHaveBeenCalled();
    expect(d.proposeLayout).not.toHaveBeenCalled();
    expect(d.execute).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("blocks a previously frozen incompatible replacement before creating an execution claim", async () => {
    const saved = await service.prepare(input());
    const a = offlinePhotoAnalysis(sha256(image));
    const proposal = proposePhotoAwareRoomLayout(a, applyCustomerMeasurements(a, saved.measurements ?? {}),
      [{ id, name: "Selected exact chair", category: "chair", placementPreference: input().products[0].placementIntent }]);
    proposal.items[0].action = "replace";
    proposal.items[0].replacementCandidateId = "replacement-throw-blanket";
    await d.write(saved.id, "state.json", Buffer.from(JSON.stringify({ ...saved, status: "prepared", roomAnalysis: a, proposal })), false);
    await d.write(saved.id, "input-manifest.json", Buffer.from(JSON.stringify({
      customerSelection: true,
      customerRoomContext: { roomAnalysis: a, proposal },
      products: [{ candidate: { id, name: "Selected exact chair", category: "chair" } }],
    })), false);
    await expect(service.claim(saved.id)).rejects.toThrow(/Incompatible saved replacement/);
    await expect(d.read(saved.id, "execution-claim.json")).rejects.toThrow("Missing");
    expect((await service.status(saved.id)).status).toBe("prepared");
    expect(d.analyzeRoom).not.toHaveBeenCalled();
    expect(d.execute).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("replans the saved lamp-category chandelier with duplicated lighting observations and sofa accessories without provider calls", async () => {
    const selected = [
      { name: "Macy's Radley Couch", category: "sectional" },
      { name: "Performance Mini Stripe Rug", category: "rug" },
      { name: "Lucca Iron Chandelier", category: "lamp" },
      { name: "Cameron 3 x 3 Cubby & Cabinet Wall Storage System", category: "storage" },
    ];
    const data = input();
    data.products = selected.map((_, i) => ({
      productId: `10000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, placementIntent: "",
    }));
    data.measurements = {};
    d.selection = vi.fn(async productId => ({
      candidate: { id: productId, ...selected[data.products.findIndex(p => p.productId === productId)] },
      references: [{ bytes: image }],
    }));
    const saved = await service.prepare(data), a = offlinePhotoAnalysis(sha256(image)), o = a.observations;
    const e = { confidence: "high" as const, provenance: "visually-observed" as const };
    o.existingFurniture = [
      { ...e, id: "sectional", productType: "sectional", functionalRole: "seating", zoneId: "main-zone",
        wallId: null, position: "foreground", description: "Existing sectional" },
      { ...e, id: "rug", productType: "rug", functionalRole: "rug", zoneId: "main-zone",
        wallId: null, position: "foreground", description: "Existing area rug" },
      { ...e, id: "blanket", productType: "throw blanket", functionalRole: "ceiling", zoneId: null,
        wallId: null, position: "front-right chaise", description: "Throw blanket draped over the front-right chaise/seat of the sectional" },
      { ...e, id: "pillows", productType: "pillows", functionalRole: "unknown", zoneId: null,
        wallId: null, position: "on sectional", description: "Pillows on the sectional" },
    ];
    o.ceilingFixtures = [{ ...e, id: "fixture_1", wallId: null, position: "ceiling center",
      description: "Central track light fixture with multiple spot heads." }];
    o.permanentFeatures = [{ ...e, id: "feature_2", wallId: null, position: "ceiling center",
      description: "Track-style ceiling light fixture centered near the room." }];
    o.usableFurnitureZones[0].blockedBy = ["sectional", "rug", "blanket", "pillows"];
    validatePhotoObservations(o);
    const effectiveMeasurements = applyCustomerMeasurements(a, saved.measurements ?? {});
    await d.write(saved.id, "state.json", Buffer.from(JSON.stringify({
      ...saved, status: "layout-review", roomAnalysis: a, effectiveMeasurements,
    })), false);
    const selection = Buffer.from(await d.read(saved.id, "customer-selection.json"));
    const source = Buffer.from(await d.read(saved.id, "original-room.png"));
    const updated = await service.updateMeasurements(saved.id, saved.measurements ?? {});
    expect(updated.proposal!.items).toHaveLength(4);
    expect(updated.proposal!.items[0]).toMatchObject({
      action: "replace", replacementCandidateId: "replacement-sectional", fit: { status: "unverified" },
    });
    expect(updated.proposal!.items[1]).toMatchObject({ action: "replace", replacementCandidateId: "replacement-rug" });
    expect(updated.proposal!.items[2]).toMatchObject({ role: "ceiling", action: "replace", replacementCandidateId: "fixture-fixture_1" });
    if (updated.proposal?.mode !== "photo-aware") throw new Error("Photo-aware proposal required");
    expect(updated.proposal.replacementCandidates.filter(c => c.role === "ceiling")).toHaveLength(1);
    expect(updated.proposal.replacementCandidates.find(c => c.id === "fixture-fixture_1")?.existingObjectIds)
      .toEqual(["fixture_1", "feature_2"]);
    expect(updated.proposal!.items[3]).toMatchObject({ action: "review" });
    expect(updated.proposal!.conflicts.filter(c => c.blocking).flatMap(c => c.productIds))
      .toEqual([data.products[3].productId]);
    expect(updated.roomAnalysis).toEqual(a);
    expect(updated.measurements).toEqual(saved.measurements);
    expect(updated.products.map(p => p.productId)).toEqual(saved.products.map(p => p.productId));
    expect(await d.read(saved.id, "customer-selection.json")).toEqual(selection);
    expect(await d.read(saved.id, "original-room.png")).toEqual(source);
    expect(d.analyzeRoom).not.toHaveBeenCalled();
    expect(d.proposeLayout).not.toHaveBeenCalled();
    expect(d.execute).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("allows explicit re-analysis of the same saved photo when its successful analysis uses an older policy", async () => {
    const saved = await service.prepare(input());
    const old = offlinePhotoAnalysis(sha256(image));
    delete old.policy;
    const legacy: DraftState = { ...saved, status: "layout-review", roomAnalysis: old,
      proposal: proposePhotoAwareRoomLayout(old, applyCustomerMeasurements(old, saved.measurements ?? {}),
        [{ id, name: "Selected exact chair", category: "chair", placementPreference: input().products[0].placementIntent }]) };
    await d.write(saved.id, "state.json", Buffer.from(JSON.stringify(legacy)), false);
    const before = Buffer.from(await d.read(saved.id, "customer-selection.json"));
    const result = await analyze(legacy);
    expect(result.id).toBe(saved.id);
    expect(result.roomAnalysis?.policy).toBe("replacement-aware-v1");
    expect(result.products).toEqual(saved.products.map(p => ({ ...p,
      placementIntent: result.products.find(r => r.productId === p.productId)?.placementIntent })));
    expect(await d.read(saved.id, "customer-selection.json")).toEqual(before);
    await expect(service.claimAnalysis(saved.id)).rejects.toThrow(/already analyzed/);
    expect(d.analyzeRoom).toHaveBeenCalledTimes(1);
    expect(d.execute).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("invalid provider wall references preserve all six selections and block planning/preparation/rendering", async () => {
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "offline-test");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://managed.test");
    const data = input();
    data.products = Array.from({ length: 6 }, (_, i) => ({
      productId: `10000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      placementIntent: `Preserve customer preference ${i + 1}.`,
    }));
    data.architectureRequest = "Replace only the back-wall built-in shelf.";
    const saved = await service.prepare(data);
    const original = Buffer.from(await d.read(saved.id, "original-room.png"));
    const selection = Buffer.from(await d.read(saved.id, "customer-selection.json"));
    const value = offlinePhotoAnalysis(sha256(image)).observations;
    value.focalArea.wallId = "unseen-wall";
    const transport = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(value) } }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", transport);
    d.analyzeRoom = ({ sourceSha256 }) => analyzeSourceRoom("https://source.test/original-room.png",
      "source", "living-room", { info: vi.fn() }, undefined, { schemaVersion: 2, sourceSha256 });
    const failed = await analyze(saved);
    expect(failed.status).toBe("analysis-failed");
    expect(failed.products).toEqual(saved.products);
    expect(failed.products).toHaveLength(6);
    expect(failed.measurements).toEqual(data.measurements);
    expect(failed.architectureRequest).toBe(data.architectureRequest);
    expect(await d.read(saved.id, "original-room.png")).toEqual(original);
    expect(await d.read(saved.id, "customer-selection.json")).toEqual(selection);
    expect(failed.roomAnalysis).toBeUndefined();
    expect(failed.proposal).toBeUndefined();
    await expect(service.prepareSelection(saved.id)).rejects.toThrow(/Room analysis is required/);
    expect(d.planRoom).not.toHaveBeenCalled();
    expect(d.proposeLayout).not.toHaveBeenCalled();
    expect(d.execute).not.toHaveBeenCalled();
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("saving is provider-free; analysis consumes the exact persisted photo before preparation", async () => {
    const saved = await service.prepare(input());
    expect(saved.status).toBe("analysis-required");
    expect(saved.proposal).toBeUndefined();
    expect(d.analyzeRoom).not.toHaveBeenCalled();
    await expect(service.prepareSelection(saved.id)).rejects.toThrow(/Room analysis is required/);
    const complete = await analyze(saved);
    expect(complete.status).toBe("layout-review");
    expect(d.analyzeRoom).toHaveBeenCalledWith(expect.objectContaining({ sourceSha256: sha256(await d.read(saved.id, "original-room.png")) }));
    expect(complete.roomAnalysis!.observations.dimensions).toEqual({ roomWidthFt: null, roomLengthFt: null, ceilingHeightFt: null });
    expect(complete.proposal!.mode).toBe("photo-aware");
    expect(d.proposeLayout).not.toHaveBeenCalled();
    await service.prepareSelection(saved.id);
    const payload = JSON.parse((await d.read(saved.id, "outbound-request-body.json")).toString()).input;
    expect(payload.prompt).toContain(JSON.stringify(complete.roomAnalysis));
    expect(payload.prompt).toContain("Preserve the original camera viewpoint");
    expect(payload.prompt).toContain("No architectural modification is authorized");
    expect(payload.input_images).toHaveLength(2);
    expect(d.execute).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("failure preserves photo, all selections, full preferences and measurements; explicit retry only", async () => {
    d.analyzeRoom = vi.fn(async () => null);
    const saved = await service.prepare(input());
    const before = await d.read(saved.id, "customer-selection.json");
    const failed = await analyze(saved);
    expect(failed.status).toBe("analysis-failed");
    expect(failed.analysisError).toContain("needs to be retried");
    expect(failed.measurements).toEqual(input().measurements);
    expect(failed.products[0].preference).toBe(input().products[0].placementIntent);
    expect(failed.proposal).toBeUndefined();
    expect(await d.read(saved.id, "customer-selection.json")).toEqual(before);
    expect(await d.read(saved.id, "source-upload.bin")).toEqual(image);
    expect(d.planRoom).not.toHaveBeenCalled();
    expect(d.proposeLayout).not.toHaveBeenCalled();
    await expect(service.prepareSelection(saved.id)).rejects.toThrow(/Room analysis/);
    await service.status(saved.id); await service.status(saved.id);
    expect(d.analyzeRoom).toHaveBeenCalledTimes(1);
    d.analyzeRoom = vi.fn(async ({ sourceSha256 }) => offlinePhotoAnalysis(sourceSha256));
    expect((await analyze(failed)).status).toBe("layout-review");
    expect(d.execute).not.toHaveBeenCalled();
  });
  it("customer measurements override qualitative estimates while raw observations remain immutable", async () => {
    const complete = await analyze(await service.prepare(input()));
    const raw = structuredClone(complete.roomAnalysis);
    const updated = await service.updateMeasurements(complete.id, {
      roomWidthFt: 5, roomLengthFt: 8, ceilingHeightFt: 9,
      wallWidthsIn: { "back-wall": 60 }, windowWidthsIn: { "window-1": 30 }, doorWidthsIn: { "entry-1": 36 },
      zoneDimensionsIn: { "main-zone": { widthIn: 40, depthIn: 30 } },
    });
    expect(updated.roomAnalysis).toEqual(raw);
    expect(updated.roomAnalysis!.observations.relativeScale.provenance).toBe("visually-estimated");
    expect(updated.effectiveMeasurements!.roomWidthFt).toEqual({ value: 5, provenance: "user-measured" });
    expect(updated.effectiveMeasurements!.windowWidthsIn["window-1"]).toEqual({ value: 30, provenance: "user-measured" });
    expect(updated.proposal!.items[0]).toMatchObject({ fit: { status: "footprint-verified" } });
    expect(updated.proposal!.verifiedFit).toBe(false);
    const unknown = await service.updateMeasurements(complete.id, {});
    expect(unknown.effectiveMeasurements!.roomWidthFt).toEqual({ value: null, provenance: "unknown" });
    expect(unknown.proposal!.items[0]).toMatchObject({ fit: { status: "unverified" } });
    expect(d.analyzeRoom).toHaveBeenCalledTimes(1);
    expect(d.execute).not.toHaveBeenCalled();
  });
  it("measured conflicts retain the exact product and block preparation rather than substituting", async () => {
    const complete = await analyze(await service.prepare(input()));
    const blocked = await service.updateMeasurements(complete.id, { zoneDimensionsIn: { "main-zone": { widthIn: 15, depthIn: 15 } } });
    expect(blocked.proposal!.items[0]).toMatchObject({ productId: id, productName: "Selected exact chair", fit: { status: "conflict" } });
    await expect(service.prepareSelection(complete.id)).rejects.toThrow(/conflicts/);
    expect(blocked.products.map(p => p.productId)).toEqual([id]);
    expect(d.selection).toHaveBeenCalledTimes(1);
  });
  it("preserves frozen preparations by copying exact saved assets on measurement revision", async () => {
    const complete = await analyze(await service.prepare(input()));
    await service.prepareSelection(complete.id);
    const originalBody = await d.read(complete.id, "outbound-request-body.json");
    const originalState = await service.status(complete.id);
    const updated = await service.updateMeasurements(complete.id, { roomLengthFt: 11 });
    expect(updated.id).not.toBe(complete.id);
    expect(await d.read(complete.id, "outbound-request-body.json")).toEqual(originalBody);
    expect(await service.status(complete.id)).toEqual(originalState);
    expect(await d.read(updated.id, "original-room.png")).toEqual(await d.read(complete.id, "original-room.png"));
    expect(updated.products).toEqual(complete.products);
    expect(d.selection).toHaveBeenCalledTimes(1);
    expect(d.analyzeRoom).toHaveBeenCalledTimes(1);
    expect(d.execute).not.toHaveBeenCalled();
  });
  it("can analyze a pre-photo frozen customer selection in a new draft without modifying its evidence", async () => {
    const saved = await service.prepare(input());
    const old = { ...saved, status: "prepared", proposal: undefined };
    await d.write(saved.id, "state.json", Buffer.from(JSON.stringify(old)), false);
    await d.write(saved.id, "outbound-request-body.json", Buffer.from("immutable old request"));
    const result = await analyze(await service.status(saved.id));
    expect(result.id).not.toBe(saved.id);
    expect(result.roomAnalysis).toBeDefined();
    expect((await service.status(saved.id)).status).toBe("prepared");
    expect((await d.read(saved.id, "outbound-request-body.json")).toString()).toBe("immutable old request");
  });
  it("claims analysis only once and never resumes it on status reads or process restart", async () => {
    const saved = await service.prepare(input()), claim = await service.claimAnalysis(saved.id);
    await expect(service.claimAnalysis(saved.id)).rejects.toThrow(/active attempt/);
    const reopened = new AppDraftService(d);
    expect((await reopened.status(saved.id)).status).toBe("analysis-failed");
    expect(d.analyzeRoom).not.toHaveBeenCalled();
    await service.runAnalysis(claim); await service.runAnalysis(claim);
    expect(d.analyzeRoom).toHaveBeenCalledTimes(1);
  });
  it("serializes overlapping prepare/measurement edits so new measurements cannot overwrite frozen evidence", async () => {
    const complete = await analyze(await service.prepare(input()));
    const [prepared, revised] = await Promise.all([
      service.prepareSelection(complete.id), service.updateMeasurements(complete.id, { roomWidthFt: 14 }),
    ]);
    expect(prepared.id).toBe(complete.id);
    expect(revised.id).not.toBe(complete.id);
    expect((await service.status(complete.id)).measurements).toEqual(input().measurements);
    expect(revised.measurements).toEqual({ roomWidthFt: 14 });
    expect(d.execute).not.toHaveBeenCalled();
  });
  it("a narrowly scoped architecture request does not authorize an unrelated window modification", async () => {
    const data = input(); data.architectureRequest = "Replace only the back-wall built-in shelf.";
    data.products[0].placementIntent = "Move the window to make space.";
    const complete = await analyze(await service.prepare(data));
    expect(complete.proposal!.conflicts.some(c => c.code === "architecture-preference" && c.blocking)).toBe(true);
    await expect(service.prepareSelection(complete.id)).rejects.toThrow(/conflicts/);
  });
  it("rejects a fabricated dimension or mismatched source instead of accepting a generic fallback", async () => {
    const invalid = offlinePhotoAnalysis("a".repeat(64));
    invalid.observations.dimensions.roomWidthFt = 12 as never;
    expect(() => validatePhotoObservations(invalid.observations)).toThrow(/must be unknown/);
    d.analyzeRoom = vi.fn(async () => offlinePhotoAnalysis("b".repeat(64)));
    const result = await analyze(await service.prepare(input()));
    expect(result.status).toBe("analysis-failed");
    expect(result.products).toHaveLength(1);
    expect(d.proposeLayout).not.toHaveBeenCalled();
  });
  it("authorizes only an explicit architecture request while keeping the camera and unlisted features locked", async () => {
    const data = input(); data.architectureRequest = "Replace only the back-wall built-in shelf.";
    data.products[0].placementIntent = "Replace the wall shelf as explicitly requested; put this chair in main-zone.";
    const complete = await analyze(await service.prepare(data));
    expect(complete.proposal!.conflicts.some(c => c.code === "architecture-preference")).toBe(false);
    await service.prepareSelection(complete.id);
    const body = JSON.parse((await d.read(complete.id, "outbound-request-body.json")).toString()).input;
    expect(body.prompt).toContain("The ONLY authorized architectural exception");
    expect(body.prompt).toContain(data.architectureRequest);
    expect(body.prompt).toContain("No other feature or camera change is authorized");
    expect(d.execute).not.toHaveBeenCalled();
  });
});

describe("the existing analyzeSourceRoom function with strict photo mode and mocked provider transport", () => {
  it("sends the exact image to vision and returns schema-versioned observations with unknown dimensions", async () => {
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "offline-test"); vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://managed.test");
    const observations = offlinePhotoAnalysis(sha256(image)).observations;
    const transport = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(observations) } }] })));
    vi.stubGlobal("fetch", transport);
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const url = "https://source.test/exact-saved-room.png";
    const result = await analyzeSourceRoom(url, "source", "living-room", log, undefined, { schemaVersion: 2, sourceSha256: sha256(image) });
    expect(result?.observations).toEqual(observations);
    const body = JSON.parse((transport.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.messages[1].content[1]).toEqual({ type: "image_url", image_url: { url, detail: "high" } });
    expect(body.response_format.json_schema.schema).toEqual(PHOTO_ROOM_OBSERVATIONS_SCHEMA);
    expect(body.messages[0].content).toContain("MUST be null");
    expect(result!.sourceSha256).toBe(sha256(image));
    await analyzeSourceRoom(url, "source", "living-room", log, undefined, { schemaVersion: 2, sourceSha256: sha256(image) });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(applyCustomerMeasurements(result!, {}).roomWidthFt.provenance).toBe("unknown");
  });
  it("caches failed analysis and retries only on an explicit retry flag", async () => {
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "offline-test"); vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://managed.test");
    const transport = vi.fn(async () => new Response(JSON.stringify({ error: { message: "offline failure" } }), { status: 503 }));
    vi.stubGlobal("fetch", transport);
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, options = { schemaVersion: 2 as const, sourceSha256: sha256(image) };
    expect(await analyzeSourceRoom("https://source.test/room", "source", "living-room", log, undefined, options)).toBeNull();
    await analyzeSourceRoom("https://source.test/room", "source", "living-room", log, undefined, options);
    expect(transport).toHaveBeenCalledTimes(1);
    await analyzeSourceRoom("https://source.test/room", "source", "living-room", log, undefined, { ...options, retryFailed: true });
    expect(transport).toHaveBeenCalledTimes(2);
  });
});