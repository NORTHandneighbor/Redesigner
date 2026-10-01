/**
 * Unit tests for buildRestylePrompt, structural-fidelity grading helpers,
 * and buildNarrowedArchitecturePrompt.
 *
 * Verifies:
 *  - When catalog items are supplied, the prompt contains the catalog-only
 *    enforcement instruction ("do not add, invent, or substitute").
 *  - When catalog items are supplied, the generic style-furnishings fallback
 *    text is NOT used as the furnishing instruction.
 *  - When no catalog items are supplied, the generic style furnishings text IS
 *    used (so the test confirms the catalog path is distinct).
 *  - isGradeFailing / isGradePassing honour the Room_Rules.md §11 thresholds.
 *  - buildNarrowedArchitecturePrompt injects correction prefix and architecture
 *    clause while preserving the furnishing intent.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import sharp from "sharp";
import type { RoomCompositionPlan } from "./roomCompositionPlan.js";
import {
  buildRestylePrompt,
  buildDesignBrief,
  loadRoomRulesGuidance,
  callInteriorDesign,
  describeCatalogItems,
  planRoomFurnishings,
  buildFurnishingCandidateSnapshot,
  isGradeFailing,
  isGradePassing,
  normaliseGrade,
  buildNarrowedArchitecturePrompt,
  describeOpeningInventory,
  describeFunctionCriticalItems,
  validateGeneratedImageCanvas,
  runWithGradeCheck,
  gradeStructuralFidelity,
  probeGraderHealth,
  ProviderError,
  selectPrimaryReferenceProducts,
  selectProductReferenceImages,
  buildImageRoleManifest,
  selectNarrowProductRepairTarget,
  describeGradeFailures,
  isGradeNearThreshold,
  type CatalogPromptItem,
  type StructuralGradeResult,
  type PipelineLogger,
} from "./interiorRestyle.js";

describe("image-role manifest", () => {
  it("freezes labeled image roles and reference order for cohesive rendering", () => {
    const chair: CatalogPromptItem = {
      id: "chair-1",
      name: "Oak Chair",
      category: "chair",
      requiredCategory: "seating",
      shoppable: true,
      imageUrls: ["https://example.com/chair.jpg"],
    };
    const table: CatalogPromptItem = {
      id: "table-1",
      name: "Oak Table",
      category: "table",
      requiredCategory: "surface",
      shoppable: true,
      imageUrls: ["https://example.com/table.jpg"],
    };
    expect(buildImageRoleManifest([chair, table])).toEqual([
      {
        imageNumber: 2,
        productId: "chair-1",
        productName: "Oak Chair",
        requiredRole: "seating",
        referenceUrl: "https://example.com/chair.jpg",
        referencePurpose: "product_fidelity",
        referenceAngle: "primary",
        catalogImageIndex: 0,
      },
      {
        imageNumber: 3,
        productId: "table-1",
        productName: "Oak Table",
        requiredRole: "surface",
        referenceUrl: "https://example.com/table.jpg",
        referencePurpose: "product_fidelity",
        referenceAngle: "primary",
        catalogImageIndex: 0,
      },
    ]);
  });

  it("treats a sole Everett foyer console as product fidelity background support, never a workstation hero", () => {
    const everett: CatalogPromptItem = {
      id: "everett-console",
      name: "Everett Long Wood Foyer Table",
      category: "console",
      requiredCategory: "workstation-anchor",
      shoppable: true,
      imageUrls: ["https://example.com/everett.jpg"],
      notes: "turned-leg construction with a lower shelf",
      visualAttributes: {
        version: 1,
        dominantColor: "natural brown",
        colorValue: "mid",
        undertone: "warm",
        primaryMaterial: "wood",
        woodTone: "natural oak",
        formality: "tailored",
        visualWeight: "medium",
        finish: "matte",
      },
    };
    const manifest = buildImageRoleManifest([everett]);
    expect(manifest).toEqual([expect.objectContaining({
      imageNumber: 2,
      productId: "everett-console",
      requiredRole: "background-support",
      referencePurpose: "product_fidelity",
      referenceAngle: "primary",
    })]);

    const prompt = buildRestylePrompt(undefined, "home-office", undefined, [everett], undefined,
      undefined, undefined, undefined, manifest);
    expect(prompt).toContain("ORIGINAL ROOM AUTHORITY");
    expect(prompt).toContain("primary product-fidelity reference for Everett Long Wood Foyer Table");
    expect(prompt).toMatch(/long, narrow proportions.*support or leg construction.*shelf or drawer configuration/i);
    expect(prompt).toContain("turned-leg construction with a lower shelf");
    expect(prompt).not.toContain("legs/base, upholstery");
    expect(prompt).not.toMatch(/workstation-anchor|\bhero\b/i);
  });
});
import type { RoomAnalysis } from "./roomAnalysis.js";
import type { RoomProgram } from "./roomProgram.js";
import type { RoomLayoutPlan } from "./roomLayoutPlan.js";

describe("immutable furnishing candidate snapshots", () => {
  it("persists role scores and losing runners-up with the immutable cast", () => {
    const { program } = makeStage4Context();
    const snapshot = buildFurnishingCandidateSnapshot("living-room", [
      { id: "pale", name: "Pale Oak Linen Sofa", category: "sofa", widthIn: 72, depthIn: 34, heightIn: 32 },
      { id: "cool", name: "Cool Chrome Sofa", category: "sofa", widthIn: 72, depthIn: 34, heightIn: 32 },
    ], undefined, program);
    expect(snapshot.castingDiagnostics?.[0]).toMatchObject({
      roleId: "seating",
      selectedProductId: "pale",
      totalScore: expect.any(Number),
      coherenceScore: expect.any(Number),
      runnersUp: [],
    });
  });

  it("retains viable same-requirement alternatives in measured-room rank order", () => {
    const candidates: CatalogPromptItem[] = [
      { id: "large-sofa", name: "Large Sofa", category: "sofa", widthIn: 90, depthIn: 40, heightIn: 34 },
      { id: "small-sofa", name: "Small Sofa", category: "sofa", widthIn: 70, depthIn: 35, heightIn: 32 },
    ];
    const snapshot = buildFurnishingCandidateSnapshot("living-room", candidates, { widthFt: 10, lengthFt: 12 });
    const seating = snapshot.requirements.find((requirement) => requirement.requiredCategory === "seating");
    expect(snapshot.version).toBe(1);
    expect(snapshot.initialProductIds).toContain("small-sofa");
    expect(seating?.alternatives.map((item) => item.id)).toEqual(["small-sofa", "large-sofa"]);
    // The snapshot owns copies, not a live reference to the request catalog.
    candidates[1].name = "Changed after acceptance";
    expect(seating?.alternatives[0].name).toBe("Small Sofa");
  });

  it("ranks verified, room-fitting dimensions ahead of oversized and unsized catalog rank", () => {
    const snapshot = buildFurnishingCandidateSnapshot("living-room", [
      { id: "oversized", name: "Oversized Sofa", category: "sofa", widthIn: 160, depthIn: 80, heightIn: 36 },
      { id: "unsized", name: "Unsized Sofa", category: "sofa" },
      { id: "fitting", name: "Fitting Sofa", category: "sofa", widthIn: 72, depthIn: 34, heightIn: 32 },
    ], { widthFt: 10, lengthFt: 12, ceilingHeightFt: 8 });
    const seating = snapshot.requirements.find((requirement) => requirement.requiredCategory === "seating");
    expect(seating?.alternatives.map((item) => item.id)).toEqual(["fitting", "oversized", "unsized"]);
    expect(snapshot.initialProductIds).toContain("fitting");
  });

  it("records role-aware selections when one product matches multiple furnishing roles", () => {
    const snapshot = buildFurnishingCandidateSnapshot("living-room", [
      { id: "shared", name: "Console Table", category: "console table", widthIn: 40, depthIn: 14, heightIn: 30 },
      { id: "sofa", name: "Sofa", category: "sofa", widthIn: 72, depthIn: 34, heightIn: 32 },
    ], { widthFt: 12, lengthFt: 14 });
    expect(snapshot.initialSelections).toEqual(expect.arrayContaining([
      { requiredCategory: "seating", productId: "sofa" },
      { requiredCategory: "coffee-table", productId: "shared" },
    ]));
    expect(new Set(snapshot.initialProductIds).size).toBe(snapshot.initialProductIds.length);
  });
});

const mockEditWithGptImage = vi.hoisted(() => vi.fn());
const mockOutputSizeForSource = vi.hoisted(() => vi.fn().mockResolvedValue("2048x2048"));
vi.mock("./openaiImage.js", () => {
  class OpenAiImageError extends Error {
    userMessage = this.message;
  }
  return {
    editRoomWithReferences: mockEditWithGptImage,
    MAX_PRODUCT_REFERENCES: 7,
    outputSizeForSource: mockOutputSizeForSource,
    OpenAiImageError,
  };
});

// Pipeline orchestration tests use tiny image doubles; deterministic byte
// quality is covered independently in imageQuality.test.ts.
vi.mock("./technicalImageQuality.js", () => ({
  validateGeneratedImage: vi.fn().mockResolvedValue({
    width: 1024,
    height: 1024,
    pixels: 1_048_576,
    aspectRatio: 1,
    focusVariance: 100,
  }),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCatalogItem(name: string): CatalogPromptItem {
  return {
    name,
    category: "sofa",
    widthIn: 80,
    depthIn: 34,
    heightIn: 32,
    notes: null,
  };
}

function authoritativeLayout(productId: string, productName: string): RoomLayoutPlan {
  return {
    version: 2,
    label: "ESTIMATED LAYOUT",
    verifiedFit: false,
    roomSummary: {
      floorAreaSqFt: 120,
      boundaryDescription: "Rectangular room",
      approximateWidthFt: 10,
      approximateDepthFt: 12,
      dimensionSource: "vision-estimate",
      dimensionsConfidence: 0.7,
      walls: [{ id: "back-wall", label: "back wall", plane: "back", x: 0, y: 0.95, width: 1, depth: 0.05 }],
      doors: [],
      windows: [],
      closetsBuiltIns: [],
      usableWallSegments: [],
      circulationZones: [{ id: "walkway", label: "main walkway", reason: "Entry path", x: 0.4, y: 0, width: 0.2, depth: 1 }],
      noPlacementZones: [],
      focalWall: { wallId: "back-wall", reason: "Primary sightline" },
      recommendedFurnitureZones: [{ id: "seating-zone", label: "primary seating zone", reason: "Main function", x: 0.1, y: 0.2, width: 0.4, depth: 0.4 }],
      features: [],
    },
    placements: [{
      productId,
      productName,
      requiredCategory: "seating",
      referenceImageIndex: null,
      preserveExactProductIdentity: true,
      intendedZone: "primary seating zone",
      zoneId: "seating-zone",
      surface: "floor",
      wallId: null,
      orientation: "front-facing",
      x: 0.2,
      y: 0.3,
      width: 0.2,
      depth: 0.2,
      widthIn: 80,
      depthIn: 34,
      heightIn: 32,
      frontClearanceIn: 24,
      sideClearanceIn: 12,
      mainWalkwayIn: 36,
      reason: "Supports the room's seating function.",
      clearanceChecks: {
        front: { requiredIn: 12, plannedIn: 24, passes: true },
        side: { requiredIn: 0, plannedIn: 12, passes: true },
        mainWalkway: { requiredIn: 30, plannedIn: 36, passes: true },
        boundarySafe: true,
        overlapFree: true,
        obstructionFree: true,
      },
    }],
    omittedProducts: [],
    validationNotes: [],
  };
}

function makeStage4Context(): { analysis: RoomAnalysis; program: RoomProgram } {
  return {
    analysis: {
      version: 1,
      observedRoomType: "living room",
      shape: "rectangular",
      proportions: "balanced",
      estimatedFloorAreaSqFt: 160,
      estimatedCeilingHeightFt: 9,
      confidence: "high",
      fixedElements: {
        flooring: { material: "oak", tone: "warm", value: "light", description: "matte oak" },
        wallFinish: { color: "ivory", value: "light", undertone: "warm" },
        trimAndMillwork: "painted wood",
        builtIns: [],
        permanentFeatures: [],
      },
      naturalLight: { direction: "west", strength: "bright", quality: "warm" },
      openings: { windows: [], doors: [] },
      focalWall: { wallId: "north", rationale: "uninterrupted wall" },
      circulationPaths: ["entry to window"],
      existingFurnishings: [],
      constraints: [],
      capacity: { recommendedPieceCount: { min: 3, max: 5 }, rationale: "balanced" },
    },
    program: {
      version: 1,
      styleId: "warm-minimal",
      moodId: "warm-collected",
      paletteAnchors: {
        floorTone: "light warm oak",
        wallTreatment: "soft clay limewash",
        dominantWood: "pale oak",
        metalFinish: "aged bronze",
        accentColor: "burnt sienna",
        groundingValue: "espresso",
      },
      materialStory: ["pale oak", "linen", "travertine"],
      roles: [{
        id: "seating",
        label: "low seating",
        priority: 1,
        rationale: "anchors room",
        matchTerms: ["sofa"],
        materialBrief: "oat linen",
        placementIntent: "anchor the north wall",
      }],
      maxPieces: 3,
      compositionNotes: "Keep a generous center aisle.",
      excluded: [],
    },
  };
}

describe("selectPrimaryReferenceProducts", () => {
  it("preserves catalog order when selecting primary product-fidelity references", () => {
    const products: CatalogPromptItem[] = [
      { ...makeCatalogItem("Sofa One"), requiredCategory: "seating", imageUrls: ["sofa-1.jpg"] },
      { ...makeCatalogItem("Sofa Two"), requiredCategory: "seating", imageUrls: ["sofa-2.jpg"] },
      { ...makeCatalogItem("Coffee Table"), category: "table", requiredCategory: "coffee-table", imageUrls: ["table.jpg"] },
      { ...makeCatalogItem("Floor Lamp"), category: "lamp", requiredCategory: "lighting", imageUrls: ["lamp.jpg"] },
    ];

    expect(selectPrimaryReferenceProducts(products, 3).map((item) => item.name)).toEqual([
      "Sofa One",
      "Sofa Two",
      "Coffee Table",
    ]);
    expect(selectPrimaryReferenceProducts(products, 4).map((item) => item.name)).toEqual([
      "Sofa One",
      "Sofa Two",
      "Coffee Table",
      "Floor Lamp",
    ]);
  });

  it("requires a strong primary image and excludes placeholders and non-shoppable products", () => {
    const products: CatalogPromptItem[] = [
      { ...makeCatalogItem("Secondary Only"), imageUrls: ["", "secondary.jpg"] },
      { ...makeCatalogItem("Placeholder"), isPlaceholder: true, shoppable: false, imageUrls: ["placeholder.jpg"] },
      { ...makeCatalogItem("Not Shoppable"), shoppable: false, imageUrls: ["private.jpg"] },
      { ...makeCatalogItem("Primary Hero"), imageUrls: ["hero.jpg", "alternate.jpg"] },
    ];

    expect(selectPrimaryReferenceProducts(products)).toEqual([products[3]]);
  });

  it("caps primary references at seven by default", () => {
    const products = Array.from({ length: 9 }, (_, index): CatalogPromptItem => ({
      ...makeCatalogItem(`Product ${index + 1}`),
      requiredCategory: `role-${index + 1}`,
      imageUrls: [`product-${index + 1}.jpg`],
    }));

    expect(selectPrimaryReferenceProducts(products)).toHaveLength(7);
  });

  it("uses the frozen primary-angle decision instead of blindly taking the first catalog angle", () => {
    const product: CatalogPromptItem = {
      ...makeCatalogItem("Hero Chair"),
      imageUrls: ["lifestyle.jpg", "strong-hero.jpg"],
      primaryReferenceImage: { url: "strong-hero.jpg", score: 90, reasons: ["three-quarter view"] },
    };
    expect(selectProductReferenceImages([product])).toEqual([
      { item: product, url: "strong-hero.jpg", angle: "primary" },
    ]);
  });

  it("spends spare reference budget on an approved second angle only after all primary angles", () => {
    const sectional: CatalogPromptItem = {
      ...makeCatalogItem("Modular Sectional"),
      requiredCategory: "seating",
      primaryReferenceImage: {
        url: "sectional-hero.jpg",
        score: 90,
        reasons: ["three-quarter view"],
        secondaryUrl: "sectional-side.jpg",
        secondaryScore: 75,
      },
    };
    const table: CatalogPromptItem = {
      ...makeCatalogItem("Coffee Table"),
      category: "table",
      requiredCategory: "coffee-table",
      primaryReferenceImage: { url: "table-hero.jpg", score: 80, reasons: ["isolated product photography"] },
    };
    expect(selectProductReferenceImages([sectional, table], 3).map((reference) => reference.url)).toEqual([
      "sectional-hero.jpg",
      "table-hero.jpg",
      "sectional-side.jpg",
    ]);
  });
});

// ---------------------------------------------------------------------------
// describeCatalogItems
// ---------------------------------------------------------------------------

describe("describeCatalogItems", () => {
  it("returns empty string for an empty list", () => {
    expect(describeCatalogItems([])).toBe("");
  });

  it("includes item name and dimensions", () => {
    const text = describeCatalogItems([makeCatalogItem("The Grand Sofa")]);
    expect(text).toContain("The Grand Sofa");
    expect(text).toContain('80"W');
  });

  it("normalizes stale console workstation roles in catalog-facing description text", () => {
    const text = describeCatalogItems([{
      ...makeCatalogItem("Everett Long Wood Foyer Table"),
      category: "console",
      requiredCategory: "workstation-anchor",
    }]);
    expect(text).toContain('furnishing role "background-support"');
    expect(text).not.toContain("workstation-anchor");
  });

  it("caps at 10 items regardless of input length", () => {
    const items = Array.from({ length: 12 }, (_, i) => makeCatalogItem(`Item${i}`));
    const text = describeCatalogItems(items);
    expect(text).toContain("Item9");
    expect(text).not.toContain("Item10");
    expect(text).not.toContain("Item11");
  });
});

describe("source architecture inventories", () => {
  it("renders explicit zero windows and doors", () => {
    const { analysis } = makeStage4Context();
    expect(describeOpeningInventory(analysis)).toContain("exactly 0 window(s): 0 windows");
    expect(describeOpeningInventory(analysis)).toContain("Exactly 0 door(s): 0 doors");
  });

  it("renders wall and normalized positions for every opening", () => {
    const { analysis } = makeStage4Context();
    analysis.openings = {
      windows: [{ wallId: "left-wall", normalizedX: 0.2, normalizedWidth: 0.3 }],
      doors: [{ wallId: "back-wall", normalizedX: 0.6, normalizedWidth: 0.2, swingsInto: true }],
    };
    const inventory = describeOpeningInventory(analysis);
    expect(inventory).toContain("wall=left-wall, normalizedX=0.200, normalizedWidth=0.300");
    expect(inventory).toContain("wall=back-wall, normalizedX=0.600, normalizedWidth=0.200, swingsInto=true");
  });

  it("preserves a home-office desk and monitor as function critical", () => {
    const { analysis } = makeStage4Context();
    analysis.observedRoomType = "home office";
    analysis.functionCriticalItems = ["desk/work surface", "monitor"];
    expect(describeFunctionCriticalItems(analysis)).toMatch(/desk\/work surface.*monitor/i);
  });

  it("rejects an intermediate with a mismatched pinned canvas", async () => {
    const buffer = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "white" } })
      .png().toBuffer();
    await expect(validateGeneratedImageCanvas({ buffer, contentType: "image/png" }, "1536x1024"))
      .rejects.toMatchObject({ userMessage: expect.stringMatching(/unusable result/) });
  });
});

// ---------------------------------------------------------------------------
// Room furnishing plans
// ---------------------------------------------------------------------------

describe("planRoomFurnishings", () => {
  it("creates a complete playroom plan and uses catalog products before placeholders", () => {
    const candidates: CatalogPromptItem[] = [
      { id: "rug-1", name: "Wool Play Rug", category: "rug", imageUrls: ["rug.jpg"] },
      { id: "storage-1", name: "Low Toy Cubby", category: "storage", imageUrls: ["storage.jpg"] },
      { id: "seat-1", name: "Kids Reading Chair", category: "children chair", imageUrls: ["chair.jpg"] },
    ];

    const plan = planRoomFurnishings("play-room", candidates, { widthFt: 10, lengthFt: 12 });

    expect(plan.requirements.map((requirement) => requirement.id)).toEqual([
      "area-rug",
      "toy-storage",
      "baskets-bins",
      "child-seating",
      "activity-table",
      "reading-nook",
      "lighting",
      "wall-decor",
    ]);
    expect(plan.items).toHaveLength(8);
    expect(plan.items.find((item) => item.requiredCategory === "area-rug")).toMatchObject({
      id: "rug-1",
      shoppable: true,
    });
    expect(plan.items.find((item) => item.requiredCategory === "baskets-bins")).toMatchObject({
      isPlaceholder: true,
      shoppable: false,
    });
    expect(plan.openFloorGuidance).toMatch(/central floor area for active play/i);
  });

  it("omits the optional activity table when known playroom dimensions are too small", () => {
    const plan = planRoomFurnishings("play-room", [], { widthFt: 8, lengthFt: 10 });
    expect(plan.requirements.map((requirement) => requirement.id)).not.toContain("activity-table");
  });

  it("does not let generic adult furniture suppress child-specific playroom fillers", () => {
    const plan = planRoomFurnishings("play-room", [
      { id: "adult-chair", name: "Adult Club Chair", category: "chair" },
      { id: "dresser", name: "Walnut Dresser", category: "storage furniture" },
      { id: "bowl", name: "Ceramic Bowl", category: "decor" },
    ], { widthFt: 10, lengthFt: 12 });

    for (const category of ["toy-storage", "child-seating", "reading-nook", "wall-decor"]) {
      expect(plan.items.find((item) => item.requiredCategory === category)).toMatchObject({
        isPlaceholder: true,
        shoppable: false,
      });
    }
  });

  it("never assigns one catalog product to incompatible furnishing roles", () => {
    const plan = planRoomFurnishings("living-room", [
      {
        id: "multi-role-table",
        name: "Narrow Oak Console Coffee Table",
        category: "console table",
        widthIn: 42,
        depthIn: 16,
        heightIn: 30,
      },
    ], { widthFt: 12, lengthFt: 14 });

    const realAssignments = plan.items.filter((item) => item.id === "multi-role-table");
    expect(realAssignments).toHaveLength(1);
    expect(new Set(plan.items.filter((item) => item.shoppable).map((item) => item.id)).size)
      .toBe(plan.items.filter((item) => item.shoppable).length);
    expect(plan.items.filter((item) => item.id !== "multi-role-table"))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ isPlaceholder: true, shoppable: false }),
      ]));
  });

  it("accepts a kids activity table but rejects unrelated table types for the playroom slot", () => {
    const unrelated = planRoomFurnishings("play-room", [
      { id: "coffee", name: "Oak Coffee Table", category: "table" },
      { id: "dining", name: "Dining Table", category: "table" },
      { id: "console", name: "Entry Console Table", category: "table" },
    ], { widthFt: 10, lengthFt: 12 });
    expect(unrelated.items.find((item) => item.requiredCategory === "activity-table")).toMatchObject({
      isPlaceholder: true,
      shoppable: false,
    });

    const suitable = planRoomFurnishings("play-room", [
      { id: "activity", name: "Kids Craft Table", category: "activity table" },
    ], { widthFt: 10, lengthFt: 12 });
    expect(suitable.items.find((item) => item.requiredCategory === "activity-table")).toMatchObject({
      id: "activity",
      shoppable: true,
    });
  });

  it("defines a required plan for every supported room type", () => {
    for (const roomType of ["living-room", "kitchen", "dining-room", "bedroom", "bathroom", "play-room", "home-office"]) {
      expect(planRoomFurnishings(roomType, [], { widthFt: 12, lengthFt: 14 }).requirements.length).toBeGreaterThanOrEqual(5);
    }
  });

  it("keeps only priority-one roles when room dimensions are missing", () => {
    const plan = planRoomFurnishings("play-room", []);
    expect(plan.requirements.map((requirement) => requirement.id)).toEqual([
      "area-rug",
      "toy-storage",
      "child-seating",
    ]);
  });
});

// ---------------------------------------------------------------------------
// buildRestylePrompt — catalog priority and explicit filler
// ---------------------------------------------------------------------------

describe("buildRestylePrompt — catalog items present", () => {
  const items = [
    { ...makeCatalogItem("Lumbar Armchair"), id: "chair-1", imageUrls: ["chair.jpg"] },
    { ...makeCatalogItem("Oak Coffee Table"), id: "table-1", category: "coffee table", imageUrls: ["table.jpg"] },
  ];

  it("prompt prevents unplanned objects while allowing explicit missing-category filler", () => {
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    expect(prompt).toContain("EARTHY MODERN MATERIAL + STYLE DIRECTION —");
    expect(prompt).toContain("Do not introduce supporting objects beyond those authorized here");
  });

  it("prompt prioritizes listed catalog products", () => {
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    expect(prompt).toContain("CATALOG PRODUCT REFERENCES —");
    expect(prompt).toMatch(
      /IMAGE 2 — primary product-fidelity reference for Lumbar Armchair/i,
    );
  });

  it("prompt references the actual catalog item names", () => {
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    expect(prompt).toContain("Lumbar Armchair");
    expect(prompt).toContain("Oak Coffee Table");
  });

  it("prompt does NOT use the generic style-furnishings fallback when catalog items exist", () => {
    // When catalog items are supplied, the route must not fall back to the
    // generic invented-furniture style description ("warm minimalist japandi"
    // furnishings text).  The catalog block replaces it entirely.
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    // The fallback branch produces "Replace the furniture … with warm-minimal
    // interior design style pieces: …"; the catalog branch must not include that.
    expect(prompt).not.toMatch(/Replace the furniture.*with.*interior design style pieces/i);
  });

  it("prompt still includes the architecture-preservation clause", () => {
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    // Whether loaded from Room_Rules.md or the fallback, an architecture clause
    // should always be present.
    expect(prompt).toMatch(/preserv|exact camera|walls|ceiling/i);
  });

  it("prompt includes photorealism / style-notes section", () => {
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    expect(prompt).toContain("photorealistic");
  });

  it("requires a complete playroom instead of stopping after a few pieces", () => {
    const planned = planRoomFurnishings("play-room", [
      { id: "rug", name: "Plaid Area Rug", category: "rug", imageUrls: ["rug.jpg"] },
    ], { widthFt: 10, lengthFt: 12 }).items;
    const prompt = buildRestylePrompt(undefined, "play-room", { widthFt: 10, lengthFt: 12 }, planned);
    expect(prompt).toMatch(/complete, functional, professionally designed children's play room/i);
    expect(prompt).toMatch(/Use only restrained supporting/i);
    expect(prompt).not.toMatch(/requiredRole|NOT SHOPPABLE/i);
    expect(prompt).toMatch(/central floor area for active play/i);
  });

  it("uses the shared Room_Rules design DNA when no legacy style is supplied", () => {
    const prompt = buildRestylePrompt(undefined, "living-room", undefined, items);
    expect(prompt).toContain("EARTHY MODERN MATERIAL + STYLE DIRECTION");
    expect(prompt).toMatch(/Grounded architectural clarity|Earthy Modern/i);
    expect(prompt).not.toContain("Warm Minimal");
  });

  it("applies the North + Neighbor reference visual standard to rules-led designs", () => {
    const prompt = buildRestylePrompt(undefined, "living-room", undefined, items);
    expect(prompt).toContain("North + Neighbor interior");
    expect(prompt).toMatch(/warm (?:balanced|layered|natural) (?:exposure|daylight)/i);
    expect(prompt).toMatch(/tailored (?:upholstery|linen and wool)/i);
  });

  it("loads the reference visual standard from the live Room_Rules file", () => {
    expect(loadRoomRulesGuidance().visualQuality).toMatch(/natural daylight|realistic exposure/i);
  });

  it("applies the shared visual standard even when a legacy style is selected", () => {
    const prompt = buildRestylePrompt("transitional", "living-room", undefined, items);
    expect(prompt).toContain("North + Neighbor interior");
    expect(prompt).toMatch(/realistic exposure/i);
  });

  it("uses explicit image roles in the required compact production order", () => {
    const product: CatalogPromptItem = {
      ...makeCatalogItem("Oak Lounge Chair"),
      id: "chair-123",
      requiredCategory: "seating",
      imageUrls: ["chair-primary.jpg"],
    };
    const layoutPlan = authoritativeLayout(product.id!, product.name);
    const prompt = buildRestylePrompt(
      undefined,
      "living-room",
      undefined,
      [product],
      "warm-collected",
      null,
      null,
      layoutPlan,
    );
    const headings = [
      "ORIGINAL ROOM AUTHORITY —",
      "CATALOG PRODUCT REFERENCES —",
      "PRESERVED FUNCTION / EXACT ITEMS —",
      "COMPOSITION —",
      "DESIGN INTENT —",
      "EARTHY MODERN MATERIAL + STYLE DIRECTION —",
      "LIGHTING / PHOTOGRAPHY —",
      "SHORT NEGATIVE CONSTRAINTS —",
    ];

    for (let index = 1; index < headings.length; index++) {
      expect(prompt.indexOf(headings[index - 1])).toBeLessThan(prompt.indexOf(headings[index]));
    }
    expect(prompt.split("\n")).toHaveLength(8);
    expect(prompt).toContain(
      "IMAGE 2 — primary product-fidelity reference for Oak Lounge Chair",
    );
    expect(prompt).not.toContain("chair-123");
    expect(prompt).toContain("frame proportions, back and arm profile, cushion count and tailoring, upholstery");
    expect(prompt).toContain("Do not substitute, omit, duplicate, or redesign it");
    expect(prompt).toContain("Place Oak Lounge Chair");
    expect(prompt).not.toMatch(/normalized|zoneId|required role|x=0\.|verified fit|image-estimated|validation|chair-123/i);
    expect(prompt.split(/\s+/).length).toBeGreaterThanOrEqual(250);
    expect(prompt.split(/\s+/).length).toBeLessThanOrEqual(450);
  });

  it("compiles a one-product, four-filler office into fluent required-visible design direction", () => {
    const product: CatalogPromptItem = {
      ...makeCatalogItem("Oak Lounge Chair"),
      id: "chair-123",
      requiredCategory: "seating-role-internal",
      imageUrls: ["chair-primary.jpg"],
    };
    const layoutPlan = authoritativeLayout(product.id!, product.name);
    layoutPlan.placements[0].zoneId = "internal-zone-uuid-123";
    const { analysis, program } = makeStage4Context();
    analysis.fixedElements.wallFinish.color = "muted green";
    analysis.fixedElements.permanentFeatures = ["green wall paneling"];
    const composition: RoomCompositionPlan = {
      version: 1,
      heroObjectId: "catalog:chair-123",
      heroElement: "The Oak Lounge Chair is the midground hero",
      visualAssignments: [
        {
          objectId: "catalog:chair-123",
          layer: "midground",
          compositionRoles: ["hero"],
          rationale: "The accepted lounge chair leads the reading-room composition.",
        },
        {
          objectId: "preserved:original artwork",
          layer: "background",
          compositionRoles: ["background_anchor"],
          rationale: "The original artwork anchors the background while remaining exact.",
        },
        {
          objectId: "preserved:task chair",
          layer: "midground",
          compositionRoles: ["support"],
          rationale: "The task chair remains visually subordinate functional support.",
        },
        {
          objectId: "designer-filler:1",
          layer: "foreground",
          compositionRoles: ["grounding", "softness"],
          rationale: "The wool rug grounds the camera edge and adds textile softness.",
        },
        {
          objectId: "designer-filler:2",
          layer: "background",
          compositionRoles: ["vertical_balance"],
          rationale: "The sculptural plant provides natural height beside the paneling.",
        },
        {
          objectId: "designer-filler:3",
          layer: "midground",
          compositionRoles: ["support"],
          rationale: "The compact floor lamp supplies practical reading light.",
        },
      ],
      objectDispositions: [],
      compositionRoles: [
        { item: "Oak Lounge Chair", sourceKind: "catalog_product", role: "hero" },
        { item: "Everett Long Wood Foyer Table", sourceKind: "catalog_product", role: "background_anchor" },
        { item: "original artwork", sourceKind: "preserved_object", role: "background_anchor" },
        { item: "task chair", sourceKind: "preserved_object", role: "secondary_support" },
        { item: "basket", sourceKind: "preserved_object", role: "accent" },
        { item: "rug: create foreground softness", sourceKind: "designer_filler", role: "primary_support" },
        { item: "plant: create vertical balance", sourceKind: "designer_filler", role: "accent" },
        { item: "small_lighting: provide a compact floor lamp", sourceKind: "designer_filler", role: "accent" },
      ],
      compositionNeeds: {
        foregroundGrounding: { status: "resolved", evidenceObjectIds: ["designer-filler:1"] },
        softness: { status: "resolved", evidenceObjectIds: ["designer-filler:1"] },
        verticalBalance: { status: "resolved", evidenceObjectIds: ["designer-filler:2"] },
        wallBalance: { status: "resolved", evidenceObjectIds: ["preserved:original artwork"] },
        practicalLighting: { status: "resolved", evidenceObjectIds: ["designer-filler:3"] },
        materialRepetition: { status: "resolved", evidenceObjectIds: ["catalog:chair-123"] },
      },
      visualHierarchy: {
        foreground: ["The wool rug creates foreground softness"],
        midground: ["The Oak Lounge Chair anchors the midground"],
        background: ["The green wall paneling holds the background"],
        verticalAccents: ["The sculptural plant creates vertical balance"],
      },
      materialStrategy: {
        dominantWood: "warm oak",
        secondaryMaterials: ["aged bronze"],
        textileStrategy: ["nubby wool"],
        materialApplications: [{
          targetObjectIds: ["catalog:chair-123"],
          target: "Oak Lounge Chair",
          material: "nubby oat wool",
          purpose: "soften the accepted chair while keeping it tactile and prominent",
        }],
      },
      stylingStrategy: {
        designerFillers: [
          {
            category: "rug",
            purpose: "create foreground softness",
            placement: "at the camera edge outside the walkway",
            visualPriority: "low",
            shoppable: false,
            state: "assigned",
            styleSignal: "a refined wool or natural-fiber field",
            counterbalanceRole: "offset rustic cues",
            renderExpectation: "required_visible",
          },
          {
            category: "plant",
            purpose: "create vertical balance",
            placement: "beside the green wall paneling",
            visualPriority: "medium",
            shoppable: false,
            state: "assigned",
            styleSignal: "sculptural organic greenery",
            counterbalanceRole: "offset rustic cues",
            renderExpectation: "required_visible",
          },
          {
            category: "small_lighting",
            purpose: "provide a compact floor lamp",
            placement: "beside the Oak Lounge Chair",
            visualPriority: "low",
            shoppable: false,
            state: "assigned",
            styleSignal: "a simple sculptural ceramic or blackened-metal light",
            counterbalanceRole: "offset rustic cues",
            renderExpectation: "required_visible",
          },
          {
            category: "art",
            purpose: "give the work wall a quiet focal counterpoint",
            placement: "on the wall above the workstation",
            visualPriority: "medium",
            shoppable: false,
            state: "assigned",
            styleSignal: "one large tonal abstract artwork",
            counterbalanceRole: "offset traditional cues",
            renderExpectation: "required_visible",
          },
        ],
        negativeSpaceInstructions: ["Keep the entry-to-window circulation path completely open"],
        focalMoments: ["The Oak Lounge Chair is the primary focal moment"],
        styleRiskSignals: [{
          source: "architecture",
          risk: "rustic",
          strength: "strong",
          rationale: "the existing millwork carries strong rustic cues",
        }, {
          source: "catalog",
          risk: "traditional",
          strength: "moderate",
          rationale: "the accepted wood furnishing carries traditional cues",
        }],
        styleResponse: {
          forms: "clean-lined silhouettes",
          artDirection: "one large tonal artwork",
          textileDirection: "tailored linen and wool",
          objectDirection: "edited sculptural accents",
          greeneryDirection: "tall loose-branched greenery",
        },
      },
      lightingStrategy: {
        daylight: "Preserve warm daylight from the existing window",
        practicalLighting: [{
          sourceObjectId: "designer-filler:3",
          source: "compact floor lamp",
          purpose: "create a warm reading pool beside the chair",
        }],
        exposureIntent: "Balance interior exposure without clipping the window",
        shadowIntent: "Use soft dimensional shadows to reveal wool and oak texture",
      },
      preservedItems: [
        { item: "original artwork", mode: "exact" },
        { item: "task chair", mode: "functional" },
        { item: "basket", mode: "optional" },
      ],
      compositionSummary: "A complete Earthy Modern reading room with layered depth and deliberate negative space.",
    };
    const prompt = buildRestylePrompt(
      program.styleId,
      "home-office",
      undefined,
      [product],
      program.moodId,
      analysis,
      program,
      layoutPlan,
      buildImageRoleManifest([product]),
      composition,
    );

    const ordered = [
      "ORIGINAL ROOM AUTHORITY —",
      "CATALOG PRODUCT REFERENCES —",
      "PRESERVED FUNCTION / EXACT ITEMS —",
      "COMPOSITION —",
      "DESIGN INTENT —",
      "EARTHY MODERN MATERIAL + STYLE DIRECTION —",
      "LIGHTING / PHOTOGRAPHY —",
      "SHORT NEGATIVE CONSTRAINTS —",
    ];
    ordered.slice(1).forEach((heading, index) =>
      expect(prompt.indexOf(ordered[index])).toBeLessThan(prompt.indexOf(heading)));
    expect(prompt.split("\n")).toHaveLength(8);
    expect(prompt).toContain("Keep original artwork exactly as shown");
    expect(prompt).toContain("Maintain a fully functional workstation—desk, ergonomic task chair, monitor, and task lighting—in approximately the current relationship");
    expect(prompt).toContain("movable elements may be visually refined or replaced");
    expect(prompt).toContain("basket remain optional");
    expect(prompt).toContain(
      "Use nubby oat wool on Oak Lounge Chair to add tactile contrast and material depth",
    );
    expect(prompt).toContain("Use clean-lined silhouettes and edited sculptural accents");
    expect(prompt).not.toMatch(/generic beige|cold minimal|strong rustic cues|moderate traditional cues/i);
    expect(prompt).toContain("Complete the redesign with 4 clearly visible interventions");
    expect(prompt).toContain("a generous tailored wool area rug grounding the open foreground");
    expect(prompt).toContain("one tall loose-branched sculptural plant in a simple stoneware vessel near the Everett console");
    expect(prompt).toContain("one large tonal abstract artwork hung directly on the paneled wall above the Everett console");
    expect(prompt).toContain(
      "Place Everett Long Wood Foyer Table against the paneled background wall as a secondary anchor, clearly subordinate to the workstation",
    );
    expect(prompt).toContain("Make the workstation the compositional hero");
    expect(prompt).not.toContain("Keep Oak Lounge Chair as the visual hero");
    expect(prompt).not.toContain("Purposeful supports only");
    expect(prompt).toContain("Use compact floor lamp to create a warm reading pool");
    expect(prompt).toContain("Keep the entry-to-window circulation path completely open");
    expect(prompt).toContain("abstract art");
    expect(prompt).not.toContain("dominantRisk");
    expect(prompt).not.toMatch(/internal-zone|seating-role-internal|chair-123|normalized|x=0\.|styleRiskSignals|styleResponse|renderExpectation/i);
    expect(prompt).toContain("artwork hung directly on the paneled wall above the Everett console");
    expect(prompt).not.toMatch(/SHORT NEGATIVE CONSTRAINTS[^\n]*green wall paneling/i);
    expect(prompt.split(/\s+/).length).toBeGreaterThanOrEqual(325);
    expect(prompt.split(/\s+/).length).toBeLessThanOrEqual(400);
  });

  it("separates strict architecture from high furniture and styling freedom", () => {
    const prompt = buildRestylePrompt(undefined, "bedroom", undefined, []);

    expect(prompt).toMatch(/camera, perspective, crop, room geometry, fixed architecture, openings, and permanent flooring/i);
    expect(prompt).toMatch(/specified rugs may cover the flooring/i);
    expect(prompt).toContain("DESIGN INTENT");
  });

  it("includes style palette materials and forms in the shared design brief", () => {
    const analysis: RoomAnalysis = {
      version: 1,
      observedRoomType: "living room",
      shape: "rectangular",
      proportions: "balanced",
      estimatedFloorAreaSqFt: 160,
      estimatedCeilingHeightFt: 9,
      confidence: "high",
      fixedElements: {
        flooring: { material: "oak", tone: "warm", value: "light", description: "matte oak" },
        wallFinish: { color: "ivory", value: "light", undertone: "warm" },
        trimAndMillwork: "painted wood",
        builtIns: [],
        permanentFeatures: [],
      },
      naturalLight: { direction: "west", strength: "bright", quality: "warm" },
      openings: { windows: [], doors: [] },
      focalWall: { wallId: "north", rationale: "uninterrupted wall" },
      circulationPaths: ["entry to window"],
      existingFurnishings: [],
      constraints: [],
      capacity: { recommendedPieceCount: { min: 3, max: 5 }, rationale: "balanced" },
    };
    const program: RoomProgram = {
      version: 1,
      styleId: "warm-minimal",
      moodId: "warm-collected",
      paletteAnchors: {
        floorTone: "light warm oak",
        wallTreatment: "soft clay limewash",
        dominantWood: "pale oak",
        metalFinish: "aged bronze",
        accentColor: "burnt sienna",
        groundingValue: "espresso",
      },
      materialStory: ["pale oak", "linen", "travertine"],
      roles: [{
        id: "seating",
        label: "low seating",
        priority: 1,
        rationale: "anchors room",
        matchTerms: ["sofa"],
        materialBrief: "oat linen",
        placementIntent: "anchor the north wall",
      }],
      maxPieces: 3,
      compositionNotes: "Keep a generous center aisle.",
      excluded: [],
    };
    const brief = buildDesignBrief(program, analysis, loadRoomRulesGuidance());
    expect(brief).toContain("Palette anchors:");
    expect(brief).toContain("Forms:");
    expect(brief).toContain("Earthy Modern required signals:");
    expect(brief.split(/\s+/).length).toBeGreaterThanOrEqual(120);
    expect(brief.split(/\s+/).length).toBeLessThanOrEqual(180);
    expect(brief.indexOf("Palette anchors:")).toBeLessThan(brief.indexOf("Material story:"));
    expect(brief.indexOf("Material story:")).toBeLessThan(brief.indexOf("Earthy Modern required signals:"));
  });
});

describe("buildRestylePrompt — empty catalog list (generic fallback)", () => {
  it("uses the generic style furnishings text when no catalog items are provided", () => {
    const prompt = buildRestylePrompt("coastal", "living-room", undefined, []);
    // A legacy value must not direct a new prompt.
    expect(prompt).toMatch(/Earthy Modern/i);
    // And the catalog enforcement text should be absent
    expect(prompt).not.toContain("ONLY the products listed above");
  });
});

describe("buildRestylePrompt — room dimensions", () => {
  it("does not expose room-measurement metadata when dimensions are supplied", () => {
    const prompt = buildRestylePrompt(
      "modern",
      "living-room",
      { widthFt: 14, lengthFt: 20, ceilingHeightFt: 9 },
      [makeCatalogItem("Side Chair")],
    );
    expect(prompt).not.toContain("14");
    expect(prompt).not.toContain("20");
    expect(prompt).not.toContain("9-foot");
  });

  it("omits dimension text when no dimensions are supplied", () => {
    const prompt = buildRestylePrompt("modern", "living-room", undefined, [
      makeCatalogItem("Side Chair"),
    ]);
    expect(prompt).not.toContain("The room measures");
  });
});

// ---------------------------------------------------------------------------
// Structural-fidelity grading helpers (Room_Rules.md §11–13)
// ---------------------------------------------------------------------------

/** Build a minimal StructuralGradeResult for testing. */
function makeGrade(overrides: Partial<StructuralGradeResult> = {}): StructuralGradeResult {
  return {
    hard_fail: false,
    hard_fail_reasons: [],
    scores: {
      architecture_camera: 28,
      function_must_keep: 14,
      style_legibility: 18,
      style_separation: 9,
      scale_layout: 9,
      buildability: 4,
      photorealism: 4,
      brand_quality: 4,
      catalog_product_fidelity: 20,
    },
    catalog_product_fidelity_details: [],
    total: 110,
    detected_style: "warm-minimal",
    regeneration_instruction: "",
    ...overrides,
  };
}

