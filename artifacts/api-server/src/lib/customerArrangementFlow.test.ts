import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { AppDraftService, type DraftState, type AppDraftDependencies } from "./appDraftService.js";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import { sha256 } from "./draftOnlyRender.js";
import { correctedRoomAnalysis, eligibleCabinetry } from "./homeownerObjectCorrections.js";
import { UpdateSavedArrangementBody } from "@workspace/api-zod";
import { validatePhotoObservations } from "./roomAnalysisPhoto.js";
import type { SavedSelection } from "./appCustomerSelection.js";

const note = "Replace the existing removable gray media/storage cabinetry on the left TV wall. Use that existing furniture footprint. Preserve the wall, TV, openings, architecture, camera viewpoint and room proportions.";
let files: Map<string, Buffer>, service: AppDraftService, d: AppDraftDependencies, state: DraftState;
const id = "11111111-1111-4111-8111-111111111111";
beforeEach(async () => {
  files = new Map();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Provider network forbidden"); }));
  const image = await sharp({ create: { width: 32, height: 24, channels: 3, background: "#fed" } }).png().toBuffer();
  const a = offlinePhotoAnalysis(sha256(image)), o = a.observations;
  const e = { confidence: "high" as const, provenance: "visually-observed" as const };
  o.visibleWalls[0] = { ...o.visibleWalls[0], id: "wall_left", label: "left wall", position: "left" };
  o.visibleWalls[1].oppositeWallId = "wall_left";
  o.windows[0].wallId = "wall_left";
  o.focalArea = { ...e, wallId: "wall_left", kind: "media-wall", description: "Left TV wall" };
  o.permanentFeatures = [{ ...e, id: "feature_1", wallId: "wall_left", position: "left side of the room",
    description: "Built-in or wall-length media/storage cabinetry along the left wall with paneled doors and glass-front upper sections." }];
  o.existingFurniture = [
    { ...e, id: "furniture_1", wallId: null, position: "back-right corner", description: "Large sectional sofa",
      productType: "sectional sofa", functionalRole: "seating", zoneId: "zone_1" },
    { ...e, id: "furniture_2", wallId: "wall_left", position: "left wall, mid-height",
      description: "Flat-screen television positioned on the left wall above the cabinetry.",
      productType: "television", functionalRole: "media-storage", zoneId: "zone_2" },
    { ...e, id: "furniture_3", wallId: null, position: "center floor", description: "Light-colored area rug",
      productType: "rug", functionalRole: "rug", zoneId: "zone_3" },
    { ...e, id: "furniture_4", wallId: null, position: "on sectional", description: "Throw blanket on the sectional",
      productType: "throw blanket", functionalRole: "unknown", zoneId: "zone_1" },
  ];
  o.usableFurnitureZones = [
    { ...e, id: "zone_1", wallId: null, position: "back-right corner", description: "Sectional footprint",
      suitableFor: ["seating"], blockedBy: ["furniture_1", "furniture_4"] },
    { ...e, id: "zone_2", wallId: "wall_left", position: "left wall",
      description: "Media/storage footprint along the left wall beneath and around the television.",
      suitableFor: ["media storage"], blockedBy: ["furniture_2"] },
    { ...e, id: "zone_3", wallId: null, position: "center floor", description: "Rug footprint",
      suitableFor: ["rug"], blockedBy: ["furniture_3"] },
  ];
  o.ceilingFixtures = [{ ...e, id: "fixture_1", wallId: null, position: "ceiling center",
    description: "Central track light fixture with multiple spot heads." }];
  o.permanentFeatures.push({ ...e, id: "feature_2", wallId: null, position: "ceiling center",
    description: "Track-style ceiling light fixture centered near the room." });
  validatePhotoObservations(o);
  const saved: SavedSelection = { roomType: "living room", direction: "", sourceSha256: a.sourceSha256,
    products: [
      { id: "radley", name: "Macy's Radley Couch", category: "sectional" },
      { id: "rug", name: "Performance Mini Stripe Rug", category: "rug" },
      { id: "lucca", name: "Lucca Iron Chandelier", category: "lamp" },
      { id: "cameron", name: "Cameron 3 x 3 Cubby & Cabinet Wall Storage System", category: "storage" },
    ].map((candidate, i) => ({ candidate, preference: "", references: [{ file: `product-${i + 2}.png`, sha256: sha256(image) }] })) };
  state = { id, status: "layout-review", approved: false, estimatedFit: true, createdAt: new Date().toISOString(),
    executeBefore: Date.now() + 3600000, roomAnalysis: a, measurements: {},
    products: saved.products.map(p => ({ productId: p.candidate.id, name: p.candidate.name, preference: "" })),
    referenceCapacity: { required: 4, supported: 7, withinCapacity: true, missingProductIds: [], message: "Photos fit." } };
  for (const [name, value] of [["state.json", state], ["customer-selection.json", saved]] as const)
    files.set(`${id}/${name}`, Buffer.from(JSON.stringify(value)));
  files.set(`${id}/original-room.png`, image);
  for (const p of saved.products) files.set(`${id}/${p.references[0].file}`, image);
  d = { read: async (id, name) => { const x = files.get(`${id}/${name}`); if (!x) throw new Error("Missing"); return x; },
    write: async (id, name, bytes, exclusive = true) => {
      if (exclusive && files.has(`${id}/${name}`)) throw new Error("Already exists");
      files.set(`${id}/${name}`, Buffer.from(bytes));
    },
    source: async () => image, product: vi.fn(async () => { throw new Error("Unexpected product refetch"); }),
    analyzeRoom: vi.fn(async () => { throw new Error("Vision forbidden"); }),
    execute: vi.fn(async () => { throw new Error("Render forbidden"); }) };
  service = new AppDraftService(d);
  state = await service.updateMeasurements(id, {});
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled(); expect(d.analyzeRoom).not.toHaveBeenCalled(); expect(d.execute).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
const input = () => ({ expectedRevision: 0, placements: [{ productId: "cameron", placementIntent: note }],
  objectCorrections: [{ observationId: "feature_1", classification: "removable" as const }] });

describe("saved arrangement notes and scoped homeowner corrections — provider forbidden", () => {
  it("resolves all four actual-shape products while preserving raw analysis and TV", async () => {
    const original = structuredClone(state), baseline = Buffer.from(files.get(`${id}/customer-selection.json`)!);
    const next = await service.updateArrangement(id, input());
    expect(next.roomAnalysis).toEqual(original.roomAnalysis);
    expect(next.measurements).toEqual(original.measurements);
    expect(files.get(`${id}/customer-selection.json`)).toEqual(baseline);
    expect(next.objectCorrections?.[0]).toMatchObject({ observationId: "feature_1", classification: "removable",
      provenance: "user-supplied", originalObservation: original.roomAnalysis!.observations.permanentFeatures[0] });
    expect(next.proposal?.items).toHaveLength(4);
    expect(next.proposal?.items.every(i => "action" in i && i.action === "replace")).toBe(true);
    const cam = next.proposal?.items.find(i => i.productId === "cameron");
    expect(cam).toMatchObject({ action: "replace", replacementCandidateId: "replacement-feature_1", wallId: "wall_left",
      zoneId: "zone_2", preference: note, placementIntent: note, fit: { status: "unverified" } });
    expect(cam?.warnings.join(" ")).toContain("Preserve the TV at its observed location");
    expect(next.proposal?.conflicts.filter(c => c.blocking)).toEqual([]);
    const projected = correctedRoomAnalysis(next.roomAnalysis!, next.objectCorrections);
    expect(projected.observations.existingFurniture.find(f => f.id === "furniture_2"))
      .toEqual(original.roomAnalysis!.observations.existingFurniture[1]);
    expect(projected.observations.visibleWalls).toEqual(original.roomAnalysis!.observations.visibleWalls);
    expect(await service.status(id)).toMatchObject({ arrangementRevision: 1, products: next.products });
    expect(next.products.find(p => p.productId === "cameron")?.preference).toBe(note);
    const reloaded = await service.updateMeasurements(id, {});
    expect(reloaded.proposal?.items.find(i => i.productId === "cameron")).toMatchObject({ action: "replace" });
    // Offline preparation proves correction survives the frozen validation path;
    // never call claim/run/execute or a provider.
    await service.prepareSelection(id);
    const manifest = JSON.parse(files.get(`${id}/input-manifest.json`)!.toString());
    expect(manifest.customerRoomContext.objectCorrections[0].provenance).toBe("user-supplied");
    expect(manifest.customerRoomContext.roomAnalysis).toEqual(original.roomAnalysis);
  });
  it.each(["permanent", "unknown"] as const)("keeps %s cabinetry in review and never picks another wall", async classification => {
    const next = await service.updateArrangement(id, { ...input(), objectCorrections: [{ observationId: "feature_1", classification }] });
    expect(next.proposal?.items.find(i => i.productId === "cameron")).toMatchObject({ action: "review", replacementCandidateId: null });
    expect(next.proposal?.conflicts.some(c => c.blocking)).toBe(true);
  });
  it("note alone is not permission to replace permanent features", async () => {
    const next = await service.updateArrangement(id, { expectedRevision: 0, placements: input().placements });
    expect(next.proposal?.items.find(i => i.productId === "cameron")).toMatchObject({ action: "review" });
  });
  it("does not silently use another wall when the edited note conflicts with the corrected footprint", async () => {
    const next = await service.updateArrangement(id, { ...input(),
      placements: [{ productId: "cameron", placementIntent: "Replace the media/storage cabinetry on the foreground wall." }] });
    expect(next.proposal?.items.find(i => i.productId === "cameron")).toMatchObject({ action: "review" });
    expect(next.proposal?.conflicts.some(c => c.blocking)).toBe(true);
  });
  it("can revoke an override or clear a saved note without dropping products", async () => {
    await service.updateArrangement(id, input());
    const next = await service.updateArrangement(id, { expectedRevision: 1, placements: [{ productId: "cameron", placementIntent: "" }],
      objectCorrections: [{ observationId: "feature_1", classification: "permanent" }] });
    expect(next.products).toHaveLength(4);
    expect(next.proposal?.items.find(i => i.productId === "cameron")).toMatchObject({ preference: "", action: "review" });
  });
  it.each(["wall_left", "window-1", "entry-1", "path-1", "feature_2", "furniture_2", "unknown"])(
    "rejects correction of protected or unrelated object %s with zero writes", async observationId => {
      const before = new Map(files);
      await expect(service.updateArrangement(id, { ...input(), objectCorrections: [{ observationId, classification: "removable" }] })).rejects.toThrow();
      expect(files).toEqual(before);
    });
  it.each(["Fixed structural millwork media/storage cabinetry", "Media cabinet with plumbing", "Kitchen storage cabinetry"])(
    "does not offer or accept architectural installation %s", description => {
      const a = structuredClone(state.roomAnalysis!);
      a.observations.permanentFeatures[0].description = description;
      expect(eligibleCabinetry(a.observations)).toEqual([]);
    });
  it("fails closed without a uniquely observed same-wall footprint", async () => {
    state.roomAnalysis!.observations.usableFurnitureZones = state.roomAnalysis!.observations.usableFurnitureZones.filter(z => z.id !== "zone_2");
    state.roomAnalysis!.observations.existingFurniture[1].zoneId = null;
    files.set(`${id}/state.json`, Buffer.from(JSON.stringify(state)));
    const next = await service.updateArrangement(id, input());
    expect(next.proposal?.items.find(i => i.productId === "cameron")).toMatchObject({ action: "review" });
  });
  it("never clears an unrelated blocker or a TV not reliably observed above the cabinetry", async () => {
    state.roomAnalysis!.observations.existingFurniture[1].description = "TV on the floor blocking the media area";
    files.set(`${id}/state.json`, Buffer.from(JSON.stringify(state)));
    const next = await service.updateArrangement(id, input());
    expect(next.proposal?.items.find(i => i.productId === "cameron")).toMatchObject({ action: "review" });
  });
  it("rejects stale revisions, unknown products and overlong notes without changing saved data", async () => {
    await service.updateArrangement(id, input());
    const before = new Map(files);
    for (const edit of [input(), { expectedRevision: 1, placements: [{ productId: "unselected", placementIntent: note }] },
      { expectedRevision: 1, placements: [{ productId: "cameron", placementIntent: "x".repeat(501) }] }]) {
      await expect(service.updateArrangement(id, edit)).rejects.toThrow();
      expect(files).toEqual(before);
    }
  });
  it("retains every saved input if planning fails", async () => {
    d.planRoom = vi.fn(async () => { throw new Error("Injected failure"); });
    const before = new Map(files);
    await expect(service.updateArrangement(id, input())).rejects.toThrow("Injected failure");
    expect(files).toEqual(before);
  });
  it("rejects edits to a frozen preparation", async () => {
    state.status = "prepared"; files.set(`${id}/state.json`, Buffer.from(JSON.stringify(state)));
    await expect(service.updateArrangement(id, input())).rejects.toThrow("layout review");
  });
  it("validates the complete request contract", () => {
    expect(UpdateSavedArrangementBody.safeParse(input()).success).toBe(true);
    expect(UpdateSavedArrangementBody.safeParse({ ...input(), placements: [{ productId: "cameron", placementIntent: "x".repeat(501) }] }).success).toBe(false);
    expect(UpdateSavedArrangementBody.safeParse({ ...input(), objectCorrections: [{ observationId: "feature_1", classification: "remove-all" }] }).success).toBe(false);
  });
  it("projects only observed, planner-accepted choices without changing saved evidence", async () => {
    const before = Buffer.from(files.get(`${id}/state.json`)!);
    const snapshot = await service.status(id);
    if (snapshot.proposal?.mode !== "photo-aware") throw new Error("Expected photo-aware proposal");
    for (const item of snapshot.proposal!.items) {
      const options = "replacementOptions" in item ? item.replacementOptions as Array<{ existingObjectIds: string[]; zoneId: string }> : [];
      for (const option of options) {
        expect(option.existingObjectIds.every(objectId => JSON.stringify(snapshot.roomAnalysis!.observations).includes(objectId))).toBe(true);
        expect(snapshot.proposal.replacementCandidates?.some(candidate =>
          candidate.zoneId === option.zoneId &&
          option.existingObjectIds.every(objectId => candidate.existingObjectIds.includes(objectId)))).toBe(true);
      }
    }
    expect(files.get(`${id}/state.json`)).toEqual(before);
  });
  it("excludes only explicitly chosen products and keeps original records/photos and frozen reference identities", async () => {
    const original = Buffer.from(files.get(`${id}/customer-selection.json`)!);
    const photos = [2, 3, 4, 5].map(n => Buffer.from(files.get(`${id}/product-${n}.png`)!));
    const next = await service.updateArrangement(id, { ...input(), omittedProductIds: ["rug"] });
    expect(next.products.map(p => p.productId)).toEqual(["radley", "rug", "lucca", "cameron"]);
    expect(next.proposal!.items.map(p => p.productId)).toEqual(["radley", "lucca", "cameron"]);
    expect(next.roomAnalysis).toEqual(state.roomAnalysis);
    expect(next.proposal!.conflicts.filter(c => c.blocking)).toEqual([]);
    await service.prepareSelection(id);
    const manifest = JSON.parse(files.get(`${id}/input-manifest.json`)!.toString());
    expect(manifest.products.map((p: { file: string }) => p.file)).toEqual(["product-2.png", "product-4.png", "product-5.png"]);
    const read = vi.fn(d.read); d.read = read;
    await (service as unknown as { frozen(id: string, output: string): Promise<unknown> }).frozen(id, "/tmp/reference-identity-proof");
    expect(read).not.toHaveBeenCalledWith(id, "product-3.png");
    expect(read).toHaveBeenCalledWith(id, "product-4.png");
    expect(files.get(`${id}/customer-selection.json`)).toEqual(original);
    [2, 3, 4, 5].forEach((n, i) => expect(files.get(`${id}/product-${n}.png`)).toEqual(photos[i]));
  });
  it("restores a left-out product through the same validation path", async () => {
    const next = await service.updateArrangement(id, { ...input(), omittedProductIds: ["rug"] });
    const restored = await service.updateArrangement(id, { expectedRevision: next.arrangementRevision!, omittedProductIds: [] });
    expect(restored.proposal!.items.map(p => p.productId)).toEqual(["radley", "rug", "lucca", "cameron"]);
    expect(restored.omittedProductIds).toEqual([]);
  });
  it("rejects unknown exclusions, empty arrangements and stale revisions atomically", async () => {
    const before = Buffer.from(files.get(`${id}/state.json`)!);
    for (const omittedProductIds of [["not-selected"], ["radley", "rug", "lucca", "cameron"]])
      await expect(service.updateArrangement(id, { expectedRevision: 0, omittedProductIds })).rejects.toThrow();
    await expect(service.updateArrangement(id, { expectedRevision: 8, omittedProductIds: ["rug"] })).rejects.toThrow(/changed/);
    expect(files.get(`${id}/state.json`)).toEqual(before);
  });
});