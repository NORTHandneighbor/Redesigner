import { describe, expect, it, vi } from "vitest";
import {
  analyzeRoomLayout,
  describeRoomLayout,
  placementInstruction,
  validateRoomLayoutPlan,
  preferSmallerSnapshotVariants,
  planCatalogSnapshotWithRecovery,
  reduceProductsForSafeLayout,
  CatalogExhaustedError,
  RoomLayoutPlanningError,
  type LayoutProduct,
} from "./roomLayoutPlan.js";
import type { RoomAnalysis } from "./roomAnalysis.js";

const carolina: LayoutProduct = {
  id: "carolina",
  name: "Carolina Craft Table",
  category: "table",
  requiredCategory: "activity-table",
  widthIn: 48,
  depthIn: 27,
  heightIn: 24,
};

const cubby: LayoutProduct = {
  id: "cubby",
  name: "Low Toy Cubby",
  category: "storage",
  requiredCategory: "toy-storage",
  widthIn: 42,
  depthIn: 16,
  heightIn: 30,
};

const unsizedStorage: LayoutProduct = {
  id: "variable-storage",
  name: "Cameron Wall Storage System",
  category: "storage",
  requiredCategory: "toy-storage",
  widthIn: null,
  depthIn: null,
  heightIn: null,
};

function roomSummary() {
  return {
    floorAreaSqFt: 144,
    boundaryDescription: "Rectangular playroom with a window wall and clear central floor.",
    approximateWidthFt: 12,
    approximateDepthFt: 12,
    dimensionSource: "vision-estimate",
    dimensionsConfidence: 0.72,
    walls: [
      { id: "north-wall", label: "window wall", plane: "back", x: 0, y: 0.92, width: 1, depth: 0.08 },
      { id: "south-wall", label: "entry wall", plane: "front", x: 0, y: 0, width: 1, depth: 0.08 },
      { id: "east-wall", label: "right wall", plane: "right", x: 0.92, y: 0, width: 0.08, depth: 1 },
      { id: "west-wall", label: "left wall", plane: "left", x: 0, y: 0, width: 0.08, depth: 1 },
    ],
    doors: [
      { id: "door", type: "door", label: "entry door", wallId: "south-wall", x: 0.42, y: 0, width: 0.16, depth: 0.18 },
    ],
    windows: [
      { id: "window", type: "window", label: "window", wallId: "north-wall", x: 0.35, y: 0.86, width: 0.3, depth: 0.08 },
    ],
    closetsBuiltIns: [],
    usableWallSegments: [
      { id: "north-left", wallId: "north-wall", label: "north wall left of window", x: 0.02, y: 0.86, width: 0.28, depth: 0.06 },
      { id: "west-open", wallId: "west-wall", label: "open west wall", x: 0.02, y: 0.25, width: 0.06, depth: 0.5 },
    ],
    circulationZones: [
      { id: "entry-path", label: "entry path", reason: "Connects entry to open center", x: 0.42, y: 0, width: 0.16, depth: 0.45 },
    ],
    noPlacementZones: [
      { id: "door-swing", label: "entry door swing", reason: "Door operation", x: 0.42, y: 0, width: 0.16, depth: 0.18 },
    ],
    focalWall: { wallId: "north-wall", reason: "Centered window creates the main sightline." },
    recommendedFurnitureZones: [
      { id: "storage-zone", label: "north wall storage zone", reason: "Perimeter storage", x: 0.02, y: 0.7, width: 0.3, depth: 0.2 },
      { id: "activity-zone", label: "east craft and activity zone", reason: "Open working area", x: 0.58, y: 0.4, width: 0.38, depth: 0.35 },
    ],
    features: [
      { id: "vent", type: "vent", label: "floor vent", wallId: "east-wall", x: 0.86, y: 0.1, width: 0.08, depth: 0.08 },
    ],
  };
}