describe("isGradeFailing", () => {
  it("returns false for a fully passing grade", () => {
    expect(isGradeFailing(makeGrade())).toBe(false);
  });

  it("returns true when hard_fail is true", () => {
    expect(isGradeFailing(makeGrade({ hard_fail: true }))).toBe(true);
  });

  it("returns true when architecture_camera score is below 27", () => {
    const g = makeGrade();
    g.scores.architecture_camera = 26;
    expect(isGradeFailing(g)).toBe(true);
  });

  it("returns true when total is below 85 even with acceptable architecture", () => {
    expect(isGradeFailing(makeGrade({ total: 84 }))).toBe(true);
  });

  it("returns true when style legibility is below 16 even with acceptable architecture", () => {
    const g = makeGrade();
    g.scores.style_legibility = 15;
    expect(isGradeFailing(g)).toBe(true);
  });

  it("returns false when architecture_camera is exactly 27", () => {
    const g = makeGrade();
    g.scores.architecture_camera = 27;
    expect(isGradeFailing(g)).toBe(false);
  });

  it("returns true when both hard_fail and low arch score are present", () => {
    const g = makeGrade({ hard_fail: true });
    g.scores.architecture_camera = 20;
    expect(isGradeFailing(g)).toBe(true);
  });
});

describe("isGradePassing", () => {
  it("returns true for a fully passing grade", () => {
    expect(isGradePassing(makeGrade())).toBe(true);
  });

  it("returns false when total is below 85", () => {
    expect(isGradePassing(makeGrade({ total: 84 }))).toBe(false);
  });

  it("returns false when hard_fail is true even with high scores", () => {
    expect(isGradePassing(makeGrade({ hard_fail: true, total: 92 }))).toBe(false);
  });

  it("returns false when architecture_camera is below 27", () => {
    const g = makeGrade({ total: 90 });
    g.scores.architecture_camera = 25;
    expect(isGradePassing(g)).toBe(false);
  });

  it("returns false when style legibility is below 16", () => {
    const g = makeGrade();
    g.scores.style_legibility = 15;
    expect(isGradePassing(g)).toBe(false);
  });

  it("returns true when total=102, arch=27, and style=16 exactly (boundary)", () => {
    const g = makeGrade({ total: 102 });
    g.scores.architecture_camera = 27;
    g.scores.style_legibility = 16;
    expect(isGradePassing(g)).toBe(true);
  });
});

