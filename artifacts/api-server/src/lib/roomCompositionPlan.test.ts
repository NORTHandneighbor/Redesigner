import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCompositionRequirements,
  buildCompositionObjectRegistry,
  buildPreservationRequirements,
  assembleRoomCompositionPlan,
  compositionPlanRequirements,
  planRoomComposition,
  resolveCompositionStrategies,
  selectShoppableRequirements,
  validateRoomCompositionPlan,
  type RoomCompositionPlan,
  type CompositionDesignDecisions,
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
    heroObjectId: "preserved:wood desk",
    heroElement: "wood desk",
    visualAssignments: [
      {
        objectId: "catalog:desk-1",
        layer: "background",
        compositionRoles: ["background_anchor", "support"],
        rationale: "The accepted console supports storage against the paneled focal wall.",
      },
      {
        objectId: "preserved:wood desk",
        layer: "midground",
        compositionRoles: ["hero"],
        rationale: "The preserved wood desk anchors the room's primary working function.",
      },
      {
        objectId: "preserved:desktop monitor",
        layer: "midground",
        compositionRoles: ["support"],
        rationale: "The monitor supports the workstation without competing for visual priority.",
      },
      {
        objectId: "preserved:task chair",
        layer: "midground",
        compositionRoles: ["support"],
        rationale: "The task chair completes the functional workstation grouping.",
      },
      {
        objectId: "preserved:laptop",
        layer: "midground",
        compositionRoles: ["support"],
        rationale: "The laptop remains a subordinate functional work object.",
      },
      {
        objectId: "designer-filler:1",
        layer: "background",
        compositionRoles: ["vertical_balance", "focal_accent"],
        rationale: "The plant adds restrained height and a natural secondary focal accent.",
      },
      {
        objectId: "designer-filler:2",
        layer: "foreground",
        compositionRoles: ["grounding", "softness"],
        rationale: "The low rug grounds the camera edge while adding restrained textile softness.",
      },
      {
        objectId: "designer-filler:3",
        layer: "midground",
        compositionRoles: ["support"],
        rationale: "The compact task lamp supports the workstation with practical light.",
      },
      {
        objectId: "architecture:paneled feature wall",
        layer: "background",
        compositionRoles: ["background_anchor"],
        rationale: "The paneled feature wall frames the workstation without becoming a movable object.",
      },
    ],
    objectDispositions: [],
    compositionRoles: [
      { item: "Oak Work Desk", sourceKind: "catalog_product", role: "hero" },
      { item: "desktop monitor", sourceKind: "preserved_object", role: "primary_support" },
      { item: "task chair", sourceKind: "preserved_object", role: "primary_support" },
      { item: "laptop", sourceKind: "preserved_object", role: "secondary_support" },
      { item: "plant: soften the workstation geometry", sourceKind: "designer_filler", role: "accent" },
      { item: "rug: create restrained foreground softness", sourceKind: "designer_filler", role: "primary_support" },
      { item: "small_lighting: provide a compact task lamp", sourceKind: "designer_filler", role: "accent" },
    ],
    compositionNeeds: {
      foregroundGrounding: { status: "resolved", evidenceObjectIds: ["designer-filler:2"] },
      softness: { status: "resolved", evidenceObjectIds: ["designer-filler:2"] },
      verticalBalance: { status: "resolved", evidenceObjectIds: ["designer-filler:1"] },
      wallBalance: {
        status: "resolved",
        evidenceObjectIds: ["architecture:paneled feature wall"],
      },
      practicalLighting: { status: "resolved", evidenceObjectIds: ["designer-filler:3"] },
      materialRepetition: { status: "resolved", evidenceObjectIds: ["catalog:desk-1"] },
    },
    visualHierarchy: {
      foreground: ["The rug creates restrained foreground softness at the camera edge"],
      midground: ["The Oak Work Desk anchors the working area"],
      background: ["The paneled feature wall frames the workstation"],
      verticalAccents: ["The plant softens the workstation geometry with vertical balance"],
    },
    materialStrategy: {
      dominantWood: "warm oak",
      secondaryMaterials: ["aged bronze", "handmade ceramic"],
      textileStrategy: ["low-pile wool under the workstation"],
      darkGroundingNote: "charcoal task-light details",
      restrainedAccent: "muted rust in one textile",
      materialApplications: [{
        targetObjectIds: ["catalog:desk-1"],
        target: "Oak Work Desk",
        material: "warm oak",
        purpose: "ground the accepted desk as the dominant natural-material anchor",
      }, {
        targetObjectIds: ["preserved:task chair"],
        target: "task chair",
        material: "charcoal textile",
        purpose: "repeat the grounding tone across the functional workstation grouping",
      }],
    },
    stylingStrategy: {
      designerFillers: [
        {
          category: "plant",
          purpose: "soften the workstation geometry",
          placement: "in the back corner beside the desk",
          visualPriority: "medium",
          shoppable: false,
          state: "assigned",
        },
        {
          category: "rug",
          purpose: "create restrained foreground softness",
          placement: "at the camera edge without crossing the walkway",
          visualPriority: "low",
          shoppable: false,
          state: "assigned",
        },
        {
          category: "small_lighting",
          purpose: "provide a compact task lamp",
          placement: "on the Oak Work Desk",
          visualPriority: "low",
          shoppable: false,
          state: "assigned",
        },
      ],
      negativeSpaceInstructions: [
        "Preserve clear circulation in the door-to-desk path because it is the primary circulation route",
        "Keep the door swing unobstructed for door clearance",
      ],
      focalMoments: ["The Oak Work Desk reads as the composed workstation focal point"],
    },
    lightingStrategy: {
      daylight: "Keep the left-window daylight directional and warm",
      practicalLighting: [{
        sourceObjectId: "designer-filler:3",
        source: "small lighting",
        purpose: "add a warm pool of functional light across the work surface",
      }],
      exposureIntent: "Use warm, focused, editorial exposure without clipping the window",
      shadowIntent: "Use soft dimensional shadows that reveal wool and oak texture",
    },
    preservedItems: [
      { item: "desktop monitor", mode: "functional" },
      { item: "task chair", mode: "functional" },
      { item: "laptop", mode: "functional" },
      { item: "wood desk", mode: "functional" },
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
    expect(plan.lightingStrategy.daylight).toMatch(/daylight/i);
    expect(plan.stylingStrategy.negativeSpaceInstructions[0]).toMatch(/circulation/i);
  });

  it("rejects any attempt to restore a layout-rejected product", () => {
    const plan = validPlan();
    plan.visualAssignments.push({
      objectId: "catalog:chair-rejected",
      layer: "foreground",
      compositionRoles: ["support"],
      rationale: "The rejected chair would improperly return to the room.",
    });
    expect(() => validateRoomCompositionPlan(plan, input()))
      .toThrow(/ineligible object/i);
  });

  it.each([
    "plant", "art", "books", "ceramic", "basket", "textile",
    "small_lighting", "desk_accessory", "floating_shelf", "generic_soft_seating",
  ] as const)("supports the approved %s designer filler category", (category) => {
    const plan = validPlan();
    plan.stylingStrategy.designerFillers[0].category = category;
    plan.stylingStrategy.designerFillers[0].purpose =
      `provide one sculptural ${category.replace(/_/g, " ")} for vertical balance`;
    plan.visualAssignments.find((entry) => entry.objectId === "designer-filler:1")!
      .compositionRoles = ["support"];
    plan.visualAssignments.find((entry) => entry.objectId === "designer-filler:1")!
      .rationale = "This approved filler supplies restrained secondary support in the background.";
    plan.visualAssignments.find((entry) => entry.objectId === "architecture:paneled feature wall")!
      .compositionRoles = ["background_anchor", "vertical_balance"];
    plan.compositionNeeds.verticalBalance.evidenceObjectIds = [
      "architecture:paneled feature wall",
    ];
    expect(() => validateRoomCompositionPlan(plan, input())).not.toThrow();
  });

  it("never converts a spatial constraint into a designer filler", () => {
    const plan = validPlan();
    plan.stylingStrategy.designerFillers[0] = {
      category: "rug",
      purpose: "Preserve open floor and circulation",
      placement: "leave the doorway clear",
      visualPriority: "low",
      shoppable: false,
      state: "assigned",
    };
    expect(() => validateRoomCompositionPlan(plan, input()))
      .toThrow(/spatial constraints cannot become designer fillers/i);
  });

  it.each(["exact", "functional"])(
    "supports the %s preservation mode",
    (mode) => {
      const preservationRequirements = buildPreservationRequirements(analysis()).map((entry) =>
        entry.item === "desktop monitor" ? { ...entry, mode } : entry) as
        RoomCompositionPlannerInput["preservationRequirements"];
      const plan = validPlan();
      plan.preservedItems.find((entry) => entry.item === "desktop monitor")!.mode =
        mode as "exact" | "functional";
      expect(validateRoomCompositionPlan(plan, {
        ...input(),
        layoutPlan: layout(),
        preservationRequirements,
      }).preservedItems).toContainEqual({ item: "desktop monitor", mode });
    },
  );

  it("excludes optional objects from eligibility and rejects them if returned", () => {
    const plannerInput = {
      ...input(),
      preservationRequirements: [
        ...input().preservationRequirements,
        { item: "small drawer unit", mode: "optional" as const },
      ],
    };
    expect(validateRoomCompositionPlan(validPlan(), plannerInput).preservedItems)
      .not.toContainEqual(expect.objectContaining({ item: "small drawer unit" }));
    const plan = validPlan();
    plan.preservedItems.push({ item: "small drawer unit", mode: "optional" });
    expect(() => validateRoomCompositionPlan(plan, plannerInput))
      .toThrow(/contradicts preservation requirements/i);
  });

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

  it("rejects hierarchy objects that are not authorized by catalog, preservation, fillers, or architecture", () => {
    const plan = validPlan();
    plan.visualAssignments.push({
      objectId: "preserved:marble pedestal",
      layer: "foreground",
      compositionRoles: ["grounding"],
      rationale: "An unauthorized pedestal would falsely ground the foreground.",
    });
    expect(() => validateRoomCompositionPlan(plan, input()))
      .toThrow(/ineligible object/i);
  });

  it("rejects ungrounded material and practical-lighting targets", () => {
    const plan = validPlan();
    plan.materialStrategy.materialApplications[0].targetObjectIds = [
      "preserved:new marble pedestal",
    ];
    expect(() => validateRoomCompositionPlan(plan, input())).toThrow(/material target/i);
    plan.materialStrategy.materialApplications[0].targetObjectIds = ["catalog:desk-1"];
    plan.lightingStrategy.practicalLighting[0].sourceObjectId = "preserved:new ceiling chandelier";
    expect(() => validateRoomCompositionPlan(plan, input())).toThrow(/lighting source/i);
  });

  it("derives needs from assignments and rejects malformed analysis-prose material targets", () => {
    const plan = validPlan();
    plan.compositionNeeds.softness = {
      status: "unresolved",
      evidenceObjectIds: ["designer-filler:2"],
    };
    expect(validateRoomCompositionPlan(plan, input()).compositionNeeds.softness)
      .toEqual({
        status: "resolved",
        evidenceObjectIds: ["designer-filler:2"],
      });
    plan.compositionNeeds.softness = {
      status: "resolved",
      evidenceObjectIds: ["designer-filler:2"],
    };
    plan.materialStrategy.materialApplications[0].targetObjectIds = [
      "architecture:paneled feature wall",
    ];
    expect(() => validateRoomCompositionPlan(plan, input())).toThrow(/eligible movable object/i);
  });

  it("keeps the preserved workstation function visually ahead of a supporting catalog product", () => {
    const validated = validateRoomCompositionPlan(validPlan(), input());
    expect(validated.heroElement).toBe("wood desk");
    expect(validated.visualAssignments.find((entry) =>
      entry.objectId === "preserved:wood desk")).toMatchObject({
        layer: "midground",
        compositionRoles: ["hero"],
      });
    expect(validated.visualAssignments.find((entry) =>
      entry.objectId === "catalog:desk-1")).toMatchObject({
        layer: "background",
        compositionRoles: ["background_anchor", "support"],
      });
  });

  it("builds one canonical registry with IDs, labels, kinds, and requirements", () => {
    const plan = validPlan();
    const registry = buildCompositionObjectRegistry(
      input(),
      input().preservationRequirements,
      plan.stylingStrategy.designerFillers,
    );
    expect(registry).toEqual(expect.arrayContaining([
      {
        objectId: "preserved:wood desk",
        label: "wood desk",
        kind: "preserved",
        assignmentRequirement: "required",
      },
      {
        objectId: "catalog:desk-1",
        label: "Oak Work Desk",
        kind: "catalog",
        assignmentRequirement: "required",
      },
      expect.objectContaining({
        objectId: "designer-filler:2",
        kind: "filler",
      }),
    ]));
  });

  it("reports all correctable assignment and evidence gaps together", () => {
    const plan = validPlan();
    plan.visualAssignments = plan.visualAssignments
      .filter((entry) =>
        entry.objectId !== "catalog:desk-1" &&
        entry.objectId !== "designer-filler:2")
      .map((entry) => entry.objectId === "designer-filler:1"
        ? { ...entry, compositionRoles: ["support"] }
        : entry);
    let message = "";
    try {
      validateRoomCompositionPlan(plan, input());
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("catalog:desk-1");
    expect(message).toContain("Assigned filler \"designer-filler:2\"");
    expect(message).toContain("foregroundGrounding");
    expect(message).toContain("verticalBalance");
  });

  it("requires each precise validated spatial constraint in negative-space instructions", () => {
    const plan = validPlan();
    plan.stylingStrategy.negativeSpaceInstructions = ["Keep the room open"];
    expect(() => validateRoomCompositionPlan(plan, input()))
      .toThrow(/must preserve validated constraint/i);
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

  it("keeps discarded fillers out of derived focal moments and renderer requirements", () => {
    const plan = validPlan();
    plan.stylingStrategy.designerFillers.push({
      category: "ceramic",
      purpose: "add a small pale ceramic accent",
      placement: "on the console",
      visualPriority: "low",
      shoppable: false,
      state: "discarded",
    });
    plan.stylingStrategy.focalMoments.push("Make the pale ceramic the focal point");
    const validated = validateRoomCompositionPlan(plan, input());
    expect(validated.stylingStrategy.focalMoments).not.toContain(
      "Make the pale ceramic the focal point",
    );
    expect(compositionPlanRequirements(validated, input().requirements))
      .not.toEqual(expect.arrayContaining([
        expect.objectContaining({ id: "designer-filler:4" }),
      ]));
  });

  it("maps current must-keep functional items without requiring exact identity", () => {
    expect(buildPreservationRequirements(analysis())).toEqual([
      { item: "desktop monitor", mode: "functional" },
      { item: "task chair", mode: "functional" },
      { item: "laptop", mode: "functional" },
      { item: "wood desk", mode: "functional" },
    ]);
  });

  /*
  describe("removed legacy free-form planner contract", () => {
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

  it("removes omitted optional objects from planner context", async () => {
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
    await planRoomComposition({
      ...input(),
      preservationRequirements: [
        ...input().preservationRequirements,
        { item: "small drawer unit", mode: "optional" },
      ],
    }, { info: vi.fn() });
    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(request.input.prompt).not.toContain("small drawer unit");
  });

  it("uses one bounded repair pass with the validator error and eligible-object set", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
    const invalid = structuredClone(validPlan());
    invalid.preservedItems.find((entry) => entry.item === "desktop monitor")!.mode = "exact";
    const response = (id: string, plan: RoomCompositionPlan) =>
      new Response(JSON.stringify({
        id,
        status: "succeeded",
        model: "meta/llama-4-scout-instruct",
        output: [JSON.stringify(plan)],
      }), { status: 201 });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response("initial-composition", invalid))
      .mockResolvedValueOnce(response("repaired-composition", validPlan()));
    vi.stubGlobal("fetch", fetchMock);

    const result = await planRoomComposition(input(), { info: vi.fn() });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      repairUsed: true,
      initialValidatorError: expect.stringMatching(/contradicts preservation requirements/i),
      plan: { heroElement: "wood desk" },
    });
    const repairRequest = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(repairRequest.input.prompt).toContain("bounded repair");
    expect(repairRequest.input.prompt).toContain("ELIGIBLE OBJECTS");
    expect(repairRequest.input.prompt).toContain("contradicts preservation requirements");
  });

  it("normalizes a known lighting-role alias out of visual assignments only", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
    const aliased = structuredClone(validPlan());
    const legacy = aliased as unknown as Record<string, unknown>;
    delete legacy.heroObjectId;
    legacy.heroElement = "preserved:wood desk";
    const material = (
      (legacy.materialStrategy as Record<string, unknown>).materialApplications as
        Array<Record<string, unknown>>
    )[0];
    delete material.targetObjectIds;
    material.target = "catalog:desk-1";
    aliased.visualAssignments.find((entry) =>
      entry.objectId === "designer-filler:3")!.compositionRoles =
        ["practicalLighting" as never];
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "composition-prediction",
      status: "succeeded",
      model: "meta/llama-4-scout-instruct",
      output: [JSON.stringify(aliased)],
    }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await planRoomComposition(input(), { info: vi.fn() });

    expect(result.plan.visualAssignments.find((entry) =>
      entry.objectId === "designer-filler:3")?.compositionRoles).toEqual(["support"]);
    expect(result.plan).toMatchObject({
      heroObjectId: "preserved:wood desk",
      heroElement: "wood desk",
    });
    expect(result.plan.materialStrategy.materialApplications[0]).toMatchObject({
      targetObjectIds: ["catalog:desk-1"],
      target: "Oak Work Desk",
    });
    expect(result.plan.lightingStrategy.practicalLighting[0]).toMatchObject({
      sourceObjectId: "designer-filler:3",
      source: "small_lighting: provide a compact task lamp",
    });
    expect(result.deterministicNormalizations).toContain(
      "removed lighting-only role alias from designer-filler:3",
    );
    expect(result.deterministicNormalizations).toContain(
      "normalized heroElement to wood desk",
    );
    expect(result.deterministicNormalizations).toContain(
      "normalized material target to catalog:desk-1",
    );
  });

  it("detects an unchanged invalid repair payload", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "managed-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://managed.example.test");
    const invalid = structuredClone(validPlan());
    invalid.visualAssignments = invalid.visualAssignments.filter(
      (entry) => entry.objectId !== "catalog:desk-1",
    );
    const response = () => new Response(JSON.stringify({
      id: "composition-prediction",
      status: "succeeded",
      model: "meta/llama-4-scout-instruct",
      output: [JSON.stringify(invalid)],
    }), { status: 201 });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response());
    vi.stubGlobal("fetch", fetchMock);

    await expect(planRoomComposition(input(), { info: vi.fn() }))
      .rejects.toThrow(/unchanged invalid payload/i);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not normalize a near-match display label", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
    const nearMatch = structuredClone(validPlan()) as unknown as Record<string, unknown>;
    delete nearMatch.heroObjectId;
    nearMatch.heroElement = "Wood Desk";
    const response = (plan: unknown) => new Response(JSON.stringify({
      id: "composition-prediction",
      status: "succeeded",
      model: "meta/llama-4-scout-instruct",
      output: [JSON.stringify(plan)],
    }), { status: 201 });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(nearMatch))
      .mockResolvedValueOnce(response(validPlan()));
    vi.stubGlobal("fetch", fetchMock);

    const result = await planRoomComposition(input(), { info: vi.fn() });

    expect(result.repairUsed).toBe(true);
    expect(result.initialPlanRaw).toContain('"heroElement":"Wood Desk"');
    expect(result.deterministicNormalizations ?? [])
      .not.toContain("normalized heroElement to wood desk");
  });

  it("derives a stale display label from an exact canonical hero ID without repair", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
    const stale = structuredClone(validPlan());
    stale.heroElement = "stale workstation display text";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "composition-prediction",
      status: "succeeded",
      model: "meta/llama-4-scout-instruct",
      output: [JSON.stringify(stale)],
    }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await planRoomComposition(input(), { info: vi.fn() });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.repairUsed).toBe(false);
    expect(result.plan).toMatchObject({
      heroObjectId: "preserved:wood desk",
      heroElement: "wood desk",
    });
    expect(result.deterministicNormalizations).toContain(
      "normalized heroElement to wood desk",
    );
  });

  it("uses a schema-in-prompt JSON fallback request accepted by the managed endpoint", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "managed-test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://managed.example.test");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(validPlan()) } }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await planRoomComposition(input(), { info: vi.fn() });

    expect(result.plannerProvider).toBe("managed");
    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(request.response_format).toEqual({ type: "json_object" });
    expect(request).not.toHaveProperty("temperature");
    expect(request.messages[1].content).toContain('"visualAssignments"');
    expect(request.messages[1].content).toContain('"sourceObjectId"');
  });
  */

  const decisions = (): CompositionDesignDecisions => ({
    heroObjectId: "preserved:wood desk",
    transformationOpportunity: "high",
    transformationRationale:
      "The functional workstation is visually sparse and needs selective layering without architectural change.",
    styleRiskSignals: [{
      source: "architecture",
      risk: "rustic",
      strength: "strong",
      rationale: "The paneled wall carries a strong rustic cue.",
    }, {
      source: "preserved_furniture",
      risk: "traditional",
      strength: "moderate",
      rationale: "The existing workstation has traditional detailing.",
    }],
    styleResponse: {
      forms: "clean-lined contemporary forms with restrained asymmetry",
      artDirection: "large-scale abstract tonal art",
      textileDirection: "tailored low-pile wool with quiet texture",
      objectDirection: "sparse sculptural ceramic objects",
      greeneryDirection: "sculptural organic greenery",
    },
    foregroundStrategy: "rug_grounding",
    verticalBalanceStrategy: "plant",
    wallBalanceStrategy: "existing_architecture",
    softnessStrategy: "rug",
    materialIntent: {
      dominantWoodRelationship: "warm oak",
      textileIntent: "low-pile wool",
      groundingMaterialIntent: "charcoal wool",
    },
    lightingIntent: {
      useExistingDeskLamp: false,
      addSmallLighting: true,
      exposureIntent: "warm balanced exposure",
      shadowIntent: "soft dimensional shadows",
    },
    stylingIntensity: "restrained",
    supportingLayerNeeded: true,
    supportingLayerRationale: "The large rug and plant need smaller surface accents to connect the composition.",
    supportingInterventions: [{
      category: "ceramic",
      purpose: "connect the large gestures with a low sculptural accent",
      scaleClass: "small",
    }, {
      category: "books",
      purpose: "add one restrained medium-small horizontal layer",
      scaleClass: "small",
    }],
    functionalClutterRefinements: [
      "present workstation cables neatly without implying impossible cable-free equipment",
      "keep technology visually quiet while preserving full function",
    ],
    rationale: "A warm oak workstation is grounded with restrained wool and a vertical plant.",
  });

  it("asks Scout for decision schema only, then deterministically derives the plan", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    const fetchMock = vi.fn().mockImplementation(() => new Response(JSON.stringify({
      id: "composition-prediction", status: "succeeded",
      output: [JSON.stringify(decisions())],
    }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await planRoomComposition(input(), { info: vi.fn() });
    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(request.input.prompt).toContain("CompositionDesignDecisions");
    expect(request.input.prompt).not.toContain('"visualAssignments"');
    expect(request.input.prompt).not.toContain('"sourceObjectId"');
    expect(request.input.prompt).toContain("technically present");
    expect(request.input.prompt).toContain("design-quality sufficient");
    expect(request.input.prompt).toContain("restrained means selective objects in a fully layered and complete composition");
    expect(request.input.prompt).toContain("Do not default to traditional landscapes");
    expect(request.input.prompt).toContain('"transformationOpportunity"');
    expect(request.input.prompt).toContain('"styleRiskSignals"');
    expect(request.input.prompt).toContain('"styleResponse"');
    expect(request.input.prompt).toContain("requestedStyleSignals");
    expect(request.input.prompt).toContain("never alter, suppress, demote, or reject product fidelity");
    expect(result.designDecisions).toMatchObject({
      transformationOpportunity: "high",
      transformationRationale: expect.stringMatching(/visually sparse/i),
      styleRiskSignals: expect.arrayContaining([
        expect.objectContaining({ risk: "rustic", strength: "strong" }),
      ]),
    });
    expect(result.plan.heroObjectId).toBe("preserved:wood desk");
    expect(result.rawDesignDecisions).toBe(JSON.stringify(decisions()));
    expect(result.plan.stylingStrategy.designerFillers.map((filler) => filler.id))
      .toEqual(expect.arrayContaining(["rug-1", "plant-1", "small-lighting-1"]));
    expect(result.plan.compositionNeeds.foregroundGrounding.status).toBe("resolved");
    expect(result.plan.materialStrategy.materialApplications[0].targetObjectIds).toContain("preserved:wood desk");
    expect(result.plan.lightingStrategy.practicalLighting[0].sourceObjectId)
      .toBe("designer-filler:small-lighting-1");
  });

  it("keeps an Everett console as a background support rather than hero", () => {
    const plannerInput = input();
    plannerInput.selectedProducts = [{
      id: "everett", name: "Everett Console Table", category: "console", shoppable: true,
    }];
    plannerInput.layoutPlan = {
      ...plannerInput.layoutPlan,
      placements: plannerInput.layoutPlan.placements.map((placement) => ({
        ...placement, productId: "everett", productName: "Everett Console Table",
      })),
    };
    const plan = assembleRoomCompositionPlan(plannerInput, decisions());
    expect(plan.visualAssignments.find((entry) => entry.objectId === "catalog:everett"))
      .toMatchObject({ layer: "background", compositionRoles: ["background_anchor", "support"] });
    expect(plan.heroObjectId).toBe("preserved:wood desk");
  });

  it("retries malformed decisions once, without plan repair prompting", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Response(JSON.stringify({
        id: "bad", status: "succeeded", output: [JSON.stringify({ heroObjectId: "invented" })],
      }), { status: 201 }))
      .mockImplementationOnce(() => new Response(JSON.stringify({
        id: "good", status: "succeeded", output: [JSON.stringify(decisions())],
      }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await planRoomComposition(input(), { info: vi.fn() });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.repairUsed).toBe(true);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body)).input.prompt)
      .not.toContain("bounded repair");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body)).input.prompt)
      .toContain("PREVIOUS DECISION JSON WAS INVALID");
  });

  it("requires transformation opportunity and rejects an empty optional rationale", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    const missingOpportunity = { ...decisions() } as Partial<CompositionDesignDecisions>;
    delete missingOpportunity.transformationOpportunity;
    const emptyRationale = { ...decisions(), transformationRationale: "   " };
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Response(JSON.stringify({
        id: "missing", status: "succeeded", output: [JSON.stringify(missingOpportunity)],
      }), { status: 201 }))
      .mockImplementationOnce(() => new Response(JSON.stringify({
        id: "empty", status: "succeeded", output: [JSON.stringify(emptyRationale)],
      }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(planRoomComposition(input(), { info: vi.fn() }))
      .rejects.toThrow(/transformationRationale must be a non-empty string/i);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("requires strict non-empty weighted style-risk reasoning", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    const missing = { ...decisions() } as Partial<CompositionDesignDecisions>;
    delete missing.styleRiskSignals;
    const empty = {
      ...decisions(),
      styleRiskSignals: [{ source: "architecture", risk: "rustic", strength: "strong", rationale: "   " }],
    };
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Response(JSON.stringify({
        id: "missing", status: "succeeded", output: [JSON.stringify(missing)],
      }), { status: 201 }))
      .mockImplementationOnce(() => new Response(JSON.stringify({
        id: "empty", status: "succeeded", output: [JSON.stringify(empty)],
      }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(planRoomComposition(input(), { info: vi.fn() }))
      .rejects.toThrow(/styleRiskSignals\[0\]\.rationale must be a non-empty string/i);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("makes deterministic Earthy Modern fillers explain style signal and counterbalance", () => {
    const plan = assembleRoomCompositionPlan(input(), decisions());

    expect(plan.stylingStrategy.styleRiskSignals).toEqual(decisions().styleRiskSignals);
    expect(plan.stylingStrategy.styleResponse).toEqual(decisions().styleResponse);
    expect(plan.stylingStrategy.designerFillers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        category: "rug",
        styleSignal: expect.stringMatching(/natural wool rug with subtle woven texture/i),
        counterbalanceRole: expect.stringMatching(/rustic.*traditional/i),
      }),
      expect.objectContaining({
        category: "plant",
        styleSignal: expect.stringMatching(/tall.*loose-branched.*stoneware/i),
      }),
      expect.objectContaining({
        category: "small_lighting",
        styleSignal: expect.stringMatching(/sculptural.*light/i),
        renderExpectation: "required_visible",
      }),
    ]));
  });

  it("honors intentionally unnecessary needs without inventing fillers", () => {
    const noExtras: CompositionDesignDecisions = {
      ...decisions(),
      foregroundStrategy: "none_needed",
      verticalBalanceStrategy: "existing_architecture",
      wallBalanceStrategy: "existing_architecture",
      softnessStrategy: "none_needed",
      supportingLayerNeeded: false,
      supportingLayerRationale: "Existing architecture and deliberate negative space are already resolved.",
      supportingInterventions: [],
      lightingIntent: {
        useExistingDeskLamp: false,
        addSmallLighting: false,
        exposureIntent: "balanced natural exposure",
        shadowIntent: "soft dimensional shadows",
      },
    };

    const plan = assembleRoomCompositionPlan(input(), noExtras);

    expect(plan.stylingStrategy.designerFillers).toEqual([]);
    expect(plan.compositionNeeds.foregroundGrounding.status).toBe("not_needed");
    expect(plan.compositionNeeds.practicalLighting.status).toBe("not_needed");
    expect(plan.compositionNeeds.softness.status).toBe("not_needed");
    expect(plan.compositionNeeds.verticalBalance.status).toBe("resolved");
  });

  it("uses an existing desk lamp only when selected by the decisions", () => {
    const plannerInput = input();
    plannerInput.preservationRequirements = [
      ...plannerInput.preservationRequirements,
      { item: "desk lamp", mode: "functional" },
    ];
    const withExistingLamp: CompositionDesignDecisions = {
      ...decisions(),
      lightingIntent: {
        useExistingDeskLamp: true,
        addSmallLighting: false,
        exposureIntent: "balanced work-surface exposure",
        shadowIntent: "soft dimensional shadows",
      },
    };

    const plan = assembleRoomCompositionPlan(plannerInput, withExistingLamp);

    expect(plan.stylingStrategy.designerFillers.some((filler) =>
      filler.id === "small-lighting-1")).toBe(false);
    expect(plan.lightingStrategy.practicalLighting).toEqual([
      expect.objectContaining({ sourceObjectId: "preserved:desk lamp" }),
    ]);
  });

  it("does not retry Scout when deterministic assembly exposes a policy bug", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-key");
    const sparseInput = input();
    sparseInput.selectedProducts = [];
    sparseInput.layoutPlan = { ...sparseInput.layoutPlan, placements: [] };
    sparseInput.preservationRequirements = [
      { item: "wood desk", mode: "functional" },
    ];
    const sparseDecisions: CompositionDesignDecisions = {
      ...decisions(),
      foregroundStrategy: "none_needed",
      verticalBalanceStrategy: "none_needed",
      wallBalanceStrategy: "none_needed",
      softnessStrategy: "none_needed",
      supportingLayerNeeded: false,
      supportingLayerRationale: "No eligible surface or supporting role is available.",
      supportingInterventions: [],
      lightingIntent: {
        useExistingDeskLamp: false,
        addSmallLighting: false,
        exposureIntent: "balanced natural exposure",
        shadowIntent: "soft dimensional shadows",
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "composition-prediction",
      status: "succeeded",
      output: [JSON.stringify(sparseDecisions)],
    }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(planRoomComposition(sparseInput, { info: vi.fn() }))
      .rejects.toThrow(/material repetition/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("safely resolves infeasible existing-foreground and console strategies", () => {
    const plannerInput = input();
    plannerInput.preservationRequirements =
      plannerInput.preservationRequirements.filter((entry) =>
        !/\bchair\b/i.test(entry.item));
    const infeasible: CompositionDesignDecisions = {
      ...decisions(),
      foregroundStrategy: "existing_foreground",
      softnessStrategy: "existing_softness",
      verticalBalanceStrategy: "existing_architecture",
      wallBalanceStrategy: "console_styling",
      lightingIntent: {
        useExistingDeskLamp: false,
        addSmallLighting: false,
        exposureIntent: "balanced natural exposure",
        shadowIntent: "soft dimensional shadows",
      },
    };

    const plan = assembleRoomCompositionPlan(plannerInput, infeasible);

    expect(plan.compositionNeeds.foregroundGrounding.status).toBe("resolved");
    expect(plan.compositionNeeds.softness.status).toBe("resolved");
    expect(plan.compositionNeeds.wallBalance.status).toBe("resolved");
    expect(plan.visualAssignments).toContainEqual(expect.objectContaining({
      objectId: "architecture:paneled feature wall",
      layer: "background",
      compositionRoles: expect.arrayContaining(["background_anchor"]),
    }));
  });

  it("resolves a midground task chair to a safe foreground rug without changing the chair layer", () => {
    const selected = {
      ...decisions(),
      foregroundStrategy: "existing_foreground" as const,
      softnessStrategy: "existing_softness" as const,
    };

    const resolution = resolveCompositionStrategies(input(), selected);
    const plan = assembleRoomCompositionPlan(input(), selected);

    expect(resolution.records).toEqual(expect.arrayContaining([
      {
        strategy: "foregroundStrategy",
        original: "existing_foreground",
        resolved: "rug_grounding",
        reason: "no compatible existing foreground grounding evidence",
      },
      {
        strategy: "softnessStrategy",
        original: "existing_softness",
        resolved: "rug",
        reason: "no explicit eligible existing softness evidence",
      },
    ]));
    expect(plan.stylingStrategy.designerFillers).toContainEqual(
      expect.objectContaining({ id: "rug-1", category: "rug" }),
    );
    expect(plan.visualAssignments).toContainEqual(expect.objectContaining({
      objectId: "designer-filler:rug-1",
      layer: "foreground",
      compositionRoles: expect.arrayContaining(["grounding", "softness"]),
    }));
    expect(plan.visualAssignments).toContainEqual(expect.objectContaining({
      objectId: "preserved:task chair",
      layer: "midground",
      compositionRoles: ["support"],
    }));
  });

  it("uses a genuinely existing foreground rug without creating a filler", () => {
    const plannerInput = input();
    plannerInput.preservationRequirements = [
      ...plannerInput.preservationRequirements,
      { item: "existing area rug", mode: "exact" },
    ];
    plannerInput.roomAnalysis = {
      ...plannerInput.roomAnalysis,
      existingFurnishings: [
        ...plannerInput.roomAnalysis.existingFurnishings,
        "foreground existing area rug",
      ],
    };
    const selected: CompositionDesignDecisions = {
      ...decisions(),
      foregroundStrategy: "existing_foreground",
      softnessStrategy: "existing_softness",
    };

    const resolution = resolveCompositionStrategies(plannerInput, selected);
    const plan = assembleRoomCompositionPlan(plannerInput, selected);

    expect(resolution.records).toEqual([]);
    expect(plan.stylingStrategy.designerFillers.some((filler) =>
      filler.id === "rug-1")).toBe(false);
    expect(plan.visualAssignments).toContainEqual(expect.objectContaining({
      objectId: "preserved:existing area rug",
      layer: "foreground",
      compositionRoles: expect.arrayContaining(["grounding", "softness"]),
    }));
  });

  it("resolves infeasible existing architecture from validated spatial truth", () => {
    const plannerInput = input();
    plannerInput.roomAnalysis = {
      ...plannerInput.roomAnalysis,
      focalWall: { wallId: "different-wall", rationale: "plain painted wall" },
      fixedElements: {
        ...plannerInput.roomAnalysis.fixedElements,
        trimAndMillwork: "simple baseboard",
        permanentFeatures: [],
      },
    };
    const selected: CompositionDesignDecisions = {
      ...decisions(),
      verticalBalanceStrategy: "existing_architecture",
      wallBalanceStrategy: "existing_architecture",
    };

    const resolution = resolveCompositionStrategies(plannerInput, selected);
    const plan = assembleRoomCompositionPlan(plannerInput, selected);

    expect(resolution.records).toEqual(expect.arrayContaining([
      expect.objectContaining({
        strategy: "verticalBalanceStrategy",
        resolved: "art",
      }),
      expect.objectContaining({
        strategy: "wallBalanceStrategy",
        resolved: "art",
      }),
    ]));
    expect(plan.visualAssignments.some((assignment) =>
      assignment.objectId.startsWith("architecture:"))).toBe(false);
    expect(plan.stylingStrategy.designerFillers).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: "art" }),
    ]));
  });
});