import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import { FUNCTIONAL_ROLES, applyCustomerMeasurements, validatePhotoObservations, type FunctionalRole } from "./roomAnalysisPhoto.js";
import { decideReplacement, existingFunctionalRole, isReplacementRoleCompatible, productFunctionalRole, replacementCandidates } from "./customerReplacementPlanning.js";
import { proposePhotoAwareRoomLayout, type CustomerLayoutProduct } from "./roomLayoutPlan.js";
import { resolveProductLightingRole } from "./productLightingRole.js";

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

describe("ceiling observation sources and subordinate replacement contents — offline only", () => {
  it.each(["ceilingFixtures", "permanentFeatures"] as const)(
    "Lucca replaces a track-style ceiling light in %s without ordinary furniture classification", source => {
      const a = room(), fixture = a.observations.ceilingFixtures[0];
      a.observations.ceilingFixtures = [];
      a.observations[source] = [fixture];
      const before = structuredClone(a);
      validatePhotoObservations(a.observations);
      const result = plan(a, [products[2]]);
      expect(result.items[0]).toMatchObject({ action: "replace", replacementCandidateId: "fixture-track-light",
        zoneId: fixture.id, fit: { status: "unverified" } });
      expect(result.items[0].orientation).toContain("existing connection");
      expect(result.items[0].orientation).toContain("Preserve ceiling geometry");
      expect(result.conflicts.filter(c => c.blocking)).toEqual([]);
      expect(a).toEqual(before);
    });
  it.each([
    "Existing chandelier", "Existing pendant light", "Existing ceiling fixture",
    "Central track-style ceiling light fixture", "Existing flush ceiling light",
    "Existing semi-flush ceiling light", "Ceiling-mounted track lighting",
  ])("accepts the observed %s as a target for selected ceiling lighting", description => {
    const a = room();
    a.observations.ceilingFixtures = [];
    a.observations.permanentFeatures = [{ ...room().observations.ceilingFixtures[0], description }];
    const p = { id: "new-light", name: "Selected Track Light", category: "ceiling light" };
    expect(plan(a, [p]).items[0].action).toBe("replace");
  });
  it.each(["Ceiling fan", "Ceiling vent", "Ceiling sprinkler", "Smoke detector", "Fixed architectural beam",
    "Throw blanket on sectional beneath a ceiling light", "Floor lamp"])("does not turn %s into a replaceable permanent light", description => {
    const a = room();
    a.observations.ceilingFixtures = [];
    a.observations.permanentFeatures = [{ ...room().observations.ceilingFixtures[0], description }];
    expect(plan(a, [products[2]]).items[0].action).toBe("review");
  });
  it.each([
    { provenance: "visually-estimated" as const, confidence: "medium" as const },
    { provenance: "visually-observed" as const, confidence: "low" as const },
    { provenance: "unknown" as const, confidence: "unknown" as const },
  ])("keeps $provenance/$confidence light evidence under review", evidence => {
    const a = room();
    Object.assign(a.observations.ceilingFixtures[0], evidence);
    expect(plan(a, [products[2]]).items[0].action).toBe("review");
  });
  it.each(["Relocate chandelier to a different ceiling position.", "Move the track light.", "Use a new connection."])(
    "does not infer relocation authorization from '%s'", placementPreference => {
      expect(plan(room(), [{ ...products[2], placementPreference }]).items[0].action).toBe("review");
    });
  it("preserves the existing connection when relocation is explicitly forbidden", () => {
    expect(plan(room(), [{ ...products[2], placementPreference: "Replace the track light; do not move its connection." }])
      .items[0].action).toBe("replace");
  });
  const accessories = [
    { id: "blanket", productType: "throw blanket", description: "Throw blanket draped over the front-right chaise/seat of the sectional" },
    { id: "pillows", productType: "pillows", description: "Throw pillows on the sectional" },
  ];
  function withAccessories() {
    const a = room(), o = a.observations;
    o.existingFurniture = [o.existingFurniture[0], o.existingFurniture[1],
      ...accessories.map(f => ({ ...o.existingFurniture[2], ...f, functionalRole: "unknown" as const }))];
    o.usableFurnitureZones = [o.usableFurnitureZones[0]];
    o.usableFurnitureZones[0].blockedBy.push(...accessories.map(f => f.id));
    return a;
  }
  it("Radley clears its sectional's blanket and pillows but remains fit-unverified", () => {
    const a = withAccessories(), before = structuredClone(a);
    validatePhotoObservations(a.observations);
    for (const selected of [[products[0]], [products[0], products[1]], [products[1], products[0]]]) {
      const result = plan(a, selected);
      expect(result.items.find(i => i.productId === "radley")).toMatchObject({
        action: "replace", replacementCandidateId: "replacement-sectional", fit: { status: "unverified" },
      });
      expect(result.conflicts.filter(c => c.blocking)).toEqual([]);
      expect(result.verifiedFit).toBe(false);
      expect(result.replacementCandidates.some(c => c.existingObjectIds.includes("blanket") ||
        c.existingObjectIds.includes("pillows"))).toBe(false);
    }
    expect(a).toEqual(before);
  });
  it("removable decor on a table leaves with that table, not as a furnishing replacement", () => {
    const a = room(), o = a.observations, template = o.existingFurniture[0];
    o.existingFurniture = [
      { ...template, id: "table", productType: "coffee table", functionalRole: "table", description: "Existing coffee table" },
      { ...template, id: "vase", productType: "vase", functionalRole: "unknown", description: "Removable vase on the coffee table" },
    ];
    o.usableFurnitureZones[0].blockedBy = ["table", "vase"];
    expect(plan(a, [{ id: "new-table", category: "table", name: "Selected coffee table" }]).items[0].action).toBe("replace");
  });
  it.each(["back-wall", "entry-1", "path-1", "fixed-built-in", "other-furniture"])(
    "still blocks Radley for true obstruction %s, even alongside its accessories", id => {
      const a = withAccessories(), o = a.observations;
      if (id === "fixed-built-in") o.permanentFeatures.push({ ...o.ceilingFixtures[0], id, description: "Built-in wall shelf" });
      if (id === "other-furniture") o.existingFurniture.push({
        ...o.existingFurniture[0], id, productType: "desk", functionalRole: "work", description: "Overlapping desk",
      });
      o.usableFurnitureZones[0].blockedBy.push(id);
      validatePhotoObservations(o);
      const result = plan(a, [products[0]]);
      expect(result.items[0].action).toBe("review");
      expect(result.conflicts.some(c => c.blocking && c.productIds.includes("radley"))).toBe(true);
    });
  it.each([
    "Throw blanket beside the sectional", "Throw blanket", "Fixed blanket attached to the sectional",
    "Throw blanket on another chair", "Throw blanket on the floor beside the sectional",
    "Artwork on the wall above the sectional", "Artwork hanging over the sectional",
  ])("does not clear unsupported/fixed accessory association '%s'", description => {
    const a = withAccessories();
    a.observations.existingFurniture.find(f => f.id === "blanket")!.description = description;
    expect(plan(a, [products[0]]).items[0].action).toBe("review");
  });
  it("does not treat an accessory with permanent-feature evidence as removable", () => {
    const a = withAccessories(), o = a.observations, blanket = o.existingFurniture.find(f => f.id === "blanket")!;
    o.existingFurniture = o.existingFurniture.filter(f => f.id !== blanket.id);
    o.permanentFeatures.push(blanket);
    expect(plan(a, [products[0]]).items[0].action).toBe("review");
  });
  it("does not clear uncertain accessories merely because they share the footprint", () => {
    const a = withAccessories(), blanket = a.observations.existingFurniture.find(f => f.id === "blanket")!;
    blanket.provenance = "visually-estimated";
    expect(plan(a, [products[0]]).items[0].action).toBe("review");
  });
  it("does not infer accessory ownership between two same-kind furniture objects", () => {
    const a = withAccessories();
    a.observations.existingFurniture.push({ ...a.observations.existingFurniture[0], id: "second-sectional", zoneId: null });
    const p = { ...products[0], placementPreference: "Replace sectional in seating-zone." };
    expect(plan(a, [p]).items[0].action).toBe("review");
  });
  it("a rejected sofa replacement cannot clear its accessories for another product", () => {
    const a = withAccessories(), o = a.observations;
    o.usableFurnitureZones[0].blockedBy.push("entry-1");
    o.existingFurniture.push({ ...o.existingFurniture[0], id: "table", productType: "table",
      functionalRole: "table", description: "Existing coffee table", zoneId: "table-zone" });
    o.usableFurnitureZones.push({ ...o.usableFurnitureZones[0], id: "table-zone", suitableFor: ["table"],
      blockedBy: ["table", "blanket"] });
    const table = { id: "new-table", category: "table", name: "Selected coffee table" };
    for (const selected of [[products[0], table], [table, products[0]]]) {
      const result = plan(a, selected);
      expect(result.items.every(i => i.action === "review")).toBe(true);
    }
  });
});

