import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildDesignDirectorV2Prompt,
  buildDesignDirectorV2UserContent,
  OpenAiDesignDirectorV2Provider,
  OPENAI_DESIGN_DIRECTOR_V2_MODEL,
  V2_PRINCIPLE_FIRST_RECALIBRATION_GUIDANCE,
} from "./designDirectorProviderV2.js";
import {
  authoritativeSourceLabels,
  buildDesignDirectorV2CorrectionPrompt,
  preserveApprovedDesignDirection,
} from "./designDirectorCorrectionV2.js";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
} from "./designDirectorValidationV2.js";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import type { RoomAnalysis } from "./roomAnalysis.js";

const input = {
  sourceImageUrl: "https://example.com/room.jpg",
  roomType: "home-office",
  customerRequest: "Make this a finished working office.",
  moodId: "warm-collected",
  roomAnalysis: {
    observedRoomType: "home-office",
    architecture: { summary: "Paneled back wall" },
    openings: { windows: [], doors: [] },
    circulationPaths: ["Keep center open"],
    existingFurnishings: [{ item: "desk" }, { item: "task chair" }],
    functionCriticalItems: ["desk", "task chair"],
  } as never,
  eligibleCatalogCandidates: [{
    id: "catalog-console",
    name: "Everett Console",
    category: "table",
    widthIn: 71,
    depthIn: 16,
    heightIn: 32,
    notes: "Warm wood",
    imageUrls: ["https://example.com/console.jpg"],
    primaryReferenceImage: {
      url: "https://example.com/console.jpg",
      score: 1,
      reasons: ["primary"],
    },
  }],
};

afterEach(() => vi.unstubAllGlobals());