describe("buildNarrowedArchitecturePrompt", () => {
  const basePrompt =
    "Edit this photograph of a living room. Preserve the exact camera position. " +
    "Replace the furniture, soft furnishings, and decor with warm minimalist japandi pieces.";

  it("includes the correction retry prefix", () => {
    const result = buildNarrowedArchitecturePrompt(basePrompt, "");
    expect(result).toMatch(/ARCHITECTURE CORRECTION RETRY/i);
  });

  it("embeds the grader's regeneration_instruction when provided", () => {
    const result = buildNarrowedArchitecturePrompt(
      basePrompt,
      "Preserve the window on the left wall.",
    );
    expect(result).toContain("Preserve the window on the left wall.");
  });

  it("preserves the furnishing intent from the original prompt", () => {
    const result = buildNarrowedArchitecturePrompt(basePrompt, "");
    // The 'Replace...' segment from the original prompt should survive
    expect(result).toMatch(/Replace the furniture/i);
  });

  it("adds a strict architecture-lock clause", () => {
    const result = buildNarrowedArchitecturePrompt(basePrompt, "");
    // Must include strong structural language (from loadRoomRulesGuidance fallback
    // or Room_Rules.md) and the added explicit instruction
    expect(result).toMatch(/window|wall|ceiling|camera/i);
    expect(result).toMatch(/CRITICAL REQUIREMENT/i);
  });

  it("instructs the model not to use style reference images", () => {
    const result = buildNarrowedArchitecturePrompt(basePrompt, "");
    expect(result).toMatch(/no style references|Do not include style reference/i);
  });

  it("handles a prompt with 'Furnish' instead of 'Replace'", () => {
    const furnishPrompt =
      "Edit this photograph. Preserve the exact room. " +
      "Furnish the room with these specific real products: Oak Sofa.";
    const result = buildNarrowedArchitecturePrompt(furnishPrompt, "");
    expect(result).toContain("Furnish the room with these specific real products: Oak Sofa.");
  });

  it("handles a prompt with no recognizable furnishing keyword gracefully", () => {
    const minimalPrompt = "Apply a coastal style to this room.";
    const result = buildNarrowedArchitecturePrompt(minimalPrompt, "");
    // Falls back to the full original prompt
    expect(result).toContain("Apply a coastal style to this room.");
    expect(result).toMatch(/ARCHITECTURE CORRECTION RETRY/i);
  });
});

