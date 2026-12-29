import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import { applyCustomerMeasurements, validatePhotoObservations, type PhotoRoomAnalysis } from "./roomAnalysisPhoto.js";
import { proposePhotoAwareRoomLayout, type CustomerLayoutProduct } from "./roomLayoutPlan.js";
import { decideReplacement, replacementCandidates } from "./customerReplacementPlanning.js";

export function furnishedLivingRoom(): PhotoRoomAnalysis {
  const a = offlinePhotoAnalysis("a".repeat(64)), o = a.observations;
  const e = { confidence: "high" as const, provenance: "visually-observed" as const };
  o.permanentFeatures = [];
  o.existingFurniture = [
    { ...e, id: "existing-sectional", description: "Existing sectional sofa", productType: "sectional", functionalRole: "seating",
      wallId: "foreground-wall", position: "seating footprint", zoneId: "seating-footprint" },
    { ...e, id: "existing-rug", description: "Existing rug under the sectional", productType: "rug", functionalRole: "rug",
      wallId: null, position: "seating footprint", zoneId: "seating-footprint" },
    { ...e, id: "existing-curtains", description: "Existing curtains at the visible window", productType: "curtains",
      functionalRole: "window-treatment", wallId: "back-wall", position: "left part of back wall", zoneId: null },
    { ...e, id: "existing-tv", description: "TV on the media wall", productType: "TV",
      functionalRole: "media-storage", wallId: "back-wall", position: "center of back wall", zoneId: null },
    { ...e, id: "existing-media-unit", description: "Existing freestanding TV media cabinet", productType: "media cabinet",
      functionalRole: "media-storage", wallId: "back-wall", position: "center of back wall", zoneId: "media-footprint" },
    { ...e, id: "existing-table", description: "Existing coffee table", productType: "coffee table",
      functionalRole: "table", wallId: null, position: "in front of sofa", zoneId: "table-footprint" },
  ];
  o.ceilingFixtures = [{ ...e, id: "existing-pendant", wallId: null, position: "ceiling center", description: "Existing pendant light" }];
  o.usableFurnitureZones = [
    { ...e, id: "seating-footprint", wallId: "foreground-wall", position: "seating footprint",
      description: "Occupied sectional and rug footprint away from circulation", suitableFor: ["seating", "rug"],
      blockedBy: ["existing-sectional", "existing-rug"] },
    { ...e, id: "media-footprint", wallId: "back-wall", position: "center of back wall",
      description: "Occupied freestanding TV cabinet footprint", suitableFor: ["media-storage"], blockedBy: ["existing-media-unit"] },
    { ...e, id: "table-footprint", wallId: null, position: "in front of sofa",
      description: "Occupied coffee table footprint", suitableFor: ["table"], blockedBy: ["existing-table"] },
  ];
  o.focalArea = { ...e, wallId: "foreground-wall", kind: "seating-zone", description: "Sectional seating area" };
  return a;
}
export const replacementProducts: CustomerLayoutProduct[] = [
  { id: "sofa", name: "Selected sectional", category: "sofa", widthIn: 100, depthIn: 40 },
  { id: "rug", name: "Selected rug", category: "rug", widthIn: 96, depthIn: 60 },
  { id: "curtains", name: "Selected curtains", category: "window treatment" },
  { id: "pendant", name: "Selected chandelier", category: "ceiling light" },
  { id: "media", name: "Selected TV media console", category: "media storage", widthIn: 70, depthIn: 18 },
  { id: "table", name: "Selected coffee table", category: "table", widthIn: 40, depthIn: 24 },
];
const plan = (a = furnishedLivingRoom(), products = replacementProducts, measurements = {}) =>
  proposePhotoAwareRoomLayout(a, applyCustomerMeasurements(a, measurements), products);

beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Live network is forbidden"); })));
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