describe("V2 multimodal Design Director provider", () => {
  it("puts the source and exact catalog references in one multimodal context", () => {
    const prompt = buildDesignDirectorV2Prompt(input);
    const content = buildDesignDirectorV2UserContent(input);
    expect(prompt).toContain("complete visual");
    expect(prompt).toContain("catalog-console");
    expect(prompt).toContain("Existing function may remain");
    expect(prompt).toContain("Design the entire visible room");
    expect(prompt).toContain("supportingDesign");
    expect(prompt).toContain("not its entire category");
    expect(prompt).toContain("compositionAssessment");
    expect(prompt).toContain("visually complete, layered, welcoming");
    expect(prompt).toContain("examples, not requirements");
    expect(prompt).toContain("Do not maximize item count");
    expect(prompt).toContain("Do not preserve an existing finish merely");
    expect(prompt).toContain(V2_PRINCIPLE_FIRST_RECALIBRATION_GUIDANCE);
    expect(prompt).toContain("internally identify approximately 3–5 transferable compositional principles");
    expect(prompt).toContain("not as object or category prescriptions");
    expect(prompt).toContain("DESIGN FUNCTION can be preserved through recalibration");
    expect(prompt).toContain("internal reasoning context only");
    expect(prompt).not.toContain("RoomProgram");
    expect(content).toEqual(expect.arrayContaining([
      expect.objectContaining({
        image_url: expect.objectContaining({ url: input.sourceImageUrl }),
      }),
      expect.objectContaining({
        image_url: expect.objectContaining({ url: "https://example.com/console.jpg" }),
      }),
    ]));
  });

  it("uses an empty-room catalog-only policy without movable-photo anchors", () => {
    const freshInput = {
      ...input,
      freshCatalogFurnishing: true,
      roomAnalysis: {
        observedRoomType: "home-office",
        fixedElements: { permanentFeatures: ["paneled back wall"] },
        openings: { windows: [], doors: [] },
        circulationPaths: ["Keep center open"],
        existingFurnishings: [],
        functionCriticalItems: [],
      } as never,
    };
    const prompt = buildDesignDirectorV2Prompt(freshInput);
    const content = buildDesignDirectorV2UserContent(freshInput);
    expect(prompt).toContain("source photograph is authority for camera pose, framing");
    expect(prompt).toContain("Remove every photographed movable furnishing and decor item");
    expect(prompt).toContain("verified catalog products");
    expect(prompt).toContain("Do not invent products, substitute alternatives");
    expect(prompt).toContain("catalog is the complete furnishing vocabulary");
    expect(prompt).not.toContain("Existing function may remain");
    expect(prompt).not.toContain("non-shoppable supporting furnishings");
    expect(content[0]).toMatchObject({
      text: expect.stringContaining("Remove every movable furnishing"),
    });
    expect(content.at(-1)).toMatchObject({
      text: expect.stringContaining("Add no non-catalog objects"),
    });
  });

  it("preserves approved design functions during the single objective correction", () => {
    const prompt = buildDesignDirectorV2CorrectionPrompt({
      originalPlan: {
        roomType: "home-office",
        designIntent: "Create a layered residential office.",
        functionalRequirements: ["workstation"],
        transformationLevel: "moderate",
        catalogSelections: [],
        catalogDecisions: [],
        supportingDesign: [],
        exactExistingObjectsToKeep: [],
        redesignExisting: [],
        designMoves: [],
        materialDirection: "Warm natural materials.",
        lightingDirection: "Warm plug-in light.",
        stylingDirection: "Edited and residential.",
        negativeDirection: "Avoid unsupported construction.",
        wholeRoomAssessment: {
          status: "resolved",
          rationale: "The room is complete.",
          compositionAssessment: "The composition is layered.",
        },
      },
      conflicts: [],
      providerInput: input,
      remainingEligibleCatalogCandidates: input.eligibleCatalogCandidates,
      permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
    });
    expect(prompt).toContain("Preserve the approved design functions and compositional logic");
    expect(prompt).toContain("first consider whether its scale, placement, proportion");
    expect(prompt).toContain("Do not regress automatically to an under-designed or functionally incomplete solution");
    expect(prompt).not.toContain("sparse workstation-only");
    expect(prompt).toContain("This is the only correction pass");
    expect(prompt).toContain("copy one AUTHORITATIVE SOURCE LABEL verbatim");
    expect(prompt).toContain("approved design direction and must remain unchanged");
  });

  it("keeps correction policy catalog-only and forbids photographed movable keeps", () => {
    const prompt = buildDesignDirectorV2CorrectionPrompt({
      originalPlan: {
        roomType: "home-office",
        designIntent: "Furnish the empty room.",
        functionalRequirements: ["Provide a usable office."],
        transformationLevel: "moderate",
        catalogSelections: [],
        catalogDecisions: [],
        supportingDesign: [],
        exactExistingObjectsToKeep: [],
        redesignExisting: [],
        designMoves: [],
        materialDirection: "Warm natural materials.",
        lightingDirection: "Soft natural light.",
        stylingDirection: "Edited.",
        wholeRoomAssessment: {
          status: "resolved",
          rationale: "Resolved.",
          compositionAssessment: "Complete.",
        },
      },
      conflicts: [],
      providerInput: { ...input, freshCatalogFurnishing: true },
      remainingEligibleCatalogCandidates: input.eligibleCatalogCandidates,
      permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
    });
    expect(prompt).toContain("Remove every photographed movable furnishing and decor item");
    expect(prompt).toContain("Every furnishing and decor item must be an exact remaining catalog product");
    expect(prompt).toContain("supportingDesign must all be empty arrays");
    expect(prompt).not.toContain("supportingDesign remains available");
  });

  it("keeps approved direction immutable while allowing conflict repairs", () => {
    const original: DesignDirectorPlan = {
      roomType: "bedroom",
      designIntent: "A calm Earthy Modern bedroom.",
      functionalRequirements: ["sleeping", "clear circulation"],
      transformationLevel: "substantial",
      catalogSelections: [],
      catalogDecisions: [],
      supportingDesign: [],
      exactExistingObjectsToKeep: [],
      redesignExisting: [],
      designMoves: [{ instruction: "Balance the bed wall.", priority: "primary" as const }],
      materialDirection: "Warm oak and linen.",
      lightingDirection: "Soft warm-neutral light.",
      stylingDirection: "Edited and tactile.",
      negativeDirection: "Avoid farmhouse styling.",
      wholeRoomAssessment: {
        status: "resolved" as const,
        rationale: "Balanced.",
        compositionAssessment: "Complete.",
      },
    };
    const corrected = {
      ...original,
      designIntent: "Changed direction.",
      materialDirection: "Cool chrome.",
      exactExistingObjectsToKeep: [{
        object: "table lamp left",
        reason: "Verified source object.",
      }],
    };
    const merged = preserveApprovedDesignDirection(original, corrected);
    expect(merged.designIntent).toBe(original.designIntent);
    expect(merged.materialDirection).toBe(original.materialDirection);
    expect(merged.exactExistingObjectsToKeep)
      .toEqual(corrected.exactExistingObjectsToKeep);
  });

  it("builds correction source labels from verified room evidence", () => {
    const labels = authoritativeSourceLabels({
      version: 1,
      observedRoomType: "bedroom",
      shape: "rectangular",
      proportions: "balanced",
      estimatedFloorAreaSqFt: 120,
      estimatedCeilingHeightFt: 8,
      confidence: "high",
      fixedElements: {
        flooring: {
          material: "carpet", tone: "neutral", value: "mid",
          description: "light neutral carpet",
        },
        wallFinish: { color: "off-white", value: "light", undertone: "warm" },
        trimAndMillwork: "simple white trim",
        builtIns: [],
        permanentFeatures: ["ceiling-mounted light fixture"],
      },
      openings: { windows: [], doors: [] },
      naturalLight: { direction: "right", strength: "moderate", quality: "neutral" },
      focalWall: { wallId: "back-wall", rationale: "Bed wall" },
      circulationPaths: ["clear foot of bed"],
      existingFurnishings: ["bed", "table lamps"],
      functionCriticalItems: ["bed"],
      constraints: [],
      capacity: {
        recommendedPieceCount: { min: 2, max: 6 },
        rationale: "Compact bedroom.",
      },
      observedObjects: [{
        canonicalType: "tableLamp",
        displayLabel: "table lamp left",
        fixed: false,
        visuallyObserved: true,
        confidence: "high",
      }],
    } satisfies RoomAnalysis);
    expect(labels).toContain("table lamp left");
    expect(labels).toContain("wall finish: off-white");
  });

  it("validates the compact result and logs the required diagnostics", async () => {
    const plan = {
      roomType: "home-office",
      designIntent: "Preserve function and strengthen the open wall.",
      functionalRequirements: ["workstation"],
      transformationLevel: "moderate",
      catalogSelections: [{
        productId: "catalog-console",
        role: "background anchor",
        placementIntent: "Center on the open paneled wall.",
        designPurpose: "Add warmth and useful shallow storage.",
      }],
      catalogDecisions: [{
        productId: "catalog-console",
        decision: "selected",
        rationale: "It materially improves the open wall.",
      }],
      supportingDesign: [{
        item: "woven floor basket with a folded neutral throw",
        placementIntent: "Place beside the desk without narrowing circulation.",
        designPurpose: "Add softness and useful visual weight.",
      }],
      exactExistingObjectsToKeep: [{
        object: "desk",
        reason: "Its scale and warm material already support the design.",
      }],
      redesignExisting: [],
      designMoves: [{
        instruction: "Use restrained art and leave breathing room around the console.",
        priority: "primary",
      }],
      materialDirection: "Warm wood, linen, and honed ceramic.",
      lightingDirection: "Balanced natural light with warm task lighting.",
      stylingDirection: "Edited, collected, and functional.",
      wholeRoomAssessment: {
        status: "resolved",
        rationale: "The full visible room has a coherent composition.",
        compositionAssessment: "The room has intentional hierarchy and breathing room.",
      },
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({
        choices: [{ message: { content: JSON.stringify(plan) } }],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const oldToken = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    const oldBase = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
    process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "test";
    process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = "https://api.example.com";
    const info = vi.fn();
    try {
      const result = await new OpenAiDesignDirectorV2Provider()
        .createPlan(input, { info });
      expect(result.plan.catalogSelections[0]?.productId).toBe("catalog-console");
      const request = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(request.model).toBe(OPENAI_DESIGN_DIRECTOR_V2_MODEL);
      expect(request.messages[1].content).toHaveLength(5);
      expect(info).toHaveBeenCalledWith(expect.objectContaining({
        pipelineVersion: "v2",
        provider: `openai/${OPENAI_DESIGN_DIRECTOR_V2_MODEL}`,
        eligibleCatalogCandidateCount: 1,
        selectedCatalogIds: ["catalog-console"],
        transformationLevel: "moderate",
        designMoveCount: 1,
        rawPlanAfterValidation: plan,
      }), expect.any(String));
    } finally {
      if (oldToken === undefined) delete process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
      else process.env.AI_INTEGRATIONS_OPENAI_API_KEY = oldToken;
      if (oldBase === undefined) delete process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
      else process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = oldBase;
    }
  });
});