// ---------------------------------------------------------------------------
// normaliseGrade — strict schema validation
// ---------------------------------------------------------------------------

/** A valid raw grader response with all required fields within bounds. */
function makeRawGrade(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    hard_fail: false,
    hard_fail_reasons: [],
    scores: {
      architecture_camera: 28,
      function_must_keep: 14,
      style_legibility: 18,
      style_separation: 9,
      scale_layout: 9,
      buildability: 4,
      photorealism: 4,
      brand_quality: 4,
      catalog_product_fidelity: 20,
    },
    catalog_product_fidelity_details: [],
    total: 110,
    detected_style: "warm-minimal",
    regeneration_instruction: "",
    ...overrides,
  };
}

describe("normaliseGrade — valid responses", () => {
  it("returns a StructuralGradeResult for a fully valid raw object", () => {
    const result = normaliseGrade(makeRawGrade());
    expect(result).not.toBeNull();
    expect(result!.scores.architecture_camera).toBe(28);
    expect(result!.total).toBe(110);
    expect(result!.detected_style).toBe("warm-minimal");
  });

  it("recomputes total from scores when model total is out of [0,100]", () => {
    const result = normaliseGrade(makeRawGrade({ total: 999 }));
    expect(result).not.toBeNull();
    // sum includes the 20-point catalog-product-fidelity category.
    expect(result!.total).toBe(110);
  });

  it("recomputes total from scores when model total is negative", () => {
    const result = normaliseGrade(makeRawGrade({ total: -1 }));
    expect(result).not.toBeNull();
    expect(result!.total).toBe(110);
  });

  it("accepts total=0 from the model when all scores are zero", () => {
    const zeroScores = {
      architecture_camera: 0, function_must_keep: 0, style_legibility: 0,
      style_separation: 0, scale_layout: 0, buildability: 0, photorealism: 0, brand_quality: 0,
      catalog_product_fidelity: 0,
    };
    const result = normaliseGrade({ ...makeRawGrade(), scores: zeroScores, total: 0 });
    expect(result).not.toBeNull();
    expect(result!.total).toBe(0);
  });

  it("defaults hard_fail to false when not present", () => {
    const raw = makeRawGrade();
    delete raw.hard_fail;
    const result = normaliseGrade(raw);
    expect(result).not.toBeNull();
    expect(result!.hard_fail).toBe(false);
  });

  it("defaults hard_fail_reasons to [] when not an array", () => {
    const result = normaliseGrade(makeRawGrade({ hard_fail_reasons: "not an array" }));
    expect(result).not.toBeNull();
    expect(result!.hard_fail_reasons).toEqual([]);
  });
});