function deliberatePlayroomPlan() {
  return {
    roomSummary: roomSummary(),
    placements: [
      {
        productId: "cubby",
        zoneId: "storage-zone",
        intendedZone: "north wall storage zone",
        surface: "floor",
        wallId: "north-wall",
        x: 0.04,
        y: 0.76,
        width: 0.24,
        depth: 0.1,
        orientation: "front-facing",
        frontClearanceIn: 30,
        sideClearanceIn: 12,
        mainWalkwayIn: 36,
        reason: "Keeps toy storage at the perimeter and leaves the center open.",
      },
      {
        productId: "carolina",
        zoneId: "activity-zone",
        intendedZone: "east craft and activity zone",
        surface: "floor",
        wallId: null,
        x: 0.64,
        y: 0.48,
        width: 0.28,
        depth: 0.18,
        orientation: "left-facing",
        frontClearanceIn: 36,
        sideClearanceIn: 18,
        mainWalkwayIn: 36,
        reason: "Creates a deliberate activity zone with chair pull-out clearance.",
      },
    ],
  };
}

function analyzedPlayroomGeometry(): RoomAnalysis {
  return {
    version: 1,
    observedRoomType: "play room",
    shape: "rectangular",
    proportions: "balanced",
    estimatedFloorAreaSqFt: 144,
    estimatedCeilingHeightFt: 8,
    confidence: "medium",
    fixedElements: {
      flooring: { material: "oak", tone: "warm", value: "light", description: "oak floor" },
      wallFinish: { color: "ivory", value: "light", undertone: "warm" },
      trimAndMillwork: "painted wood",
      builtIns: [],
      permanentFeatures: ["floor vent"],
    },
    naturalLight: { direction: "north", strength: "moderate", quality: "neutral" },
    openings: {
      windows: [{ wallId: "north-wall", normalizedX: 0.35, normalizedWidth: 0.3 }],
      doors: [{ wallId: "south-wall", normalizedX: 0.42, normalizedWidth: 0.16, swingsInto: true }],
    },
    focalWall: { wallId: "north-wall", rationale: "main sightline" },
    circulationPaths: ["entry to open center"],
    existingFurnishings: [],
    constraints: ["keep center open"],
    capacity: { recommendedPieceCount: { min: 2, max: 4 }, rationale: "preserve play space" },
  };
}

