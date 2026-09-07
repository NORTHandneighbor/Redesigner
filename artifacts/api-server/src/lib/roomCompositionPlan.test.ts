import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCompositionRequirements,
  buildPreservationRequirements,
  compositionPlanRequirements,
  planRoomComposition,
  selectShoppableRequirements,
  validateRoomCompositionPlan,
  type RoomCompositionPlan,
  type RoomCompositionPlannerInput,
} from "./roomCompositionPlan.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import type { RoomLayoutPlan } from "./roomLayoutPlan.js";

function analysis(): RoomAnalysis {
  return {
    version: 1,
    observedRoomType: "home office",
    shape: "rectangular",
    proportions: "balanced",
    estimatedFloorAreaSqFt: 120,
    estimatedCeilingHeightFt: 9,
    confidence: "high",
    fixedElements: {
      flooring: {
        material: "oak",
        tone: "warm",
        value: "mid",
        description: "warm oak boards",
      },
      wallFinish: { color: "ivory", value: "light", undertone: "warm" },
      trimAndMillwork: "painted wood",
      builtIns: [],
      permanentFeatures: ["paneled feature wall"],
    },
    naturalLight: { direction: "left window", strength: "bright", quality: "warm" },
    openings: { windows: [], doors: [] },
    focalWall: { wallId: "back-wall", rationale: "paneled feature wall" },
    circulationPaths: ["door to desk"],
    existingFurnishings: ["wood desk", "desktop monitor", "task chair", "laptop"],
    functionCriticalItems: ["desktop monitor", "task chair", "laptop"],
    constraints: ["keep doorway clear"],
    capacity: {
      recommendedPieceCount: { min: 2, max: 4 },
      rationale: "retain useful circulation",
    },
  };
}

function layout(): RoomLayoutPlan {
  return {
    version: 2,
    label: "VERIFIED LAYOUT",
    verifiedFit: true,
    roomSummary: {
      floorAreaSqFt: 120,
      boundaryDescription: "rectangular office",
      approximateWidthFt: 10,
      approximateDepthFt: 12,
      dimensionSource: "provided",
      dimensionsConfidence: 1,
      walls: [],
      doors: [],
      windows: [],
      closetsBuiltIns: [],
      usableWallSegments: [],
      circulationZones: [{
        id: "door-path",
        label: "door-to-desk path",
        reason: "primary circulation",
        x: 0,
        y: 0,
        width: 0.25,
        depth: 1,
      }],
      noPlacementZones: [{
        id: "door-clearance",
        label: "door swing",
        reason: "door clearance",
        x: 0,
        y: 0,
        width: 0.2,
        depth: 0.25,
      }],
      focalWall: { wallId: "back-wall", reason: "paneled feature wall" },
      recommendedFurnitureZones: [],
      features: [],
    },
    placements: [{
      productId: "desk-1",
      productName: "Oak Work Desk",
      requiredCategory: "desk",
      referenceImageIndex: 0,
      preserveExactProductIdentity: true,
      intendedZone: "centered on feature wall",
      zoneId: "desk-zone",
      surface: "floor",
      wallId: "back-wall",
      orientation: "front-facing",
      x: 0.3,
      y: 0.45,
      width: 0.4,
      depth: 0.25,
      widthIn: 60,
      depthIn: 30,
      heightIn: 30,
      frontClearanceIn: 36,
      sideClearanceIn: 18,
      mainWalkwayIn: 36,
      reason: "workstation hero",
      clearanceChecks: {
        front: { requiredIn: 30, plannedIn: 36, passes: true },
        side: { requiredIn: 12, plannedIn: 18, passes: true },
        mainWalkway: { requiredIn: 30, plannedIn: 36, passes: true },
        boundarySafe: true,
        overlapFree: true,
        obstructionFree: true,
      },
    }],
    omittedProducts: [{
      productId: "chair-rejected",
      productName: "Oversized Lounge Chair",
      reason: "blocks the doorway",
    }],
    validationNotes: [],
  };
}

function validPlan(): RoomCompositionPlan {
  return {
    version: 1,
    heroElement: "The oak workstation against the paneled wall",
    visualHierarchy: {
      foreground: ["A restrained wool rug softens the camera edge"],
      midground: ["The oak desk anchors the working zone"],
      background: ["The paneled feature wall frames the workstation"],
      verticalAccents: ["A tall plant balances the window side"],
    },
    materialStrategy: {
      dominantWood: "warm oak",
      secondaryMaterials: ["aged bronze", "handmade ceramic"],
      textileStrategy: ["low-pile wool under the workstation"],
      darkGroundingNote: "charcoal task-light details",
      restrainedAccent: "muted rust in one textile",
    },
    stylingStrategy: {
      designerFillers: [{
        category: "plant",
        purpose: "soften the workstation geometry",
        placement: "in the back corner beside the desk",
        visualPriority: "medium",
        shoppable: false,
      }],
      negativeSpaceInstructions: ["Preserve generous open circulation from the door to the desk"],
      focalMoments: ["Desk, lamp, and paneled wall read as one composed workstation"],
    },
    lightingStrategy: {
      daylightIntent: "Keep the left-window daylight directional and warm",
      practicalLighting: ["one compact task lamp on the desk"],
      mood: "warm, focused, and editorial",
    },
    preservedItems: [
      { item: "desktop monitor", mode: "functional" },
      { item: "task chair", mode: "functional" },
      { item: "laptop", mode: "functional" },
    ],
    compositionSummary:
      "A warm oak workstation leads the room, softened by wool and balanced by a vertical plant while circulation stays visibly open.",
  };
}

