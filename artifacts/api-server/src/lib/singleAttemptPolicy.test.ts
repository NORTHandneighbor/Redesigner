import { describe, expect, it, vi } from "vitest";
import type { CatalogPromptItem, PipelineLogger } from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import {
  isSingleAttemptJob,
} from "./singleAttemptPolicy.js";
import {
  V2InitialValidationFailedError,
  validateAndCorrectV2Plan,
} from "./designDirectorGuardrailV2.js";

const analysis: RoomAnalysis = {
  version: 1,
  observedRoomType: "home office",
  shape: "rectangular",
  proportions: "balanced",
  estimatedFloorAreaSqFt: 120,
  estimatedCeilingHeightFt: 10,
  confidence: "high",
  fixedElements: {
    flooring: {
      material: "carpet",
      tone: "warm",
      value: "mid",
      description: "warm low-pile carpet",
    },
    wallFinish: { color: "white", value: "light", undertone: "warm" },
    trimAndMillwork: "painted trim",
    builtIns: [],
    permanentFeatures: [],
  },
  naturalLight: { direction: "left", strength: "moderate", quality: "neutral" },
  openings: { windows: [], doors: [] },
  focalWall: { wallId: "back-wall", rationale: "Main wall" },
  circulationPaths: [],
  existingFurnishings: [],
  functionCriticalItems: [],
  constraints: [],
  capacity: { recommendedPieceCount: { min: 0, max: 3 }, rationale: "Compact office" },
};

const candidate: CatalogPromptItem = {
  id: "product-1",
  name: "Woven Chandelier",
  category: "lamp",
  widthIn: 24,
  depthIn: 24,
  heightIn: 18,
  imageUrls: ["https://example.com/product-1.jpg"],
  primaryReferenceImage: {
    url: "https://example.com/product-1.jpg",
    score: 1,
    reasons: [],
  },
};

const plan: DesignDirectorPlan = {
  roomType: "home office",
  designIntent: "Create a complete office.",
  functionalRequirements: ["Maintain an ergonomic workstation."],
  transformationLevel: "moderate",
  catalogSelections: [{
    productId: "product-1",
    role: "storage",
    placementIntent: "Place against the back wall.",
    designPurpose: "Provide closed storage.",
  }],
  catalogDecisions: [{
    productId: "product-1",
    decision: "selected",
    rationale: "It provides useful storage.",
  }],
  supportingDesign: [],
  exactExistingObjectsToKeep: [],
  redesignExisting: [],
  designMoves: [{ instruction: "Use quiet asymmetry.", priority: "primary" }],
  materialDirection: "Warm wood.",
  lightingDirection: "Retain task lighting.",
  stylingDirection: "Keep styling edited.",
  wholeRoomAssessment: {
    status: "resolved",
    rationale: "All zones are addressed.",
    compositionAssessment: "The room is intentionally composed.",
  },
};

describe("single-attempt execution policy", () => {
  it("recognizes policy jobs without classifying ordinary jobs as single-attempt", () => {
    expect(isSingleAttemptJob({
      id: "single-attempt-job",
      candidateSnapshot: {
        executionPolicy: {
          mode: "single-attempt",
          automaticRetries: false,
          sourceJobId: "source-job",
        },
      },
    })).toBe(true);

    expect(isSingleAttemptJob({
      id: "ordinary-job",
      candidateSnapshot: {},
    })).toBe(false);
  });

  it("rejects initial conflicts without correction and retains those conflicts", async () => {
    const correctPlan = vi.fn();
    const providerInput = {
      sourceImageUrl: "https://example.com/room.jpg",
      roomAnalysis: analysis,
      roomType: "home-office",
      eligibleCatalogCandidates: [candidate],
    };

    let thrown: unknown;
    try {
      await validateAndCorrectV2Plan({
        plan,
        roomAnalysis: analysis,
        eligibleCatalogCandidates: [candidate],
        catalogRecords: [{
          id: "product-1",
          name: candidate.name,
          category: candidate.category,
          widthIn: 24,
          depthIn: 24,
          heightIn: 18,
          referenceImageAvailable: true,
          available: true,
        }],
      }, providerInput, { id: "test-corrector", correctPlan }, {
        info: vi.fn(),
      } as PipelineLogger, { allowCorrection: false });
    } catch (error) {
      thrown = error;
    }

    expect(correctPlan).not.toHaveBeenCalled();
    expect(thrown).toBeInstanceOf(V2InitialValidationFailedError);
    expect(thrown).toHaveProperty("code", "V2_INITIAL_VALIDATION_FAILED");
    expect((thrown as V2InitialValidationFailedError).initialConflicts)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "V2_UNSUPPORTED_INSTALLATION" }),
      ]));
  });
});