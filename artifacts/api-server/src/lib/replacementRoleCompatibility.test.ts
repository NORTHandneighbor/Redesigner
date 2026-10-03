import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import { FUNCTIONAL_ROLES, applyCustomerMeasurements, validatePhotoObservations, type FunctionalRole } from "./roomAnalysisPhoto.js";
import { decideReplacement, existingFunctionalRole, isReplacementRoleCompatible, productFunctionalRole, replacementCandidates } from "./customerReplacementPlanning.js";
import { proposePhotoAwareRoomLayout, type CustomerLayoutProduct } from "./roomLayoutPlan.js";

const products: CustomerLayoutProduct[] = [
  { id: "radley", name: "Macy's Radley Couch", category: "sectional", widthIn: 100, depthIn: 60 },
  { id: "stripe", name: "Performance Mini Stripe Rug", category: "rug" },
  { id: "lucca", name: "Lucca Iron Chandelier", category: "chandelier" },
  { id: "cameron", name: "Cameron 3 x 3 Cubby & Cabinet Wall Storage System", category: "storage" },
];
function room() {
  const a = offlinePhotoAnalysis("a".repeat(64)), o = a.observations;
  const e = { provenance: "visually-observed" as const, confidence: "high" as const };
  o.permanentFeatures = [];
  o.existingFurniture = [
    { ...e, id: "sectional", productType: "sectional", functionalRole: "seating", zoneId: "seating-zone",
      wallId: null, position: "foreground", description: "Existing sectional seating" },
    { ...e, id: "area-rug", productType: "rug", functionalRole: "rug", zoneId: "seating-zone",
      wallId: null, position: "foreground", description: "Existing area rug under the sectional" },
    { ...e, id: "blanket", productType: "throw blanket", functionalRole: "ceiling", zoneId: null,
      wallId: null, position: "front-right chaise", description: "Throw blanket draped over the front-right chaise/seat of the sectional" },
    { ...e, id: "media-cabinet", productType: "media cabinet", functionalRole: "media-storage", zoneId: "media-zone",
      wallId: "back-wall", position: "back wall", description: "Existing freestanding media cabinet" },
  ];
  o.ceilingFixtures = [{ ...e, id: "track-light", wallId: null, position: "ceiling center",
    description: "Existing central track-style ceiling light fixture" }];
  o.usableFurnitureZones = [
    { ...e, id: "seating-zone", wallId: null, position: "foreground", description: "Existing seating and rug footprint",
      suitableFor: ["seating", "rug"], blockedBy: ["sectional", "area-rug"] },
    { ...e, id: "media-zone", wallId: "back-wall", position: "back wall", description: "Existing media wall footprint",
      suitableFor: ["media-storage"], blockedBy: ["media-cabinet"] },
  ];
  return a;
}
const plan = (a = room(), selected = products) =>
  proposePhotoAwareRoomLayout(a, applyCustomerMeasurements(a, {}), selected);
beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Live network is forbidden"); })));
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