function input(): RoomCompositionPlannerInput {
  const roomAnalysis = analysis();
  const layoutPlan = layout();
  const selectedProducts = [{
    id: "desk-1",
    name: "Oak Work Desk",
    category: "desk",
    requiredCategory: "desk",
    shoppable: true,
  }];
  return {
    roomAnalysis,
    layoutPlan,
    selectedProducts,
    roomProgram: null,
    roomType: "home-office",
    styleId: "earthy-modern",
    requirements: buildCompositionRequirements(layoutPlan, selectedProducts),
    preservationRequirements: buildPreservationRequirements(roomAnalysis),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("RoomCompositionPlan", () => {
  it("creates a complete validated composition with hierarchy, lighting, and negative space", () => {
    const plan = validateRoomCompositionPlan(validPlan(), input());
    expect(plan.visualHierarchy.foreground).not.toHaveLength(0);
    expect(plan.visualHierarchy.midground).not.toHaveLength(0);
    expect(plan.visualHierarchy.background).not.toHaveLength(0);
    expect(plan.lightingStrategy.daylightIntent).toMatch(/daylight/i);
    expect(plan.stylingStrategy.negativeSpaceInstructions[0]).toMatch(/circulation/i);
  });

  it("rejects any attempt to restore a layout-rejected product", () => {
    const plan = validPlan();
    plan.visualHierarchy.foreground = ["Place the Oversized Lounge Chair beside the desk"];
    expect(() => validateRoomCompositionPlan(plan, input()))
      .toThrow(/rejected by the layout plan/i);
  });

  it("requires an 'other' designer filler to identify a physical object", () => {
    const plan = validPlan();
    plan.stylingStrategy.designerFillers[0] = {
      category: "other",
      purpose: "improve visual flow",
      placement: "near the workstation",
      visualPriority: "low",
      shoppable: false,
    };
    expect(() => validateRoomCompositionPlan(plan, input()))
      .toThrow(/physical object/i);
  });

  it("never converts a spatial constraint into a designer filler", () => {
    const plan = validPlan();
    plan.stylingStrategy.designerFillers[0] = {
      category: "other",
      purpose: "Preserve open floor and circulation",
      placement: "leave the doorway clear",
      visualPriority: "low",
      shoppable: false,
    };
    expect(() => validateRoomCompositionPlan(plan, input()))
      .toThrow(/spatial constraints cannot become designer fillers/i);
  });

  it.each(["exact", "functional", "optional"])(
    "supports the %s preservation mode",
    (mode) => {
      const source = analysis();
      source.functionCriticalItems = mode === "functional" ? ["desktop monitor"] : [];
      source.existingFurnishings = ["desktop monitor"];
      const preservationRequirements = [{
        item: "desktop monitor",
        mode,
      }] as RoomCompositionPlannerInput["preservationRequirements"];
      const plan = validPlan();
      plan.preservedItems = [{ item: "desktop monitor", mode: mode as never }];
      expect(validateRoomCompositionPlan(plan, {
        layoutPlan: layout(),
        preservationRequirements,
      }).preservedItems).toEqual([{ item: "desktop monitor", mode }]);
    },
  );

  it("keeps functional preservation distinct from exact visual identity", () => {
    const plan = validPlan();
    plan.preservedItems[0] = { item: "desktop monitor", mode: "exact" };
    expect(() => validateRoomCompositionPlan(plan, input()))
      .toThrow(/contradicts preservation requirements/i);
    plan.preservedItems[0] = { item: "desktop monitor", mode: "functional" };
    expect(validateRoomCompositionPlan(plan, input()).preservedItems[0].mode)
      .toBe("functional");
  });

  it("rejects shoppable designer fillers", () => {
    const plan = validPlan() as unknown as Record<string, unknown>;
    const styling = plan.stylingStrategy as {
      designerFillers: Array<Record<string, unknown>>;
    };
    styling.designerFillers[0].shoppable = true;
    expect(() => validateRoomCompositionPlan(plan, input()))
      .toThrow(/never be shoppable/i);
  });

  it("designer fillers never enter Shop the Look requirements", () => {
    const plan = validateRoomCompositionPlan(validPlan(), input());
    const requirements = compositionPlanRequirements(plan, input().requirements);
    expect(requirements.some((requirement) => requirement.kind === "designer-filler")).toBe(true);
    expect(selectShoppableRequirements(requirements)).toEqual([
      expect.objectContaining({
        kind: "catalog-product",
        productId: "desk-1",
        shoppable: true,
      }),
    ]);
  });

  it("maps current must-keep functional items without requiring exact identity", () => {
    expect(buildPreservationRequirements(analysis())).toEqual([
      { item: "desktop monitor", mode: "functional" },
      { item: "task chair", mode: "functional" },
      { item: "laptop", mode: "functional" },
      { item: "wood desk", mode: "optional" },
    ]);
  });

  it("uses Scout's supported prompt contract and records direct provenance", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "composition-prediction",
      status: "succeeded",
      model: "meta/llama-4-scout-instruct",
      output: [JSON.stringify(validPlan())],
    }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await planRoomComposition(input(), { info: vi.fn() });
    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(request.input).toMatchObject({
      temperature: 0,
      top_p: 1,
      max_tokens: 3200,
    });
    expect(request.input).not.toHaveProperty("messages");
    expect(result).toMatchObject({
      plannerProvider: "scout",
      plannerFallbackUsed: false,
      plan: { version: 1 },
    });
  });
});