describe("validateRoomLayoutPlan", () => {
  it("keeps wall-anchored storage and Carolina in separate deliberate playroom zones", () => {
    const plan = validateRoomLayoutPlan(deliberatePlayroomPlan(), [cubby, carolina]);

    expect(plan.placements.map((item) => item.productId)).toEqual(["cubby", "carolina"]);
    expect(plan.placements.find((item) => item.productId === "cubby")?.wallId).toBe("north-wall");
    expect(plan.placements.find((item) => item.productId === "cubby")).toMatchObject({
      productName: "Low Toy Cubby",
      requiredCategory: "toy-storage",
      widthIn: 42,
      depthIn: 16,
      heightIn: 30,
    });
    expect(plan.placements.find((item) => item.productId === "carolina")?.frontClearanceIn).toBe(36);
    expect(plan.placements.find((item) => item.productId === "carolina")).toMatchObject({
      productName: "Carolina Craft Table",
      requiredCategory: "activity-table",
      widthIn: 48,
      depthIn: 27,
      heightIn: 24,
      referenceImageIndex: null,
      preserveExactProductIdentity: true,
    });
    expect(plan.placements.find((item) => item.productId === "carolina")?.clearanceChecks).toMatchObject({
      boundarySafe: true,
      overlapFree: true,
      obstructionFree: true,
    });
    expect(plan.roomSummary.walls[0]).toMatchObject({ id: "north-wall", label: "window wall" });
    expect(plan.roomSummary.focalWall.wallId).toBe("north-wall");
    expect(plan.roomSummary.noPlacementZones).toHaveLength(1);
    expect(describeRoomLayout(plan)).toMatch(/Preserve every identified circulation path/);
    expect(placementInstruction(plan, "carolina")).toMatch(/right side of the room/);
    expect(placementInstruction(plan, "carolina")).toMatch(/accepted placement.*do not relocate.*substitute/i);
    expect(placementInstruction(plan, "cubby")).toMatch(/against the window wall/i);
    expect(placementInstruction(plan, "cubby")).not.toMatch(/through the middle depth/i);
  });

  it("rejects overlap and reduces the product count instead of squeezing products together", () => {
    const raw = deliberatePlayroomPlan();
    raw.placements[1] = {
      ...raw.placements[1],
      x: 0.1,
      y: 0.78,
      width: 0.24,
      depth: 0.1,
    };
    const plan = validateRoomLayoutPlan(raw, [cubby, carolina]);

    expect(plan.placements).toHaveLength(1);
    expect(plan.omittedProducts).toEqual(expect.arrayContaining([
      expect.objectContaining({ productId: "carolina", reason: expect.stringMatching(/overlap/i) }),
    ]));
    expect(plan.validationNotes[0]).toMatch(/product count was reduced/i);
  });

  it("omits a real catalog item whose selected variant has no usable dimensions", () => {
    const raw = deliberatePlayroomPlan();
    raw.placements.push({
      ...raw.placements[0],
      productId: "variable-storage",
      x: 0.7,
    });
    const plan = validateRoomLayoutPlan(raw, [cubby, carolina, unsizedStorage]);

    expect(plan.placements.map((item) => item.productId)).not.toContain("variable-storage");
    expect(plan.omittedProducts).toEqual(expect.arrayContaining([
      expect.objectContaining({ productId: "variable-storage", reason: expect.stringMatching(/specific product size/i) }),
    ]));
  });

  it("rejects activity-table placement that lacks chair and walkway clearance", () => {
    const raw = deliberatePlayroomPlan();
    raw.placements = [raw.placements[1]];
    raw.placements[0].frontClearanceIn = 18;
    expect(() => validateRoomLayoutPlan(raw, [carolina, unsizedStorage]))
      .toThrow(/does not preserve required operating or walking clearance/);
  });

  it("exposes exact products and clearance-inclusive footprints on fit failures", () => {
    const raw = deliberatePlayroomPlan();
    raw.placements = [raw.placements[1]];
    raw.placements[0].frontClearanceIn = 18;
    try {
      validateRoomLayoutPlan(raw, [carolina]);
      throw new Error("expected planning failure");
    } catch (error) {
      expect(error).toBeInstanceOf(RoomLayoutPlanningError);
      const failure = (error as RoomLayoutPlanningError).planningError;
      expect(failure.cause).toBe("minimum-clearance");
      expect(failure.problemProducts).toEqual([expect.objectContaining({
        id: "carolina",
        name: "Carolina Craft Table",
        minimumFootprint: { widthIn: 48, depthIn: 87 },
      })]);
    }
  });

  it("rejects descriptive-only output that omits required structured spatial arrays", () => {
    const raw = deliberatePlayroomPlan();
    delete (raw.roomSummary as Partial<typeof raw.roomSummary>).doors;

    expect(() => validateRoomLayoutPlan(raw, [cubby, carolina]))
      .toThrow(/missing required structured spatial arrays/);
  });

  it("rejects a product that enters a no-placement zone", () => {
    const raw = deliberatePlayroomPlan();
    raw.roomSummary.noPlacementZones.push({
      id: "keep-open",
      label: "open play area",
      reason: "Must remain empty",
      x: 0.62,
      y: 0.45,
      width: 0.34,
      depth: 0.28,
    });
    const plan = validateRoomLayoutPlan(raw, [cubby, carolina]);

    expect(plan.placements.map((item) => item.productId)).toEqual(["cubby"]);
    expect(plan.omittedProducts).toEqual(expect.arrayContaining([
      expect.objectContaining({ productId: "carolina", reason: expect.stringMatching(/no-placement zone/i) }),
    ]));
  });

  it("treats supplied width and length as authoritative rather than vision estimates", () => {
    const raw = deliberatePlayroomPlan();
    raw.roomSummary.approximateWidthFt = 99;
    raw.roomSummary.approximateDepthFt = 99;
    const plan = validateRoomLayoutPlan(raw, [cubby, carolina], {
      widthFt: 12,
      lengthFt: 12,
      ceilingHeightFt: 8,
    });

    expect(plan.roomSummary).toMatchObject({
      approximateWidthFt: 12,
      approximateDepthFt: 12,
      floorAreaSqFt: 144,
      dimensionSource: "provided",
      dimensionsConfidence: 1,
    });
  });

  it("returns an estimated conservative layout when dimensions are absent or partial", () => {
    const raw = deliberatePlayroomPlan();
    raw.roomSummary.dimensionsConfidence = 0.2;
    const absent = validateRoomLayoutPlan(raw, [cubby, carolina]);
    const partial = validateRoomLayoutPlan(raw, [cubby, carolina], { widthFt: 12 });

    expect(absent.roomSummary.dimensionSource).toBe("vision-estimate");
    expect(absent.validationNotes).toEqual(expect.arrayContaining([
      expect.stringMatching(/^ESTIMATED LAYOUT.*not a verified measured fit/i),
    ]));
    expect(partial.roomSummary).toMatchObject({
      approximateWidthFt: 12,
      dimensionSource: "vision-estimate",
    });
  });

  it("uses only a smaller compatible item in the immutable snapshot after deterministic reduction", () => {
    const decor: LayoutProduct = {
      id: "decor",
      name: "Decorative Floor Lamp",
      category: "decor",
      widthIn: 18,
      depthIn: 18,
      heightIn: 60,
    };
    const smallCubby: LayoutProduct = {
      ...cubby,
      id: "small-cubby",
      name: "Compact Toy Cubby",
      widthIn: 30,
      depthIn: 14,
    };
    expect(reduceProductsForSafeLayout([cubby, decor])).toEqual([cubby]);
    expect(preferSmallerSnapshotVariants([cubby, smallCubby])).toEqual([smallCubby]);
  });

  it("requests strict JSON Schema from the managed vision fallback", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "managed-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://ai.example.test/v1");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(deliberatePlayroomPlan()) } }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const plan = await analyzeRoomLayout(
        "https://storage.example.test/room.jpg",
        "play-room",
        [cubby, carolina],
        { widthFt: 12, lengthFt: 12, ceilingHeightFt: 8 },
        { info: vi.fn() },
      );
      const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
      expect(request.response_format).toMatchObject({
        type: "json_schema",
        json_schema: { name: "room_layout_plan", strict: true },
      });
      expect(request.response_format.json_schema.schema.properties.roomSummary.required)
        .toEqual(expect.arrayContaining(["walls", "doors", "windows", "noPlacementZones", "recommendedFurnitureZones"]));
      expect(plan.version).toBe(2);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each([1, 2, 3])(
    "records direct Scout provenance on successful planner run %i",
    async (runNumber) => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "prediction-1",
      status: "succeeded",
      model: "meta/llama-4-scout-instruct",
      version: "runtime-version",
      output: [JSON.stringify(deliberatePlayroomPlan())],
    }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const recovered = await planCatalogSnapshotWithRecovery(
        "https://storage.example.test/room.jpg",
        "play-room",
        {
          version: 1,
          requirements: [
            { requiredCategory: "toy-storage", label: "toy storage", alternatives: [cubby] },
            { requiredCategory: "activity-table", label: "activity table", alternatives: [carolina] },
          ],
          initialSelections: [
            { requiredCategory: "toy-storage", productId: "cubby" },
            { requiredCategory: "activity-table", productId: "carolina" },
          ],
          initialProductIds: ["cubby", "carolina"],
        },
        undefined,
        { info: vi.fn() },
        undefined,
        analyzedPlayroomGeometry(),
      );
      const plan = recovered.layoutPlan!;
      const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
      expect(request.input).toMatchObject({
        temperature: 0,
        top_p: 1,
        max_tokens: 4096,
      });
      expect(request.input.system_prompt).toContain("deterministic JSON planning API");
      expect(request.input.prompt).toContain("Previously analyzed source geometry");
      expect(request.input.prompt).toContain("JSON Schema");
      expect(request.input).not.toHaveProperty("messages");
      expect(request.input).not.toHaveProperty("image");
      expect(plan.version).toBe(2);
      expect(recovered).toMatchObject({
        plannerProvider: "scout",
        plannerFallbackUsed: false,
      });
      expect(runNumber).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
    },
  );

  it("accepts a validated partial Play Room layout when only the rug can be placed safely", async () => {
    const rug: LayoutProduct = {
      id: "play-rug",
      name: "Washable Play Rug",
      category: "area rug",
      requiredCategory: "area-rug",
      widthIn: 36,
      depthIn: 48,
      heightIn: 0.25,
    };
    const raw = deliberatePlayroomPlan();
    raw.placements = [{
      productId: "play-rug",
      zoneId: "activity-zone",
      intendedZone: "open play zone",
      surface: "floor",
      wallId: null,
      x: 0.68,
      y: 0.42,
      width: 0.25,
      depth: 0.333,
      orientation: "front-facing",
      frontClearanceIn: 30,
      sideClearanceIn: 12,
      mainWalkwayIn: 36,
      reason: "Defines a safe play zone while preserving circulation.",
    }];
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "managed-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://ai.example.test/v1");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(raw) } }],
    }), { status: 200 })));
    try {
      const recovered = await planCatalogSnapshotWithRecovery(
        "https://storage.example.test/room.jpg",
        "play-room",
        {
          version: 1,
          requirements: [
            { requiredCategory: "area-rug", label: "area rug", alternatives: [rug] },
            { requiredCategory: "toy-storage", label: "toy storage", alternatives: [cubby] },
          ],
          initialSelections: [
            { requiredCategory: "area-rug", productId: "play-rug" },
            { requiredCategory: "toy-storage", productId: "cubby" },
          ],
          initialProductIds: ["play-rug", "cubby"],
        },
        { widthFt: 12, lengthFt: 12, ceilingHeightFt: 8 },
        { info: vi.fn() },
      );
      expect(recovered.products).toEqual([expect.objectContaining({ id: "play-rug" })]);
      expect(recovered.layoutPlan!.placements.map((item) => item.productId)).toEqual(["play-rug"]);
      expect(recovered.layoutPlan!.omittedProducts).toEqual(expect.arrayContaining([
        expect.objectContaining({ productId: "cubby" }),
      ]));
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("accepts a 90-degree rug footprint while preserving the catalog's true dimensions", () => {
    const rug: LayoutProduct = {
      id: "loloi-polly",
      name: "Loloi Polly Wool Area Rug",
      category: "rug",
      requiredCategory: "area-rug",
      widthIn: 95,
      depthIn: 117,
      heightIn: 0.2,
    };
    const raw = deliberatePlayroomPlan();
    raw.roomSummary.doors = [];
    raw.roomSummary.circulationZones = [{
      id: "perimeter-path",
      label: "perimeter circulation",
      reason: "Leave clear path beside the rug.",
      x: 0.85,
      y: 0.05,
      width: 0.1,
      depth: 0.8,
    }];
    raw.roomSummary.noPlacementZones = [];
    raw.roomSummary.features = [];
    raw.roomSummary.recommendedFurnitureZones = [{
      id: "rug-zone",
      label: "open rug zone",
      reason: "Rug footprint",
      x: 0,
      y: 0,
      width: 1,
      depth: 1,
    }];
    raw.placements = [{
      productId: "loloi-polly",
      zoneId: "rug-zone",
      intendedZone: "open rug zone",
      surface: "floor",
      wallId: null,
      x: 0.05,
      y: 0.05,
      width: 117 / (12 * 14),
      depth: 95 / (12 * 12),
      orientation: "left-facing",
      frontClearanceIn: 36,
      sideClearanceIn: 18,
      mainWalkwayIn: 36,
      reason: "Turn the area rug ninety degrees within the available floor rectangle.",
    }];

    const layout = validateRoomLayoutPlan(raw, [rug], { widthFt: 14, lengthFt: 12 });
    expect(layout.placements).toHaveLength(1);
    expect(layout.placements[0]).toMatchObject({
      productId: "loloi-polly",
      orientation: "left-facing",
      widthIn: 95,
      depthIn: 117,
    });
  });

  it("still fails closed when no catalog product can be placed safely", async () => {
    const raw = deliberatePlayroomPlan();
    raw.placements = [];
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "managed-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://ai.example.test/v1");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(raw) } }],
    }), { status: 200 })));
    try {
      await expect(planCatalogSnapshotWithRecovery(
        "https://storage.example.test/room.jpg",
        "play-room",
        {
          version: 1,
          requirements: [{ requiredCategory: "toy-storage", label: "toy storage", alternatives: [cubby] }],
          initialSelections: [{ requiredCategory: "toy-storage", productId: "cubby" }],
          initialProductIds: ["cubby"],
        },
        { widthFt: 12, lengthFt: 12, ceilingHeightFt: 8 },
        { info: vi.fn() },
      )).rejects.toBeInstanceOf(CatalogExhaustedError);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("runs a conservative vision-estimated plan from RoomAnalysis when measurements are blank", async () => {
    const decor: LayoutProduct = {
      id: "decor",
      name: "Decorative Floor Lamp",
      category: "decor",
      widthIn: 18,
      depthIn: 18,
      heightIn: 60,
    };
    const raw = deliberatePlayroomPlan();
    raw.placements = [raw.placements[0]];
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "managed-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://ai.example.test/v1");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(raw) } }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const recovered = await planCatalogSnapshotWithRecovery(
        "https://storage.example.test/room.jpg",
        "play-room",
        {
          version: 1,
          requirements: [
            { requiredCategory: "toy-storage", label: "toy storage", alternatives: [cubby] },
            { requiredCategory: "decor", label: "decor", alternatives: [decor] },
          ],
          initialSelections: [
            { requiredCategory: "toy-storage", productId: "cubby" },
            { requiredCategory: "decor", productId: "decor" },
          ],
          initialProductIds: ["cubby", "decor"],
        },
        undefined,
        { info: vi.fn() },
        undefined,
        analyzedPlayroomGeometry(),
      );
      expect(recovered.layoutPlan?.roomSummary.dimensionSource).toBe("vision-estimate");
      expect(recovered.layoutPlan).toMatchObject({
        label: "ESTIMATED LAYOUT",
        verifiedFit: false,
      });
      expect(recovered.layoutPlan?.validationNotes).toEqual(expect.arrayContaining([
        expect.stringMatching(/^ESTIMATED LAYOUT.*not a verified measured fit/i),
      ]));
      expect(recovered.products.map((item) => item.id)).toEqual(["cubby"]);
      expect(placementInstruction(recovered.layoutPlan!, "cubby")).toMatch(/not a verified measured fit/i);
      const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
      expect(request.messages[0].content).toContain("Previously analyzed source geometry");
      expect(request.messages[0].content).toContain("entry to open center");
      expect(request.messages[0].content).not.toContain("Decorative Floor Lamp");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("persists an unverified planning-failure outcome when estimated planning is unavailable", async () => {
    const fetchMock = vi.fn();
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
    vi.stubGlobal("fetch", fetchMock);
    try {
      const recovered = await planCatalogSnapshotWithRecovery(
        "https://storage.example.test/room.jpg",
        "play-room",
        {
          version: 1,
          requirements: [{ requiredCategory: "area-rug", label: "area rug", alternatives: [{
            id: "play-rug",
            name: "Washable Play Rug",
            category: "area rug",
            requiredCategory: "area-rug",
          }] }],
          initialSelections: [{ requiredCategory: "area-rug", productId: "play-rug" }],
          initialProductIds: ["play-rug"],
        },
        undefined,
        { info: vi.fn() },
      );
      expect(fetchMock).not.toHaveBeenCalled();
      expect(recovered.layoutPlan).toBeUndefined();
      expect(recovered.layoutOutcome).toEqual(expect.objectContaining({
        kind: "planning-failed",
        mode: "estimated",
        dimensionSource: "vision-estimate",
        label: "ESTIMATED LAYOUT",
        verifiedFit: false,
        planningFailed: true,
      }));
      expect(recovered.products).toEqual([expect.objectContaining({ id: "play-rug" })]);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});