describe("actual saved Lucca metadata and duplicate fixture shape", () => {
  const lucca = { ...products[2], category: "lamp" };
  function duplicatedRoom() {
    const a = room(), e = { confidence: "high" as const, provenance: "visually-observed" as const };
    a.observations.ceilingFixtures = [{ ...e, id: "fixture_1", wallId: null, position: "ceiling center",
      description: "Central track light fixture with multiple spot heads." }];
    a.observations.permanentFeatures = [{ ...e, id: "feature_2", wallId: null, position: "ceiling center",
      description: "Track-style ceiling light fixture centered near the room." }];
    return a;
  }
  it("resolves the actual lamp-category Lucca as chandelier/ceiling", () => {
    expect(productFunctionalRole(lucca)).toBe("ceiling");
    expect(resolveProductLightingRole(lucca, "supporting", "ceiling"))
      .toEqual({ role: "ceiling", subtype: "chandelier" });
  });
  it.each([
    ["Table Lamp", "lamp", "supporting"], ["Floor Lamp", "lamp", "supporting"],
    ["Desk Lamp", "lamp", "supporting"], ["Pendant Light", "lamp", "ceiling"],
    ["Chandelier", "lamp", "ceiling"], ["Ceiling Light", "lighting", "ceiling"],
    ["Ronan Flush Mount", "lamp", "ceiling"], ["Ronan Semi-Flush Mount", "lamp", "ceiling"],
    ["Wall Sconce", "lamp", "wall"], ["Wall Sconce", "sconce", "wall"],
    ["Floor Lamp", "floor lamp", "supporting"], ["Classic Lamp", "floor lamp", "supporting"],
    ["Classic Lamp", "table lamp", "supporting"], ["Task Lamp", "desk lamp", "supporting"],
  ])("%s in %s resolves as %s", (name, category, expected) => {
    expect(productFunctionalRole({ name, category })).toBe(expected);
  });
  it.each([
    ["Chandelier", "floor lamp"], ["Table Lamp", "chandelier"], ["Wall Sconce", "ceiling light"],
    ["Chandelier", "rug"], ["Chandelier Table Lamp", "lamp"], ["Floor Lamp", "table lamp"],
    ["Flush Mount Cabinet", "lamp"], ["Chandelier Throw Blanket", "lamp"],
  ])("rejects contradictory identity %s / %s", (name, category) => {
    expect(productFunctionalRole({ name, category })).toBe("unknown");
  });
  it("merges the actual duplicated shape into one target with both source IDs", () => {
    const a = duplicatedRoom(), before = structuredClone(a);
    validatePhotoObservations(a.observations);
    const result = plan(a, [lucca, products[0], products[1], products[3]]);
    const ceiling = result.replacementCandidates.filter(c => c.role === "ceiling");
    expect(ceiling).toHaveLength(1);
    expect(ceiling[0]).toMatchObject({
      id: "fixture-fixture_1", zoneId: "fixture_1", existingObjectIds: ["fixture_1", "feature_2"],
      confidence: "high", provenance: "visually-observed", requiresReview: false,
    });
    expect(ceiling[0].sourceObservations?.map(s => [s.collection, s.observationId])).toEqual([
      ["ceilingFixtures", "fixture_1"], ["permanentFeatures", "feature_2"],
    ]);
    expect(result.items[0]).toMatchObject({ role: "ceiling", action: "replace", replacementCandidateId: "fixture-fixture_1" });
    expect(result.items[1]).toMatchObject({ action: "replace", replacementCandidateId: "replacement-sectional", fit: { status: "unverified" } });
    expect(result.items[2].action).toBe("replace");
    expect(result.items[3].action).toBe("review");
    expect(result.items).toHaveLength(4);
    expect(result.conflicts.filter(c => c.blocking).flatMap(c => c.productIds)).toEqual(["cameron"]);
    expect(result.items[0].warnings.join(" ")).not.toContain("Preserve and keep clear of Track-style ceiling light");
    expect(a).toEqual(before);
  });
  it.each(["position", "wallId", "description", "confidence", "provenance"] as const)(
    "does not merge conflicting or uncertain %s evidence", field => {
      const a = duplicatedRoom(), f = a.observations.permanentFeatures[0];
      if (field === "position") f.position = "ceiling left";
      if (field === "wallId") f.wallId = "back-wall";
      if (field === "description") f.description = "Ceiling pendant light centered near the room.";
      if (field === "confidence") f.confidence = "low";
      if (field === "provenance") f.provenance = "visually-estimated";
      expect(replacementCandidates(a.observations).filter(c => c.role === "ceiling")).toHaveLength(2);
      expect(plan(a, [lucca]).items[0].action).toBe("review");
    });
  it("retains different lights from both collections", () => {
    const a = duplicatedRoom();
    a.observations.permanentFeatures[0].position = "ceiling left";
    a.observations.ceilingFixtures.push({ ...a.observations.ceilingFixtures[0], id: "fixture_2", position: "ceiling right" });
    expect(replacementCandidates(a.observations).filter(c => c.role === "ceiling")).toHaveLength(3);
  });
  it("does not arbitrarily merge many-to-one fixture matches", () => {
    const a = duplicatedRoom();
    a.observations.ceilingFixtures.push({ ...a.observations.ceilingFixtures[0], id: "fixture_2" });
    expect(replacementCandidates(a.observations).filter(c => c.role === "ceiling")).toHaveLength(3);
    expect(plan(a, [lucca]).items[0].action).toBe("review");
  });
  it("does not merge lights without a specific connection location", () => {
    const a = duplicatedRoom();
    a.observations.ceilingFixtures[0].position = "ceiling";
    a.observations.permanentFeatures[0].position = "ceiling";
    expect(replacementCandidates(a.observations).filter(c => c.role === "ceiling")).toHaveLength(2);
  });
});