describe("normaliseGrade — rejects invalid schemas", () => {
  it("returns null for null input", () => {
    expect(normaliseGrade(null)).toBeNull();
  });

  it("returns null for non-object input", () => {
    expect(normaliseGrade("string")).toBeNull();
    expect(normaliseGrade(42)).toBeNull();
    expect(normaliseGrade([])).toBeNull();
  });

  it("returns null when scores field is missing entirely", () => {
    const raw = makeRawGrade();
    delete raw.scores;
    expect(normaliseGrade(raw)).toBeNull();
  });

  it("returns null when scores is not an object", () => {
    expect(normaliseGrade(makeRawGrade({ scores: "bad" }))).toBeNull();
    expect(normaliseGrade(makeRawGrade({ scores: 42 }))).toBeNull();
    expect(normaliseGrade(makeRawGrade({ scores: null }))).toBeNull();
  });

  it("returns null when a score field is missing", () => {
    const raw = makeRawGrade();
    delete (raw.scores as Record<string, unknown>).architecture_camera;
    expect(normaliseGrade(raw)).toBeNull();
  });

  it("returns null when a score is non-finite (NaN)", () => {
    const raw = makeRawGrade();
    (raw.scores as Record<string, unknown>).architecture_camera = NaN;
    expect(normaliseGrade(raw)).toBeNull();
  });

  it("returns null when a score is non-finite (Infinity)", () => {
    const raw = makeRawGrade();
    (raw.scores as Record<string, unknown>).function_must_keep = Infinity;
    expect(normaliseGrade(raw)).toBeNull();
  });

  it("returns null when architecture_camera exceeds its max of 30", () => {
    const raw = makeRawGrade();
    (raw.scores as Record<string, unknown>).architecture_camera = 31;
    expect(normaliseGrade(raw)).toBeNull();
  });

  it("returns null when style_legibility exceeds its max of 20", () => {
    const raw = makeRawGrade();
    (raw.scores as Record<string, unknown>).style_legibility = 21;
    expect(normaliseGrade(raw)).toBeNull();
  });

  it("returns null when any score is negative", () => {
    const raw = makeRawGrade();
    (raw.scores as Record<string, unknown>).buildability = -1;
    expect(normaliseGrade(raw)).toBeNull();
  });

  it("returns null when a score is a non-number type (string)", () => {
    const raw = makeRawGrade();
    (raw.scores as Record<string, unknown>).photorealism = "5";
    expect(normaliseGrade(raw)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// runWithGradeCheck — orchestration
// ---------------------------------------------------------------------------

/** A silent no-op logger for use in orchestration tests. */
const silentLog: PipelineLogger = { info: () => {} };
const TEST_IMAGE_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

/** Build a passing StructuralGradeResult. */
function passingGrade(): StructuralGradeResult {
  return {
    hard_fail: false,
    hard_fail_reasons: [],
    scores: {
      architecture_camera: 28, function_must_keep: 14, style_legibility: 18,
      style_separation: 9, scale_layout: 9, buildability: 4, photorealism: 4, brand_quality: 4,
      catalog_product_fidelity: 20,
    },
    catalog_product_fidelity_details: [],
    total: 110,
    detected_style: "warm-minimal",
    regeneration_instruction: "",
  };
}

/** Build a failing StructuralGradeResult (architecture drift). */
function failingGrade(arch = 20, regen = "Preserve the window on the left wall."): StructuralGradeResult {
  return {
    hard_fail: true,
    hard_fail_reasons: ["Window moved"],
    scores: {
      architecture_camera: arch, function_must_keep: 12, style_legibility: 16,
      style_separation: 8, scale_layout: 8, buildability: 3, photorealism: 3, brand_quality: 3,
      catalog_product_fidelity: 12,
    },
    catalog_product_fidelity_details: [],
    total: arch + 12 + 16 + 8 + 8 + 3 + 3 + 3 + 12,
    detected_style: "coastal",
    regeneration_instruction: regen,
  };
}

// ---------------------------------------------------------------------------
// runWithGradeCheck — real function, mocked fetch
// ---------------------------------------------------------------------------

describe("runWithGradeCheck — real function, mocked fetch", () => {
  const prompt = "Edit this room. Replace furniture with coastal style.";

  beforeEach(() => {
    // gradeStructuralFidelity returns null early when REPLICATE_API_TOKEN is absent
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** Build a 200 OK grader Response whose output wraps a StructuralGradeResult. */
  function graderOkResponse(grade: StructuralGradeResult): Response {
    return new Response(
      JSON.stringify({
        id: "pred-test",
        status: "succeeded",
        output: [JSON.stringify(grade)],
        urls: { get: "https://api.replicate.com/v1/predictions/pred-test" },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  /** Build a grader Response that simulates an HTTP error (model unavailable). */
  function graderErrorResponse(status = 503): Response {
    return new Response(JSON.stringify({ error: "unavailable" }), { status });
  }

  /**
   * Stub globalThis.fetch so successive calls consume the next response
   * in the queue (fail-fast if the queue runs dry).
   */
  function stubFetchQueue(responses: Response[]) {
    let idx = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (!String(url).includes("api.replicate.com")) {
          return Promise.resolve(new Response(
            Buffer.from(TEST_IMAGE_DATA_URL.split(",")[1], "base64"),
            { status: 200, headers: { "Content-Type": "image/png" } },
          ));
        }
        const resp = responses[idx++];
        if (!resp) throw new Error(`Unexpected extra fetch call (#${idx})`);
        return Promise.resolve(resp.clone());
      }),
    );
  }

  it("returns firstUrl with graded=true when grade passes", async () => {
    stubFetchQueue([graderOkResponse(passingGrade())]);
    const regenFn = vi.fn();
    const result = await runWithGradeCheck(
      TEST_IMAGE_DATA_URL, TEST_IMAGE_DATA_URL, prompt, silentLog, regenFn,
    );
    expect(result.url).toBe(TEST_IMAGE_DATA_URL);
    expect(result.graded).toBe(true);
    expect(regenFn).not.toHaveBeenCalled();
  });

  it("calls regenFn once and returns retryUrl with graded=true when first grade fails and retry passes", async () => {
    stubFetchQueue([graderOkResponse(failingGrade()), graderOkResponse(passingGrade())]);
    const regenFn = vi.fn().mockResolvedValue("retry-url");
    const result = await runWithGradeCheck(
      "first-url", "source-url", prompt, silentLog, regenFn,
    );
    expect(regenFn).toHaveBeenCalledTimes(1);
    expect(result.url).toBe("retry-url");
    expect(result.graded).toBe(true);
  });

  it("regenFn receives a narrowed prompt that embeds the regeneration_instruction", async () => {
    const instruction = "Keep the bay window on the north wall.";
    stubFetchQueue([graderOkResponse(failingGrade(20, instruction)), graderOkResponse(passingGrade())]);
    const regenFn = vi.fn().mockResolvedValue("retry-url");
    await runWithGradeCheck("first-url", "source-url", prompt, silentLog, regenFn);
    expect(regenFn.mock.calls[0][0]).toContain(instruction);
    expect(regenFn.mock.calls[0][0]).toMatch(/ARCHITECTURE CORRECTION RETRY/i);
  });

  it("retries a below-threshold result with a quality-only prompt and does not mark the first image graded", async () => {
    const lowTotal = passingGrade();
    lowTotal.scores.style_separation = 0;
    lowTotal.scores.scale_layout = 0;
    lowTotal.total = 92;
    lowTotal.regeneration_instruction = "Improve material realism and lighting.";
    stubFetchQueue([graderOkResponse(lowTotal), graderOkResponse(passingGrade())]);
    const regenFn = vi.fn().mockResolvedValue("retry-url");

    const result = await runWithGradeCheck(
      "first-url", "source-url", prompt, silentLog, regenFn,
    );

    expect(result).toEqual({ url: "retry-url", graded: true });
    expect(regenFn).toHaveBeenCalledTimes(1);
    expect(regenFn.mock.calls[0][0]).toMatch(/QUALITY CORRECTION RETRY/i);
    expect(regenFn.mock.calls[0][0]).not.toMatch(/ARCHITECTURE CORRECTION RETRY/i);
  });

  it("retries a style-legibility score of 15 with a style-strengthening quality prompt", async () => {
    const weakStyle = passingGrade();
    weakStyle.scores.style_legibility = 15;
    weakStyle.regeneration_instruction = "Make the selected design direction more recognizable.";
    stubFetchQueue([graderOkResponse(weakStyle), graderOkResponse(passingGrade())]);
    const regenFn = vi.fn().mockResolvedValue("retry-url");

    const result = await runWithGradeCheck(
      "first-url", "source-url", prompt, silentLog, regenFn,
    );

    expect(result).toEqual({ url: "retry-url", graded: true });
    expect(regenFn.mock.calls[0][0]).toMatch(/QUALITY CORRECTION RETRY/i);
    expect(regenFn.mock.calls[0][0]).toMatch(/Strengthen only the selected style/i);
  });

  it("throws ProviderError when retry also fails (repeated structural failure)", async () => {
    stubFetchQueue([graderOkResponse(failingGrade(20)), graderOkResponse(failingGrade(18))]);
    const regenFn = vi.fn().mockResolvedValue("retry-url");
    await expect(
      runWithGradeCheck("first-url", "source-url", prompt, silentLog, regenFn),
    ).rejects.toThrow(ProviderError);
  });

  it("ProviderError.userMessage is user-friendly on repeated failure", async () => {
    stubFetchQueue([graderOkResponse(failingGrade(20)), graderOkResponse(failingGrade(18))]);
    const regenFn = vi.fn().mockResolvedValue("retry-url");
    try {
      await runWithGradeCheck("first-url", "source-url", prompt, silentLog, regenFn);
      expect.fail("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(ProviderError);
      expect((err as ProviderError).userMessage).toMatch(/structure|try again/i);
    }
  });

  it("returns firstUrl with graded=false when grader returns a non-OK HTTP response (model unavailable)", async () => {
    stubFetchQueue([graderErrorResponse(503)]);
    const regenFn = vi.fn();
    const result = await runWithGradeCheck(
      TEST_IMAGE_DATA_URL, TEST_IMAGE_DATA_URL, prompt, silentLog, regenFn,
    );
    expect(result.url).toBe(TEST_IMAGE_DATA_URL);
    expect(result.graded).toBe(false);
    expect(regenFn).not.toHaveBeenCalled();
  });

  it("returns firstUrl with graded=false when all grader attempts return non-JSON (e.g. conversational reply)", async () => {
    // Same bad response returned for all GRADER_MAX_ATTEMPTS retries.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "pred",
          status: "succeeded",
          output: ["My name is Meta AI. Think of me like an assistant…"],
          urls: {},
        }),
        { status: 200 },
      ),
    ));
    const regenFn = vi.fn();
    const result = await runWithGradeCheck(
      "first-url", "source-url", prompt, silentLog, regenFn,
    );
    expect(result.url).toBe("first-url");
    expect(result.graded).toBe(false);
    expect(regenFn).not.toHaveBeenCalled();
  });

  it("returns retryUrl with graded=false when retry grader is unavailable — the final render has no QC score", async () => {
    // First grade: usable failing grade → regeneration triggered.
    // Retry grade: HTTP error → grader unavailable for the final URL.
    // The retry result is served (narrowed prompt is applied), but the final
    // URL is ungraded because we never got a usable score for it.
    stubFetchQueue([graderOkResponse(failingGrade(20)), graderErrorResponse(503)]);
    const regenFn = vi.fn().mockResolvedValue("retry-url");
    const result = await runWithGradeCheck(
      "first-url", "source-url", prompt, silentLog, regenFn,
    );
    expect(result.url).toBe("retry-url");
    // The *stored* URL (retryUrl) never received a usable grade.
    expect(result.graded).toBe(false);
  });

  it("returns retryUrl with graded=true when retry grader produces a usable passing score", async () => {
    stubFetchQueue([graderOkResponse(failingGrade(20)), graderOkResponse(passingGrade())]);
    const regenFn = vi.fn().mockResolvedValue("retry-url");
    const result = await runWithGradeCheck(
      "first-url", "source-url", prompt, silentLog, regenFn,
    );
    expect(result.url).toBe("retry-url");
    expect(result.graded).toBe(true);
  });

  it("attempt-2 log entry includes detected_style", async () => {
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    stubFetchQueue([graderOkResponse(failingGrade()), graderOkResponse(passingGrade())]);
    await runWithGradeCheck(
      "first-url", "source-url", prompt, capLog,
      vi.fn().mockResolvedValue("retry-url"),
    );
    const attempt2 = logEntries.find((e) => (e.obj as Record<string, unknown>).attempt === 2);
    expect(attempt2).toBeDefined();
    expect((attempt2!.obj as Record<string, unknown>).detected_style).toBeDefined();
  });

  it("attempt-2 log structural_drift=false when retry passes", async () => {
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    stubFetchQueue([graderOkResponse(failingGrade()), graderOkResponse(passingGrade())]);
    await runWithGradeCheck(
      "first-url", "source-url", prompt, capLog,
      vi.fn().mockResolvedValue("retry-url"),
    );
    const attempt2 = logEntries.find((e) => (e.obj as Record<string, unknown>).attempt === 2);
    expect((attempt2!.obj as Record<string, unknown>).structural_drift).toBe(false);
  });

  it("attempt-2 log structural_drift=true when retry fails (logged before ProviderError is thrown)", async () => {
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    stubFetchQueue([graderOkResponse(failingGrade(20)), graderOkResponse(failingGrade(18))]);
    try {
      await runWithGradeCheck(
        "first-url", "source-url", prompt, capLog,
        vi.fn().mockResolvedValue("retry-url"),
      );
    } catch { /* expected ProviderError */ }
    const attempt2 = logEntries.find((e) => (e.obj as Record<string, unknown>).attempt === 2);
    expect(attempt2).toBeDefined();
    expect((attempt2!.obj as Record<string, unknown>).structural_drift).toBe(true);
  });

  it("grader request body sends both images as image_url content items (original first)", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(init.body as string) });
        return Promise.resolve(graderOkResponse(passingGrade()));
      }),
    );
    await runWithGradeCheck(TEST_IMAGE_DATA_URL, TEST_IMAGE_DATA_URL, prompt, silentLog, vi.fn());

    const graderCall = calls.find((c) => c.url.includes("llama-4-scout"));
    expect(graderCall).toBeDefined();

    const body = graderCall!.body as {
      input: { messages: Array<{ role: string; content: unknown }> };
    };
    const userMsg = body.input.messages.find((m) => m.role === "user");
    expect(userMsg).toBeDefined();

    const content = userMsg!.content as Array<{ type: string; image_url?: { url: string } }>;
    const imageItems = content.filter((c) => c.type === "image_url");
    expect(imageItems).toHaveLength(2);
    // Image 1 = original (source URL) must be first in the content array
    expect(imageItems[0].image_url?.url).toMatch(/^data:image\/jpeg;base64,/);
    // Image 2 = generated output
    expect(imageItems[1].image_url?.url).toMatch(/^data:image\/jpeg;base64,/);
  });
});