describe("explicit role compatibility, not text proximity", () => {
  const roleProducts: Record<FunctionalRole, CustomerLayoutProduct> = {
    seating: products[0], rug: products[1], ceiling: products[2], storage: products[3],
    "window-treatment": { id: "curtains", name: "Curtains", category: "window treatment" },
    "media-storage": { id: "media", name: "TV media console", category: "media storage" },
    table: { id: "table", name: "Coffee table", category: "table" },
    work: { id: "desk", name: "Desk", category: "desk" },
    sleep: { id: "bed", name: "Bed", category: "bed" },
    dining: { id: "dining", name: "Dining set", category: "dining" },
    wall: { id: "mirror", name: "Mirror", category: "mirror" },
    console: { id: "console", name: "Console", category: "console" },
    supporting: { id: "lamp", name: "Floor lamp", category: "lamp" },
    unknown: { id: "unknown", name: "Unclassified", category: "unknown" },
  };
  it.each(FUNCTIONAL_ROLES.flatMap(role => FUNCTIONAL_ROLES.map(target => ({ role, target }))))(
    "$role → $target", ({ role, target }) => {
      expect(isReplacementRoleCompatible(roleProducts[role], target)).toBe(role !== "unknown" && role === target);
    });
  it("matches the named sofa, rug and chandelier, while retaining cabinetry for review", () => {
    const a = room(), before = structuredClone(a);
    validatePhotoObservations(a.observations); // Semantic conflict is handled by planning, never rewriting evidence.
    const result = plan(a);
    expect(result.items.find(i => i.productId === "radley")).toMatchObject({ action: "replace", replacementCandidateId: "replacement-sectional" });
    expect(result.items.find(i => i.productId === "stripe")).toMatchObject({ action: "replace", replacementCandidateId: "replacement-area-rug" });
    expect(result.items.find(i => i.productId === "lucca")).toMatchObject({ action: "replace", replacementCandidateId: "fixture-track-light" });
    expect(result.items.find(i => i.productId === "cameron")).toMatchObject({ action: "review", replacementCandidateId: null });
    expect(result.items).toHaveLength(products.length);
    expect(result.replacementCandidates.some(c => c.existingObjectIds.includes("blanket"))).toBe(false);
    expect(a).toEqual(before);
  });
  it.each([
    { name: "Classic Voile Sheer Curtain", role: "window-treatment" },
    { name: "Lucca Iron Chandelier", role: "ceiling" },
    { name: "Performance Mini Stripe Rug", role: "rug" },
  ])("identifies $name in a broad decor catalog bucket without treating it as a blanket", ({ name, role }) => {
    expect(productFunctionalRole({ category: "decor", name })).toBe(role);
  });
  it.each(["blanket", "pillow", "art", "basket"])("rejects a %s mislabeled as every protected furnishing role", decor => {
    for (const role of ["ceiling", "seating", "rug", "window-treatment", "storage", "media-storage"] as const) {
      const a = room(), f = a.observations.existingFurniture[2];
      f.productType = decor; f.description = `${decor} on a sofa beneath a ceiling light beside the rug and cabinet`;
      f.functionalRole = role;
      const before = structuredClone(a);
      expect(existingFunctionalRole(f)).toBe("unknown");
      expect(replacementCandidates(a.observations).some(c => c.existingObjectIds.includes(f.id))).toBe(false);
      expect(a).toEqual(before);
    }
  });
  it("does not classify a legacy blanket by the sectional or lighting mentioned in its location", () => {
    const f = room().observations.existingFurniture[2];
    delete f.functionalRole; f.productType = null;
    f.description = "Throw blanket on sectional under ceiling light";
    expect(existingFunctionalRole(f)).toBe("unknown");
  });
  it.each(["Throw blanket", "Pillow", "Basket", "Artwork"])("cannot turn %s into a light via ceilingFixtures membership", description => {
    const a = room();
    a.observations.ceilingFixtures = [{ ...a.observations.ceilingFixtures[0], description }];
    const result = plan(a, [products[2]]);
    expect(result.items[0]).toMatchObject({ action: "review", replacementCandidateId: null });
    expect(result.conflicts.some(c => c.blocking)).toBe(true);
  });
  it.each([
    { product: products[2], type: "blanket", role: "ceiling" },
    { product: products[2], type: "basket", role: "ceiling" },
    { product: products[1], type: "sectional", role: "rug" },
    { product: products[0], type: "rug", role: "seating" },
    { product: products[3], type: "pillow", role: "storage" },
  ] as const)("rejects $product.name → $type even with a contradictory typed role", ({ product, type, role }) => {
    const a = room(), f = a.observations.existingFurniture[0];
    f.productType = type; f.description = `Existing ${type}`; f.functionalRole = role;
    a.observations.existingFurniture = [f]; a.observations.ceilingFixtures = [];
    a.observations.usableFurnitureZones = [];
    const decision = decideReplacement(product, replacementCandidates(a.observations), a.observations);
    expect(decision.candidate).toBeUndefined();
    expect(plan(a, [product]).items[0]).toMatchObject({ action: "review", replacementCandidateId: null });
  });
  it("requires explicit storage-to-media intent, never decor or a built-in replacement", () => {
    const a = room(), p = { ...products[3], placementPreference: "Use the existing media wall" };
    expect(plan(a, [p]).items[0]).toMatchObject({ action: "replace", replacementCandidateId: "replacement-media-cabinet" });
    expect(plan(a, [{ ...p, placementPreference: "Do not use the media wall" }]).items[0].action).toBe("review");
    a.observations.existingFurniture = [];
    a.observations.permanentFeatures = [{ ...a.observations.ceilingFixtures[0], id: "built-in-media", wallId: "back-wall",
      description: "Built-in TV media shelving" }];
    a.observations.usableFurnitureZones = [];
    expect(plan(a, [p]).items[0].action).toBe("review");
  });
  it("an open seating zone is not a fallback storage wall", () => {
    const a = room();
    a.observations.existingFurniture = [];
    a.observations.usableFurnitureZones = [{ ...a.observations.usableFurnitureZones[0], wallId: "back-wall", blockedBy: [] }];
    expect(plan(a, [products[3]]).items[0]).toMatchObject({ action: "review", zoneId: null });
  });
  it("a chair is not a sofa replacement just because its description mentions a nearby sectional", () => {
    const a = room(), f = a.observations.existingFurniture[0];
    f.productType = "chair"; f.description = "Armchair beside sectional";
    a.observations.existingFurniture = [f];
    expect(decideReplacement(products[0], replacementCandidates(a.observations), a.observations).candidate).toBeUndefined();
  });
});