describe("furnished living-room replacement planning — no providers", () => {
  it("uses six occupied same-role locations, without requiring an empty zone", () => {
    const a = furnishedLivingRoom(), original = structuredClone(a);
    validatePhotoObservations(a.observations);
    const result = plan(a);
    expect(result.items.map(i => i.productId)).toEqual(replacementProducts.map(p => p.id));
    expect(result.items.every(i => i.action === "replace" && i.replacementCandidateId)).toBe(true);
    expect(result.conflicts.filter(c => c.blocking)).toEqual([]);
    expect(result.items.find(i => i.productId === "sofa")?.zoneId).toBe("seating-footprint");
    expect(result.items.find(i => i.productId === "rug")?.zoneId).toBe("seating-footprint");
    expect(result.items.find(i => i.productId === "curtains")?.orientation).toContain("not the window");
    expect(result.items.find(i => i.productId === "pendant")?.orientation).toContain("Preserve ceiling geometry");
    expect(a).toEqual(original);
    expect(result.verifiedFit).toBe(false);
  });
  it("evaluates the observed media wall as focal, not the sectional's wall", () => {
    const result = plan();
    expect(result.focalWall.wallId).toBe("back-wall");
    expect(result.items[0].orientation).toContain("Face Back wall");
    const a = furnishedLivingRoom();
    a.observations.existingFurniture = a.observations.existingFurniture.filter(f => f.functionalRole !== "media-storage");
    expect(plan(a).focalWall.wallId).toBeNull();
  });
  it("uses customer-measured replacement footprints and exact product dimensions", () => {
    const result = plan(furnishedLivingRoom(), replacementProducts, {
      zoneDimensionsIn: { "seating-footprint": { widthIn: 110, depthIn: 65 }, "media-footprint": { widthIn: 60, depthIn: 24 } },
    });
    expect(result.items[0].fit.status).toBe("footprint-verified");
    expect(result.items.find(i => i.productId === "media")?.fit.status).toBe("conflict");
    expect(result.items).toHaveLength(6);
    expect(result.verifiedFit).toBe(false);
  });
  it("uses a reliably linked observed zone when an object's separate position is unknown", () => {
    const a = furnishedLivingRoom();
    a.observations.existingFurniture[0].position = null;
    expect(plan(a).items[0]).toMatchObject({ action: "replace", zoneId: "seating-footprint" });
  });
  it("classifies legacy objects by product type before incidental objects mentioned in descriptions", () => {
    const a = furnishedLivingRoom(), sofa = a.observations.existingFurniture[0];
    delete sofa.functionalRole;
    sofa.description = "Existing sectional beside a rug and coffee table";
    expect(replacementCandidates(a.observations).find(c => c.existingObjectIds.includes(sofa.id))?.role).toBe("seating");
  });
  it("preserves preferences/configuration and flags ambiguous same-role replacements", () => {
    const a = furnishedLivingRoom();
    a.observations.existingFurniture.push({ ...a.observations.existingFurniture[0],
      id: "second-sectional", zoneId: null, position: "another visible seating area" });
    const products = replacementProducts.map(p => ({ ...p, placementPreference: p.id === "sofa" ? "Face the TV; do not mirror the assembly." : "",
      configurationGuidance: ["Preserve exact module topology and handedness."] }));
    const result = plan(a, products);
    expect(result.items[0]).toMatchObject({ action: "review", preference: products[0].placementPreference,
      placementIntent: products[0].placementPreference, guidance: products[0].configurationGuidance });
    expect(result.conflicts.some(c => c.code === "replacement-review-required" && c.blocking)).toBe(true);
    expect(result.items).toHaveLength(6);
  });
  it.each(["entry-1", "path-1"])("does not clear protected opening/circulation %s for a replacement", id => {
    const a = furnishedLivingRoom();
    a.observations.usableFurnitureZones[0].blockedBy.push(id);
    const result = plan(a);
    expect(result.items[0].action).toBe("review");
    expect(result.conflicts.some(c => c.blocking && c.productIds.includes("sofa"))).toBe(true);
    expect(result.items).toHaveLength(6);
  });
  it("never replaces a built-in media feature", () => {
    const a = furnishedLivingRoom();
    a.observations.permanentFeatures.push({ ...a.observations.existingFurniture[4],
      id: "built-in-media", description: "Built-in TV media shelving" });
    a.observations.usableFurnitureZones[1].blockedBy.push("built-in-media");
    expect(plan(a).items.find(i => i.productId === "media")?.action).toBe("review");
  });
  it("only makes a photographed freestanding media console replaceable when its category is selected, never the TV", () => {
    const a = furnishedLivingRoom();
    const selected = replacementCandidates(a.observations, ["media-console"]);
    expect(selected.some(candidate => candidate.existingObjectIds.includes("existing-media-unit"))).toBe(true);
    expect(selected.some(candidate => candidate.existingObjectIds.includes("existing-tv"))).toBe(false);
    expect(replacementCandidates(a.observations, ["storage-bookcase"])
      .some(candidate => candidate.existingObjectIds.includes("existing-media-unit"))).toBe(false);
  });
  it("does not let another item rely on a replacement that was downgraded to review", () => {
    const a = furnishedLivingRoom();
    a.observations.existingFurniture.push({ ...a.observations.existingFurniture[0],
      id: "unresolved-object", functionalRole: "unknown", productType: null, zoneId: null, description: "Unclassified obstruction" });
    a.observations.usableFurnitureZones[1].blockedBy.push("unresolved-object");
    a.observations.usableFurnitureZones[2].blockedBy.push("existing-media-unit");
    for (const products of [replacementProducts, [...replacementProducts].reverse()]) {
      const result = plan(a, products);
      expect(result.items.find(i => i.productId === "media")?.action).toBe("review");
      expect(result.items.find(i => i.productId === "table")?.action).toBe("review");
      expect(result.items).toHaveLength(6);
    }
  });
  it("does not silently claim the same replacement twice", () => {
    const products = [...replacementProducts, { ...replacementProducts[0], id: "second-selected-sofa" }];
    const result = plan(furnishedLivingRoom(), products);
    expect(result.items).toHaveLength(7);
    expect(result.conflicts.some(c => c.code === "duplicate-replacement" && c.blocking)).toBe(true);
  });
  it("adds a product in a genuinely open observed zone when no same-role replacement exists", () => {
    const a = furnishedLivingRoom();
    a.observations.usableFurnitureZones.push({ ...a.observations.usableFurnitureZones[2],
      id: "open-chair-zone", description: "An open seating area", suitableFor: ["seating"], blockedBy: [] });
    const result = plan(a, [{ id: "chair", name: "Selected armchair", category: "chair" }]);
    expect(result.items[0]).toMatchObject({ action: "add", zoneId: "open-chair-zone" });
    expect(result.conflicts.filter(c => c.blocking)).toEqual([]);
  });
  it("uses an existing visible window even when no curtain or empty floor zone was detected", () => {
    const a = furnishedLivingRoom();
    a.observations.existingFurniture = a.observations.existingFurniture.filter(f => f.functionalRole !== "window-treatment");
    const result = plan(a, [replacementProducts[2]]);
    expect(result.items[0]).toMatchObject({ action: "add", zoneId: "window-1" });
    expect(result.conflicts.filter(c => c.blocking)).toEqual([]);
  });
  it("keeps unknown roles and uncertain ceiling-fixture suitability for customer review", () => {
    const a = furnishedLivingRoom();
    a.observations.ceilingFixtures[0].description = "Ceiling fan used for ventilation";
    expect(plan(a).items.find(i => i.productId === "pendant")?.action).toBe("review");
    expect(plan(a, [{ id: "unknown", name: "Unclassified item", category: "unknown" }]).items[0].action).toBe("review");
  });
  it("keeps architecture locked even in a note that also requests a valid fixture replacement", () => {
    const result = plan(furnishedLivingRoom(), [{ ...replacementProducts[3],
      placementPreference: "Replace ceiling fixture and remove ceiling." }]);
    expect(result.conflicts.some(c => c.code === "architecture-preference" && c.blocking)).toBe(true);
  });
  it("reads legacy observations without changing them; replacement candidates remain evidence-based", () => {
    const a = furnishedLivingRoom();
    delete a.policy; delete a.observations.ceilingGeometry; delete a.observations.focalArea.kind;
    for (const f of a.observations.existingFurniture) { delete f.functionalRole; delete f.zoneId; }
    const before = structuredClone(a);
    expect(() => validatePhotoObservations(a.observations)).toThrow();
    expect(validatePhotoObservations(a.observations, { allowLegacy: true })).toBe(a.observations);
    expect(plan(a).items).toHaveLength(6);
    expect(a).toEqual(before);
  });
  it.each(["sloped", "vaulted"] as const)("rejects uncertain %s ceiling claims instead of silently correcting them", shape => {
    const a = furnishedLivingRoom();
    a.observations.ceilingGeometry = { shape, description: "Uncertain perspective lines",
      confidence: "low", provenance: "visually-estimated" };
    expect(() => validatePhotoObservations(a.observations)).toThrow(/clear observed structural evidence/);
    expect(a.observations.ceilingGeometry.shape).toBe(shape);
  });
  it("permits explicit customer addition intent without claiming an existing-object replacement", () => {
    const a = furnishedLivingRoom();
    const p = { ...replacementProducts[0], placementPreference: "Add an additional sofa; keep the existing sectional." };
    expect(decideReplacement(p, replacementCandidates(a.observations), a.observations).action).toBe("add");
  });
});