describe("callInteriorDesign — GPT Image 2 pipeline", () => {
  const log: PipelineLogger = { info: () => {} };

  beforeEach(async () => {
    mockEditWithGptImage.mockReset();
    mockOutputSizeForSource.mockReset();
    mockOutputSizeForSource.mockResolvedValue("2048x2048");
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    const onePixelPng = await sharp({
      create: { width: 2048, height: 2048, channels: 3, background: { r: 240, g: 235, b: 225 } },
    }).png().toBuffer();
    mockEditWithGptImage.mockResolvedValue({
      buffer: onePixelPng,
      contentType: "image/png",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("uses one GPT Image 2 edit for an ordinary room redesign", async () => {
    const result = await callInteriorDesign(
      "https://storage.example.com/source.jpg",
      "Refresh this living room.",
      log,
    );

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(1);
    expect(mockEditWithGptImage).toHaveBeenCalledWith(
      "https://storage.example.com/source.jpg",
      [],
      expect.stringContaining("Refresh this living room."),
      "2048x2048",
    );
    expect(result.buffer.length).toBeGreaterThan(0);
    expect(result.graded).toBe(false);
    expect(result.structuralGrade).toBeNull();
  });

  it("renders the original room and multiple catalog references together through GPT Image 2", async () => {
    const products: CatalogPromptItem[] = [
      { ...makeCatalogItem("Oak Chair"), imageUrls: ["https://storage.example.com/chair.jpg"] },
      { ...makeCatalogItem("Walnut Table"), imageUrls: ["https://storage.example.com/table.jpg"] },
    ];

    await callInteriorDesign(
      "https://storage.example.com/source.jpg",
      "Refresh this living room.",
      log,
      { products, roomType: "living-room", roomAnalysis: null, roomProgram: null },
    );

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(1);
    expect(mockOutputSizeForSource).toHaveBeenCalledTimes(1);
    expect(mockEditWithGptImage.mock.calls[0][0]).toBe("https://storage.example.com/source.jpg");
    expect(mockEditWithGptImage.mock.calls[0][1]).toEqual([
      "https://storage.example.com/chair.jpg",
      "https://storage.example.com/table.jpg",
    ]);
    const prompt = String(mockEditWithGptImage.mock.calls[0][2]);
    const roomInstruction = prompt.indexOf("Image 1");
    const chairInstruction = prompt.indexOf("IMAGE 2 — primary product-fidelity reference for Oak Chair");
    const tableInstruction = prompt.indexOf("IMAGE 3 — primary product-fidelity reference for Walnut Table");
    expect(roomInstruction).toBeGreaterThanOrEqual(0);
    expect(chairInstruction).toBeGreaterThanOrEqual(0);
    expect(tableInstruction).toBeGreaterThan(chairInstruction);
    expect(prompt).not.toMatch(/IMAGE 4 — primary product-fidelity reference/);
    expect(prompt).toContain("IMAGE 2 — primary product-fidelity reference for Oak Chair");
    expect(prompt).toContain("IMAGE 3 — primary product-fidelity reference for Walnut Table");
    expect(mockEditWithGptImage.mock.calls[0][2]).toContain("DESIGN INTENT —");
    expect(mockEditWithGptImage.mock.calls[0][3]).toBe("2048x2048");
  });

  it("selects at most seven hero product references for one room render", async () => {
    const products: CatalogPromptItem[] = Array.from({ length: 9 }, (_, index) => ({
      ...makeCatalogItem(`Hero Product ${index + 1}`),
      id: `hero-${index + 1}`,
      imageUrls: [`https://storage.example.com/hero-${index + 1}.jpg`],
    }));

    await callInteriorDesign(
      "https://storage.example.com/source.jpg",
      "Refresh this living room.",
      log,
      { products, roomType: "living-room" },
    );

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(1);
    expect(mockEditWithGptImage.mock.calls[0][1]).toEqual(
      products.slice(0, 7).map((item) => item.imageUrls![0]),
    );
    const prompt = String(mockEditWithGptImage.mock.calls[0][2]);
    expect(prompt).toContain("IMAGE 8 — primary product-fidelity reference for Hero Product 7");
    expect(prompt).not.toMatch(/IMAGE 9|IMAGE 10/);
    expect(prompt).toMatch(/Products without an attached image.*Hero Product 8 \(sofa\)/);
  });

  it("renders only validated placements and gives no-photo products the authoritative contract", async () => {
    const placed = {
      ...makeCatalogItem("Placed Oak Chair"),
      id: "placed-chair",
      requiredCategory: "seating",
    };
    const omitted = {
      ...makeCatalogItem("Omitted Walnut Table"),
      id: "omitted-table",
      category: "table",
      imageUrls: ["https://storage.example.com/omitted.jpg"],
    };
    const layoutPlan = authoritativeLayout(placed.id, placed.name);

    await callInteriorDesign(
      "https://storage.example.com/source.jpg",
      buildRestylePrompt(
        "earthy-modern",
        "living-room",
        undefined,
        [placed, omitted],
        "warm-collected",
        null,
        null,
        layoutPlan,
      ),
      log,
      {
        products: [placed, omitted],
        styleId: "earthy-modern",
        roomType: "living-room",
        layoutPlan,
      },
    );

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(1);
    expect(mockEditWithGptImage.mock.calls[0][1])
      .not.toContain("https://storage.example.com/omitted.jpg");
    const insertionPrompt = String(mockEditWithGptImage.mock.calls[0][2]);
    expect(insertionPrompt).toContain("Place Placed Oak Chair");
    expect(insertionPrompt).toMatch(/Do not substitute, omit, duplicate, or redesign it/i);
    expect(insertionPrompt).not.toMatch(/normalized|zoneId|required role|x=0\./i);
    expect(insertionPrompt).not.toContain("Omitted Walnut Table");
  });

  it("uses one compact brief and one guardrail block in every planned pass while restyling editable finishes first", async () => {
    const { analysis, program } = makeStage4Context();
    analysis.observedRoomType = "home office";
    analysis.functionCriticalItems = ["desk", "monitor"];
    const product = {
      ...makeCatalogItem("Oak Chair"),
      imageUrls: ["https://storage.example.com/chair.jpg"],
    };
    const prompt = buildRestylePrompt(
      program.styleId,
      "living-room",
      undefined,
      [product],
      program.moodId,
      analysis,
      program,
    );

    await callInteriorDesign(
      "https://storage.example.com/source.jpg",
      prompt,
      log,
      {
        products: [product],
        styleId: program.styleId,
        roomType: "living-room",
        roomProgram: program,
        roomAnalysis: analysis,
      },
    );

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(1);
    const clearPrompt = String(mockEditWithGptImage.mock.calls[0][2]);
    expect(clearPrompt).toMatch(/soft clay limewash/i);
    expect(clearPrompt).toMatch(/architectural profiles/i);
    expect(clearPrompt).toMatch(/tailored linen accents/i);
    expect(clearPrompt).toMatch(/retaining the flooring/i);
    expect(clearPrompt).toMatch(/Functional preservation: retain the use of desk, monitor/i);
    for (const call of mockEditWithGptImage.mock.calls) {
      const passPrompt = String(call[2]);
      expect(passPrompt.match(/^DESIGN INTENT —/gm)).toHaveLength(1);
      expect(passPrompt.match(/^ORIGINAL ROOM AUTHORITY —/gm)).toHaveLength(1);
      expect(passPrompt.match(/^LIGHTING \/ PHOTOGRAPHY —/gm)).toHaveLength(1);
      expect(passPrompt.match(/^SHORT NEGATIVE CONSTRAINTS —/gm)).toHaveLength(1);
      expect(passPrompt).not.toMatch(/normalizedX|observed windows|image-estimated|verified fit/i);
      expect(passPrompt).toContain("desk, monitor");
      expect(passPrompt).not.toContain("KEEP_EVERYTHING_ELSE");
      expect(passPrompt).not.toContain("OUTPUT QUALITY");
    }
  });

  it("includes a missing required category as a non-shoppable filler in the combined render", async () => {
    const products: CatalogPromptItem[] = [
      {
        ...makeCatalogItem("Kids Reading Chair"),
        id: "chair-1",
        category: "children chair",
        requiredCategory: "child-seating",
        shoppable: true,
        imageUrls: ["https://storage.example.com/chair.jpg"],
      },
      {
        name: "AI placeholder — baskets or bins",
        category: "baskets or bins",
        requiredCategory: "baskets-bins",
        isPlaceholder: true,
        shoppable: false,
        imageUrls: [],
      },
    ];

    await callInteriorDesign(
      "https://storage.example.com/source.jpg",
      "Complete this playroom.",
      log,
      { products, roomType: "play-room" },
    );

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(1);
    expect(mockEditWithGptImage.mock.calls[0][1]).toEqual([
      "https://storage.example.com/chair.jpg",
    ]);
    expect(mockEditWithGptImage.mock.calls[0][2]).toMatch(/Use only restrained supporting baskets or bins/i);
    expect(mockEditWithGptImage.mock.calls[0][2]).not.toMatch(/requiredRole|NOT SHOPPABLE/i);
    expect(mockEditWithGptImage.mock.calls[0][2]).toMatch(/fixed architecture, openings, and permanent flooring/i);
  });

  it("returns the passing first-pass structural grade", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "grader-token");
    const passing = makeGrade();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "grader-test",
      status: "succeeded",
      output: [JSON.stringify(passing)],
      urls: { get: "https://api.replicate.com/v1/predictions/grader-test" },
    }), { status: 200 })));

    const result = await callInteriorDesign(
      TEST_IMAGE_DATA_URL,
      "Refresh this living room.",
      log,
    );

    expect(result).toMatchObject({ graded: true, structuralGrade: passing });
    expect(mockEditWithGptImage).toHaveBeenCalledTimes(1);
  });

  it("uses GPT Image 2 again for the narrowed structural retry", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "grader-token");
    const failing = makeGrade({ hard_fail: true, regeneration_instruction: "Keep the window on the left wall." });
    failing.scores.architecture_camera = 20;
    failing.total = 82;
    const passing = makeGrade();
    const graderResponse = (grade: StructuralGradeResult) => new Response(JSON.stringify({
      id: "grader-test",
      status: "succeeded",
      output: [JSON.stringify(grade)],
      urls: { get: "https://api.replicate.com/v1/predictions/grader-test" },
    }), { status: 200 });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(graderResponse(failing))
      .mockResolvedValueOnce(graderResponse(passing));
    vi.stubGlobal("fetch", fetchMock);

    const result = await callInteriorDesign(
      TEST_IMAGE_DATA_URL,
      "Refresh this living room.",
      log,
    );

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(2);
    expect(mockEditWithGptImage.mock.calls[1][0]).toEqual(TEST_IMAGE_DATA_URL);
    expect(mockEditWithGptImage.mock.calls[1][1]).toEqual([]);
    expect(mockEditWithGptImage.mock.calls[1][2]).toMatch(/ARCHITECTURE CORRECTION RETRY/i);
    expect(result.graded).toBe(true);
    expect(result.structuralGrade).toEqual(passing);
    expect(fetchMock.mock.calls.every(([url]) => String(url).includes("meta/llama-4-scout-instruct"))).toBe(true);
  });

  it("preserves inserted products when a non-architectural quality retry runs", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "grader-token");
    const failing = makeGrade({ regeneration_instruction: "Make the selected style more legible." });
    failing.scores.style_legibility = 12;
    failing.total = 80;
    const graderResponse = (grade: StructuralGradeResult) => new Response(JSON.stringify({
      id: "grader-test",
      status: "succeeded",
      output: [JSON.stringify(grade)],
      urls: { get: "https://api.replicate.com/v1/predictions/grader-test" },
    }), { status: 200 });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(graderResponse(failing))
      .mockResolvedValueOnce(graderResponse(makeGrade())));

    const product = {
      ...makeCatalogItem("Oak Chair"),
      imageUrls: ["https://storage.example.com/chair.jpg"],
    };
    const canvasImage = await sharp({
      create: { width: 2048, height: 2048, channels: 3, background: { r: 240, g: 235, b: 225 } },
    }).png().toBuffer();
    const clearedImage = canvasImage;
    const chainedImage = canvasImage;
    const retryImage = canvasImage;
    mockEditWithGptImage
      .mockReset()
      .mockResolvedValueOnce({ buffer: clearedImage, contentType: "image/png" })
      .mockResolvedValueOnce({ buffer: chainedImage, contentType: "image/png" })
      .mockResolvedValueOnce({ buffer: retryImage, contentType: "image/png" });
    await callInteriorDesign(
      TEST_IMAGE_DATA_URL,
      buildRestylePrompt("warm-minimal", "living-room", undefined, [product]),
      log,
      { products: [product], styleId: "warm-minimal", roomType: "living-room" },
    );

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(2);
    expect(mockEditWithGptImage.mock.calls[1][0]).toEqual({
      buffer: clearedImage,
      contentType: "image/png",
    });
    expect(mockEditWithGptImage.mock.calls[1][1]).toEqual([
      "https://storage.example.com/chair.jpg",
    ]);
    expect(mockEditWithGptImage.mock.calls[1][2]).toMatch(/QUALITY CORRECTION RETRY/i);
    expect(mockEditWithGptImage.mock.calls[1][2]).toContain(
      "IMAGE 2 — primary product-fidelity reference for Oak Chair",
    );
    expect(String(mockEditWithGptImage.mock.calls[1][2])
      .match(/^ORIGINAL ROOM AUTHORITY —/gm)).toHaveLength(1);
    expect(mockEditWithGptImage.mock.calls[1][2]).not.toMatch(
      /normalized|zoneId|requiredRole|evidenceObjectIds/i,
    );
  });

  it("accepts a near-threshold total when every required quality dimension passes", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "grader-token");
    const near = makeGrade();
    near.scores = {
      architecture_camera: 28,
      function_must_keep: 13,
      style_legibility: 17,
      style_separation: 7,
      scale_layout: 8,
      buildability: 4,
      photorealism: 4,
      brand_quality: 4,
      catalog_product_fidelity: 16,
    };
    near.total = Object.values(near.scores).reduce((sum, score) => sum + score, 0);
    expect(near.total).toBe(101);
    expect(isGradeNearThreshold(near)).toBe(true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "grader-test",
      status: "succeeded",
      output: [JSON.stringify(near)],
      urls: { get: "https://api.replicate.com/v1/predictions/grader-test" },
    }), { status: 200 })));

    const result = await callInteriorDesign(TEST_IMAGE_DATA_URL, "Refresh this living room.", log);

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ graded: true, structuralGrade: near });
  });

  it("reports the actual dimensions that remain below threshold", () => {
    const failing = makeGrade();
    failing.scores.style_legibility = 12;
    failing.scores.photorealism = 2;
    failing.total = 95;
    expect(describeGradeFailures(failing)).toEqual([
      "style clarity (12/20)",
      "photorealism (2/5)",
      "overall design quality (95/120)",
    ]);
  });

  it("does exactly one source-authority image call for V2 zero-selection rendering", async () => {
    await callInteriorDesign(TEST_IMAGE_DATA_URL, "ORIGINAL ROOM\nPreserve the room.", log, {
      products: [],
      candidateCount: 1,
      allowRenderRetry: false,
    });
    expect(mockEditWithGptImage).toHaveBeenCalledTimes(1);
    expect(mockEditWithGptImage).toHaveBeenCalledWith(
      TEST_IMAGE_DATA_URL,
      [],
      expect.any(String),
      expect.anything(),
    );
  });

  it("returns a dimension-specific error after a genuine repeated style failure", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "grader-token");
    const failing = makeGrade({ regeneration_instruction: "Strengthen the requested style." });
    failing.scores.style_legibility = 12;
    failing.total = Object.values(failing.scores).reduce((sum, score) => sum + score, 0);
    const graderResponse = () => new Response(JSON.stringify({
      id: "grader-test",
      status: "succeeded",
      output: [JSON.stringify(failing)],
      urls: { get: "https://api.replicate.com/v1/predictions/grader-test" },
    }), { status: 200 });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(graderResponse())
      .mockResolvedValueOnce(graderResponse()));

    await expect(callInteriorDesign(
      TEST_IMAGE_DATA_URL,
      "Refresh this living room.",
      log,
    )).rejects.toMatchObject({
      userMessage: expect.stringMatching(/style clarity \(12\/20\).*after two attempts/i),
    });
  });

  it("repairs one wrong product from the accepted candidate using only its reference", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "grader-token");
    const product = {
      ...makeCatalogItem("Oak Chair"),
      id: "chair-1",
      requiredCategory: "seating",
      imageUrls: ["https://storage.example.com/chair.jpg"],
    };
    const failing = makeGrade();
    failing.scores.catalog_product_fidelity = 14;
    failing.total = 104;
    failing.catalog_product_fidelity_details = [{
      product_id: "chair-1",
      detected: true,
      identity_confidence: 0.62,
      shape_match: 0.58,
      material_match: 0.86,
      color_match: 0.88,
      placement_match: 0.9,
      score: 68,
      evidence: "The chair has the wrong silhouette and arm construction.",
    }];
    const passing = makeGrade();
    passing.catalog_product_fidelity_details = [{
      product_id: "chair-1",
      detected: true,
      identity_confidence: 0.92,
      shape_match: 0.94,
      material_match: 0.9,
      color_match: 0.91,
      placement_match: 0.9,
      score: 92,
      evidence: "The exact chair identity is now visible.",
    }];
    const graderResponse = (grade: StructuralGradeResult) => new Response(JSON.stringify({
      id: "grader-test",
      status: "succeeded",
      output: [JSON.stringify(grade)],
      urls: { get: "https://api.replicate.com/v1/predictions/grader-test" },
    }), { status: 200 });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(graderResponse(failing))
      .mockResolvedValueOnce(graderResponse(passing)));

    const canvasImage = await sharp({
      create: { width: 2048, height: 2048, channels: 3, background: "#d8c8b0" },
    }).png().toBuffer();
    mockEditWithGptImage
      .mockReset()
      .mockResolvedValueOnce({ buffer: canvasImage, contentType: "image/png" })
      .mockResolvedValueOnce({ buffer: canvasImage, contentType: "image/png" });

    const result = await callInteriorDesign(
      TEST_IMAGE_DATA_URL,
      buildRestylePrompt("warm-minimal", "living-room", undefined, [product]),
      log,
      { products: [product], styleId: "warm-minimal", roomType: "living-room" },
    );

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(2);
    expect(mockEditWithGptImage.mock.calls[1][0]).toEqual({
      buffer: canvasImage,
      contentType: "image/png",
    });
    expect(mockEditWithGptImage.mock.calls[1][1]).toEqual([
      "https://storage.example.com/chair.jpg",
    ]);
    const repairPrompt = String(mockEditWithGptImage.mock.calls[1][2]);
    expect(repairPrompt).toContain("IMAGE 2 is the sole product-fidelity reference for Oak Chair");
    expect(repairPrompt).not.toContain("chair-1");
    expect(repairPrompt).not.toContain("The chair has the wrong silhouette");
    const retryHeadings = [
      "ORIGINAL ROOM AUTHORITY —",
      "DESIGN INTENT —",
      "PRESERVED FUNCTION / EXACT ITEMS —",
      "CATALOG PRODUCT REFERENCES —",
      "COMPOSITION —",
      "EARTHY MODERN MATERIAL + STYLE DIRECTION —",
      "LIGHTING / PHOTOGRAPHY —",
      "SHORT NEGATIVE CONSTRAINTS —",
    ];
    for (const heading of retryHeadings) {
      expect(repairPrompt.match(new RegExp(`^${heading.replace(/[+/]/g, "\\$&")}`, "gm")))
        .toHaveLength(1);
    }
    expect(repairPrompt).not.toMatch(
      /normalized|zoneId|requiredRole|evidenceObjectIds|verified fit|image-estimated|validation/i,
    );
    expect(result.graded).toBe(true);
  });

  it("does not treat multiple wrong products as a narrow sequential repair", () => {
    const grade = makeGrade();
    grade.catalog_product_fidelity_details = [
      {
        product_id: "chair-1",
        detected: true,
        identity_confidence: 0.6,
        shape_match: 0.6,
        material_match: 0.8,
        color_match: 0.8,
        placement_match: 0.9,
        score: 65,
        evidence: "Wrong chair.",
      },
      {
        product_id: "table-1",
        detected: false,
        identity_confidence: 0.2,
        shape_match: 0.2,
        material_match: 0.2,
        color_match: 0.2,
        placement_match: 0.5,
        score: 20,
        evidence: "Table missing.",
      },
    ];
    expect(selectNarrowProductRepairTarget(grade, [
      {
        productId: "chair-1",
        productName: "Oak Chair",
        requiredRole: "seating",
        url: "https://storage.example.com/chair.jpg",
        prominent: true,
      },
      {
        productId: "table-1",
        productName: "Oak Table",
        requiredRole: "surface",
        url: "https://storage.example.com/table.jpg",
        prominent: true,
      },
    ])).toBeNull();
  });

  it("reuses the original room and complete reference set after an architecture failure", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "grader-token");
    const failing = makeGrade({ hard_fail: true, regeneration_instruction: "Restore the original window." });
    failing.scores.architecture_camera = 20;
    failing.total = 78;
    const graderResponse = (grade: StructuralGradeResult) => new Response(JSON.stringify({
      id: "grader-test",
      status: "succeeded",
      output: [JSON.stringify(grade)],
      urls: { get: "https://api.replicate.com/v1/predictions/grader-test" },
    }), { status: 200 });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(graderResponse(failing))
      .mockResolvedValueOnce(graderResponse(makeGrade())));

    const product = {
      ...makeCatalogItem("Oak Chair"),
      imageUrls: ["https://storage.example.com/chair.jpg"],
    };
    await callInteriorDesign(
      TEST_IMAGE_DATA_URL,
      buildRestylePrompt("warm-minimal", "living-room", undefined, [product]),
      log,
      { products: [product], styleId: "warm-minimal", roomType: "living-room" },
    );

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(2);
    expect(mockEditWithGptImage.mock.calls[1][0]).toEqual(TEST_IMAGE_DATA_URL);
    expect(mockEditWithGptImage.mock.calls[1][1]).toEqual([
      "https://storage.example.com/chair.jpg",
    ]);
    expect(mockEditWithGptImage.mock.calls[1][2]).toMatch(/ARCHITECTURE CORRECTION RETRY/i);
  });

  it("generates two independent production candidates from the original room and keeps the stronger grade", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "grader-token");
    const product = {
      ...makeCatalogItem("Oak Chair"),
      id: "chair-1",
      requiredCategory: "seating",
      imageUrls: ["https://storage.example.com/chair.jpg"],
    };
    const gradeFor = (score: number, totalAdjustment = 0): StructuralGradeResult => {
      const grade = makeGrade();
      grade.scores.style_separation += totalAdjustment;
      grade.total += totalAdjustment;
      grade.catalog_product_fidelity_details = [{
        product_id: "chair-1",
        detected: true,
        identity_confidence: 0.9,
        shape_match: 0.9,
        material_match: 0.88,
        color_match: 0.9,
        placement_match: 0.86,
        score,
        evidence: "The oak chair identity is visible.",
      }];
      return grade;
    };
    const graderResponse = (grade: StructuralGradeResult) => new Response(JSON.stringify({
      id: "grader-test",
      status: "succeeded",
      output: [JSON.stringify(grade)],
      urls: { get: "https://api.replicate.com/v1/predictions/grader-test" },
    }), { status: 200 });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(graderResponse(gradeFor(82, -1)))
      .mockResolvedValueOnce(graderResponse(gradeFor(94))));

    const candidateA = await sharp({
      create: { width: 2048, height: 2048, channels: 3, background: "#d8c8b0" },
    }).png().toBuffer();
    const candidateB = await sharp({
      create: { width: 2048, height: 2048, channels: 3, background: "#b8a890" },
    }).png().toBuffer();
    mockEditWithGptImage
      .mockReset()
      .mockResolvedValueOnce({ buffer: candidateA, contentType: "image/png" })
      .mockResolvedValueOnce({ buffer: candidateB, contentType: "image/png" });

    const result = await callInteriorDesign(
      TEST_IMAGE_DATA_URL,
      buildRestylePrompt("warm-minimal", "living-room", undefined, [product]),
      log,
      {
        products: [product],
        styleId: "warm-minimal",
        roomType: "living-room",
        candidateCount: 2,
      },
    );

    expect(mockEditWithGptImage).toHaveBeenCalledTimes(2);
    expect(mockEditWithGptImage.mock.calls[0][0]).toBe(TEST_IMAGE_DATA_URL);
    expect(mockEditWithGptImage.mock.calls[1][0]).toBe(TEST_IMAGE_DATA_URL);
    expect(mockEditWithGptImage.mock.calls[0][1]).toEqual(["https://storage.example.com/chair.jpg"]);
    expect(mockEditWithGptImage.mock.calls[1][1]).toEqual(["https://storage.example.com/chair.jpg"]);
    expect(result.buffer).toBe(candidateB);
    expect(result.structuralGrade?.catalog_product_fidelity_details[0].score).toBe(94);
  });
});

