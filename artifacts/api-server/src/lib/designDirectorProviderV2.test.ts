import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildDesignDirectorV2Prompt,
  buildDesignDirectorV2UserContent,
  OpenAiDesignDirectorV2Provider,
  OPENAI_DESIGN_DIRECTOR_V2_MODEL,
  V2_PRINCIPLE_FIRST_RECALIBRATION_GUIDANCE,
} from "./designDirectorProviderV2.js";
import {
  buildDesignDirectorV2CorrectionPrompt,
} from "./designDirectorCorrectionV2.js";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
} from "./designDirectorValidationV2.js";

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