// ---------------------------------------------------------------------------
// gradeStructuralFidelity — JSON extraction and grader_outcome log labels
// ---------------------------------------------------------------------------

describe("gradeStructuralFidelity — JSON extraction from prose-wrapped model output", () => {
  beforeEach(() => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** Build a valid StructuralGradeResult to embed in test model responses. */
  function makeValidGrade(): StructuralGradeResult {
    return {
      hard_fail: false,
      hard_fail_reasons: [],
      scores: {
        architecture_camera: 28,
        function_must_keep: 14,
        style_legibility: 18,
        style_separation: 9,
        scale_layout: 9,
        buildability: 4,
        photorealism: 4,
        brand_quality: 4,
          catalog_product_fidelity: 20,
      },
        catalog_product_fidelity_details: [],
        total: 110,
      detected_style: "coastal",
      regeneration_instruction: "",
    };
  }

  /** Build a succeeded Replicate prediction response whose output is a single text item. */
  function graderResponseWithOutput(outputText: string): Response {
    return new Response(
      JSON.stringify({
        id: "pred-abc",
        status: "succeeded",
        output: [outputText],
        urls: { get: "https://api.replicate.com/v1/predictions/pred-abc" },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  it("extracts JSON when the model output is bare JSON", async () => {
    const grade = makeValidGrade();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(graderResponseWithOutput(JSON.stringify(grade))));
    const result = await gradeStructuralFidelity(TEST_IMAGE_DATA_URL, TEST_IMAGE_DATA_URL, silentLog);
    expect(result).not.toBeNull();
    expect(result!.total).toBe(110);
    expect(result!.detected_style).toBe("coastal");
  });

  it("extracts JSON when the model wraps it in prose (common LLM behaviour)", async () => {
    const grade = makeValidGrade();
    const proseWrapped =
      "Here is my evaluation of the two images:\n\n" +
      JSON.stringify(grade) +
      "\n\nI hope this helps!";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(graderResponseWithOutput(proseWrapped)));
    const result = await gradeStructuralFidelity(TEST_IMAGE_DATA_URL, TEST_IMAGE_DATA_URL, silentLog);
    expect(result).not.toBeNull();
    expect(result!.scores.architecture_camera).toBe(28);
  });

  it("extracts JSON when the model wraps it in a markdown code fence", async () => {
    const grade = makeValidGrade();
    const fenced = "```json\n" + JSON.stringify(grade) + "\n```";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(graderResponseWithOutput(fenced)));
    const result = await gradeStructuralFidelity(TEST_IMAGE_DATA_URL, TEST_IMAGE_DATA_URL, silentLog);
    expect(result).not.toBeNull();
    expect(result!.hard_fail).toBe(false);
  });

  it("returns null and logs skipped_all_unusable when all attempts return no JSON object", async () => {
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    // Same non-JSON response returned for all 3 attempts (GRADER_MAX_ATTEMPTS).
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(graderResponseWithOutput("No JSON here at all.")));
    const result = await gradeStructuralFidelity(TEST_IMAGE_DATA_URL, TEST_IMAGE_DATA_URL, capLog);
    expect(result).toBeNull();
    // Each attempt logs bad_reply_non_json; final state logs skipped_all_unusable.
    const perAttemptEntries = logEntries.filter(
      (e) => (e.obj as Record<string, unknown>).grader_outcome === "bad_reply_non_json",
    );
    expect(perAttemptEntries.length).toBeGreaterThanOrEqual(1);
    const finalEntry = logEntries.find(
      (e) => (e.obj as Record<string, unknown>).grader_outcome === "skipped_all_unusable",
    );
    expect(finalEntry).toBeDefined();
  });

  it("retries and returns a grade when the second attempt succeeds after a bad first reply", async () => {
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    const grade = makeValidGrade();
    let callCount = 0;
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => {
      callCount++;
      // Attempt 1: non-JSON conversational reply (like the Aug 2026 incident).
      // Attempt 2+: valid grade.
      return Promise.resolve(
        callCount === 1
          ? graderResponseWithOutput("My name is Meta AI. Think of me like an assistant…")
          : graderResponseWithOutput(JSON.stringify(grade)),
      );
    }));
    const result = await gradeStructuralFidelity(TEST_IMAGE_DATA_URL, TEST_IMAGE_DATA_URL, capLog);
    expect(result).not.toBeNull();
    expect(result!.total).toBe(110);
    // Should have logged the per-attempt retry note and then "ran"
    const retryEntry = logEntries.find(
      (e) => (e.obj as Record<string, unknown>).grader_outcome === "retrying",
    );
    expect(retryEntry).toBeDefined();
    const ranEntry = logEntries.find(
      (e) => (e.obj as Record<string, unknown>).grader_outcome === "ran",
    );
    expect(ranEntry).toBeDefined();
    expect((ranEntry!.obj as Record<string, unknown>).attempt).toBe(2);
    // Should NOT log skipped_all_unusable
    const skippedEntry = logEntries.find(
      (e) => (e.obj as Record<string, unknown>).grader_outcome === "skipped_all_unusable",
    );
    expect(skippedEntry).toBeUndefined();
  });

  it("returns null and logs skipped_all_unusable on repeated fetch exceptions", async () => {
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network failure")));
    const result = await gradeStructuralFidelity(TEST_IMAGE_DATA_URL, TEST_IMAGE_DATA_URL, capLog);
    expect(result).toBeNull();
    const errEntries = logEntries.filter(
      (e) => (e.obj as Record<string, unknown>).grader_outcome === "bad_reply_error",
    );
    expect(errEntries.length).toBeGreaterThanOrEqual(1);
    const finalEntry = logEntries.find(
      (e) => (e.obj as Record<string, unknown>).grader_outcome === "skipped_all_unusable",
    );
    expect(finalEntry).toBeDefined();
  });

  it("returns null immediately (no retry) and logs skipped_unavailable on non-OK HTTP", async () => {
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "model unavailable" }), { status: 503 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await gradeStructuralFidelity(TEST_IMAGE_DATA_URL, TEST_IMAGE_DATA_URL, capLog);
    expect(result).toBeNull();
    // HTTP errors bail immediately — only 1 call, no retries.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const skipEntry = logEntries.find(
      (e) => (e.obj as Record<string, unknown>).grader_outcome === "skipped_unavailable",
    );
    expect(skipEntry).toBeDefined();
    expect((skipEntry!.obj as Record<string, unknown>).status).toBe(503);
  });

  it("logs grader_outcome=ran when grader succeeds and returns valid JSON", async () => {
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(graderResponseWithOutput(JSON.stringify(makeValidGrade()))),
    );
    const result = await gradeStructuralFidelity(TEST_IMAGE_DATA_URL, TEST_IMAGE_DATA_URL, capLog);
    expect(result).not.toBeNull();
    const ranEntry = logEntries.find(
      (e) => (e.obj as Record<string, unknown>).grader_outcome === "ran",
    );
    expect(ranEntry).toBeDefined();
    expect((ranEntry!.obj as Record<string, unknown>).total).toBe(110);
    // On first-attempt success, attempt=1 is logged.
    expect((ranEntry!.obj as Record<string, unknown>).attempt).toBe(1);
  });

  it("sends fit-inside 1024px JPEG derivatives for both grader images", async () => {
    const original = await sharp({
      create: { width: 1800, height: 1200, channels: 4, background: "#aa9977" },
    }).png().toBuffer();
    const generated = await sharp({
      create: { width: 1200, height: 1800, channels: 3, background: "#778899" },
    }).png().toBuffer();
    let requestBody: {
      input: { messages: Array<{ role: string; content?: Array<{ type: string; image_url?: { url: string } }> }> };
    } | undefined;
    vi.stubGlobal("fetch", vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === "https://images.example.test/original.png") {
        return Promise.resolve(new Response(original, {
          status: 200,
          headers: { "Content-Type": "image/png" },
        }));
      }
      requestBody = JSON.parse(String(init?.body));
      return Promise.resolve(graderResponseWithOutput(JSON.stringify(makeValidGrade())));
    }));

    const result = await gradeStructuralFidelity(
      "https://images.example.test/original.png",
      `data:image/png;base64,${generated.toString("base64")}`,
      silentLog,
    );

    expect(result?.total).toBe(110);
    const imageUrls = requestBody!.input.messages
      .flatMap((message) => message.content ?? [])
      .filter((part) => part.type === "image_url")
      .map((part) => part.image_url!.url);
    expect(imageUrls).toHaveLength(2);
    for (const imageUrl of imageUrls) {
      expect(imageUrl).toMatch(/^data:image\/jpeg;base64,/);
      const metadata = await sharp(Buffer.from(imageUrl.split(",")[1], "base64")).metadata();
      expect(metadata.format).toBe("jpeg");
      expect(metadata.width).toBeLessThanOrEqual(1024);
      expect(metadata.height).toBeLessThanOrEqual(1024);
    }
  });

  it("uses managed structured vision after all Scout replies are non-JSON", async () => {
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "managed-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://managed.example.test/v1");
    const grade = makeValidGrade();
    const fetchMock = vi.fn().mockImplementation((url: string, init: RequestInit) => {
      if (url.includes("llama-4-scout")) {
        return Promise.resolve(graderResponseWithOutput("My name is Meta AI."));
      }
      expect(url).toBe("https://managed.example.test/v1/chat/completions");
      const body = JSON.parse(String(init.body));
      expect(body.model).toBe("gpt-5.4-mini");
      expect(body.response_format).toMatchObject({
        type: "json_schema",
        json_schema: { name: "structural_grade", strict: true },
      });
      const imageParts = body.messages[1].content.filter(
        (part: { type: string }) => part.type === "image_url",
      );
      expect(imageParts).toHaveLength(2);
      expect(imageParts.every((part: { image_url: { url: string } }) =>
        part.image_url.url.startsWith("data:image/jpeg;base64,"))).toBe(true);
      return Promise.resolve(new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(grade) } }],
      }), { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await gradeStructuralFidelity(
      TEST_IMAGE_DATA_URL,
      TEST_IMAGE_DATA_URL,
      silentLog,
    );

    expect(result).toEqual(grade);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

// ---------------------------------------------------------------------------
// probeGraderHealth — startup probe logs the right grader_event
// ---------------------------------------------------------------------------

describe("probeGraderHealth", () => {
  beforeEach(() => {
    vi.stubEnv("SKIP_STARTUP_REPLICATE_MODEL_PROBE", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(["development", "test"])("skips only the startup probe in %s when explicitly enabled", async (environment) => {
    vi.stubEnv("NODE_ENV", environment);
    vi.stubEnv("SKIP_STARTUP_REPLICATE_MODEL_PROBE", "true");
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    const fetchMock = vi.fn(() => { throw new Error("Provider call prohibited"); });
    vi.stubGlobal("fetch", fetchMock);
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    await probeGraderHealth({ info: (obj, msg) => logEntries.push({ obj, msg }) });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logEntries).toEqual([expect.objectContaining({
      obj: { grader_event: "startup_probe_skipped", reason: "development_test_flag" },
    })]);
  });

  it.each(["", "false", "1"])("keeps the normal model-information probe when the flag is %j", async (flag) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SKIP_STARTUP_REPLICATE_MODEL_PROBE", flag);
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await probeGraderHealth({ info: vi.fn() });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.replicate.com/v1/models/meta/llama-4-scout-instruct",
      expect.objectContaining({ headers: { Authorization: "Bearer test-token" } }),
    );
    expect(fetchMock.mock.calls[0][1]).not.toHaveProperty("method", "POST");
  });

  it.each(["production", ""])("does not disable the probe outside development/test (%j)", async (environment) => {
    vi.stubEnv("NODE_ENV", environment);
    vi.stubEnv("SKIP_STARTUP_REPLICATE_MODEL_PROBE", "true");
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await probeGraderHealth({ info: vi.fn() });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("logs grader_event=startup_probe_skipped when REPLICATE_API_TOKEN is absent", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    await probeGraderHealth(capLog);
    const entry = logEntries.find(
      (e) => (e.obj as Record<string, unknown>).grader_event === "startup_probe_skipped",
    );
    expect(entry).toBeDefined();
  });

  it("logs grader_event=startup_probe_ok when model endpoint returns 200", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "meta/llama-4-scout-instruct" }), { status: 200 })),
    );
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    await probeGraderHealth(capLog);
    const entry = logEntries.find(
      (e) => (e.obj as Record<string, unknown>).grader_event === "startup_probe_ok",
    );
    expect(entry).toBeDefined();
  });

  it("logs grader_event=startup_probe_failed when model endpoint returns non-2xx", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "not found" }), { status: 404 })),
    );
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    await probeGraderHealth(capLog);
    const entry = logEntries.find(
      (e) => (e.obj as Record<string, unknown>).grader_event === "startup_probe_failed",
    );
    expect(entry).toBeDefined();
    expect((entry!.obj as Record<string, unknown>).status).toBe(404);
  });

  it("logs grader_event=startup_probe_error on fetch exception (never throws)", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    const logEntries: Array<{ obj: unknown; msg: string }> = [];
    const capLog: PipelineLogger = { info: (obj, msg) => logEntries.push({ obj, msg }) };
    await expect(probeGraderHealth(capLog)).resolves.toBeUndefined(); // never throws
    const entry = logEntries.find(
      (e) => (e.obj as Record<string, unknown>).grader_event === "startup_probe_error",
    );
    expect(entry).toBeDefined();
  });
});
