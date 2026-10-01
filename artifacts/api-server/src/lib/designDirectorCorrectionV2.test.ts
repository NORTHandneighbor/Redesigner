import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseDesignDirectorV2CorrectionResponse,
  type V2CorrectionRequest,
} from "./designDirectorCorrectionV2.js";
import {
  validateDesignDirectorPlan,
  type DesignDirectorPlan,
} from "./designDirectorPlanV2.js";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
  validateV2DesignDirectorPlan,
  type V2CatalogRecord,
} from "./designDirectorValidationV2.js";
import { validateAndCorrectV2Plan } from "./designDirectorGuardrailV2.js";
import type { PipelineLogger } from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";

const analysis: RoomAnalysis = {
  version: 1,
  observedRoomType: "living-room",
  shape: "rectangular",
  proportions: "balanced",
  estimatedFloorAreaSqFt: 180,
  estimatedCeilingHeightFt: 8,
  confidence: "high",
  fixedElements: {
    flooring: { material: "wood", tone: "warm", value: "mid", description: "oak floor" },
    wallFinish: { color: "white", value: "light", undertone: "warm" },
    trimAndMillwork: "white trim",
    builtIns: [],
    permanentFeatures: ["arched doorway"],
  },
  naturalLight: { direction: "right", strength: "moderate", quality: "neutral" },
  openings: {
    windows: [],
    doors: [{ wallId: "left-wall", normalizedX: 0.1, normalizedWidth: 0.2, swingsInto: true }],
  },
  focalWall: { wallId: "back-wall", rationale: "TV wall" },
  circulationPaths: ["Keep doorway clear"],
  existingFurnishings: ["wall-mounted television"],
  functionCriticalItems: ["television"],
  constraints: ["Preserve architecture"],
  capacity: { recommendedPieceCount: { min: 1, max: 6 }, rationale: "Living room" },
  observedObjects: [{
    canonicalType: "television",
    displayLabel: "wall-mounted television",
    fixed: false,
    visuallyObserved: true,
    confidence: "high",
  }],
};
const plan: DesignDirectorPlan = {
  roomType: "living-room",
  designIntent: "Balance the living room while preserving its architecture.",
  functionalRequirements: ["Maintain television viewing and clear circulation."],
  transformationLevel: "moderate",
  catalogSelections: [],
  catalogDecisions: [],
  supportingDesign: [],
  exactExistingObjectsToKeep: [{
    object: "wall-mounted television",
    reason: "Keep the functional viewing layout.",
  }],
  redesignExisting: [],
  designMoves: [{ instruction: "Balance the seating composition.", priority: "primary" }],
  materialDirection: "Warm wood and linen.",
  lightingDirection: "Retain existing lighting.",
  stylingDirection: "Keep surfaces edited.",
  negativeDirection: "No construction.",
  wholeRoomAssessment: {
    status: "resolved",
    rationale: "All visible zones are addressed.",
    compositionAssessment: "Balanced and functional.",
  },
};
const request: V2CorrectionRequest = {
  originalPlan: plan,
  conflicts: [],
  providerInput: {
    sourceImageUrl: "https://example.invalid/preserved-upload.jpg",
    roomType: "living-room",
    customerRequest: "Balance the living room.",
    moodId: "warm-collected",
    roomAnalysis: analysis,
    eligibleCatalogCandidates: [],
  },
  remainingEligibleCatalogCandidates: [],
  permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
};
const duplicateResponse = () => ({
  ...plan,
  exactExistingObjectsToKeep: [
    plan.exactExistingObjectsToKeep[0],
    { object: " wall-mounted television ", reason: "Retain the same observed television." },
  ],
});
const logger = () => ({ info: vi.fn() }) as unknown as PipelineLogger;
afterEach(() => vi.unstubAllGlobals());

describe("V2 correction response duplicate-preservation regression", () => {
  it("reproduces the recorded parser failure and normalizes only verified preservation labels offline", () => {
    // The failed job's raw response was not retained. Reproduce its recorded
    // exactExistingObjectsToKeep duplicate failure, not a fabricated exact replay.
    const raw = duplicateResponse();
    const before = JSON.stringify({ raw, request });
    const fetch = vi.fn(() => { throw new Error("No provider calls allowed"); });
    vi.stubGlobal("fetch", fetch);
    expect(() => validateDesignDirectorPlan(raw, [], {
      exactExistingObjectLabels: ["wall-mounted television"],
    })).toThrow("DesignDirectorPlan exactExistingObjectsToKeep must not contain duplicates");
    const log = logger();
    const parsed = parseDesignDirectorV2CorrectionResponse(JSON.stringify(raw), request, log);
    expect(parsed).toEqual(plan);
    expect(log.info).toHaveBeenCalledWith(expect.objectContaining({
      removedCount: 1,
      normalization: "duplicate_authoritative_preservation_labels",
    }), expect.any(String));
    expect(validateV2DesignDirectorPlan({
      plan: parsed,
      roomAnalysis: analysis,
      eligibleCatalogCandidates: [],
      catalogRecords: [],
      permissions: request.permissions,
    })).toMatchObject({ status: "valid" });
    expect(JSON.stringify({ raw, request })).toBe(before);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves approved direction and accepts fenced JSON without changing operations", () => {
    const raw = { ...duplicateResponse(), designIntent: "Changed direction." };
    const parsed = parseDesignDirectorV2CorrectionResponse(
      "```json\n" + JSON.stringify(raw) + "\n```", request, logger(),
    );
    expect(parsed.designIntent).toBe(plan.designIntent);
    expect(parsed.designMoves).toEqual(raw.designMoves);
    expect(parsed.catalogSelections).toEqual(raw.catalogSelections);
    expect(parsed.catalogDecisions).toEqual(raw.catalogDecisions);
  });

  it.each([
    { object: "wall-mounted television", reason: "" },
    { object: "wall-mounted television", reason: "x".repeat(751) },
    { object: "wall-mounted television", reason: "Keep.", invented: true },
    { object: "invented fireplace", reason: "Keep." },
    { object: "Wall-mounted television", reason: "Renamed source label." },
  ])("rejects invalid repeated or unsupported entries before normalization: %j", (entry) => {
    expect(() => parseDesignDirectorV2CorrectionResponse(JSON.stringify({
      ...duplicateResponse(),
      exactExistingObjectsToKeep: [plan.exactExistingObjectsToKeep[0], entry],
    }), request, logger())).toThrow();
  });

  it("does not normalize duplicate design actions or keep/redesign contradictions", () => {
    expect(() => parseDesignDirectorV2CorrectionResponse(JSON.stringify({
      ...duplicateResponse(),
      redesignExisting: ["wall-mounted television"],
    }), request, logger())).toThrow(/cannot both keep and redesign/);
    expect(() => parseDesignDirectorV2CorrectionResponse(JSON.stringify({
      ...duplicateResponse(),
      redesignExisting: ["Edit textiles.", "Edit textiles."],
    }), request, logger())).toThrow(/redesignExisting must not contain duplicates/);
  });

  it("still blocks changes to locked architecture after parsing", () => {
    const parsed = parseDesignDirectorV2CorrectionResponse(JSON.stringify({
      ...duplicateResponse(),
      redesignExisting: ["Remove the arched doorway."],
    }), request, logger());
    expect(validateV2DesignDirectorPlan({
      plan: parsed,
      roomAnalysis: analysis,
      eligibleCatalogCandidates: [],
      catalogRecords: [],
      permissions: request.permissions,
    })).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVENTED_ARCHITECTURE" }),
      ]),
    });
  });

  it("does not invent references or substitute products when a selected rug lacks an image", async () => {
    const candidate = { id: "rug-no-reference", name: "Selected rug", category: "rug", imageUrls: [] };
    const catalogRecord: V2CatalogRecord = {
      id: candidate.id, name: candidate.name, category: "rug",
      referenceImageAvailable: false, available: true,
    };
    const productPlan: DesignDirectorPlan = {
      ...duplicateResponse(),
      catalogSelections: [{
        productId: candidate.id, role: "area rug",
        placementIntent: "Center under seating.", designPurpose: "Unify the seating zone.",
      }],
      catalogDecisions: [{
        productId: candidate.id, decision: "selected", rationale: "Unify seating.",
      }],
    };
    const productRequest: V2CorrectionRequest = {
      ...request,
      providerInput: { ...request.providerInput, eligibleCatalogCandidates: [candidate] },
      remainingEligibleCatalogCandidates: [candidate],
    };
    const before = JSON.stringify({ productPlan, candidate, catalogRecord });
    const parsed = parseDesignDirectorV2CorrectionResponse(
      JSON.stringify(productPlan), productRequest, logger(),
    );
    expect(parsed.catalogSelections).toEqual(productPlan.catalogSelections);
    expect(validateV2DesignDirectorPlan({
      plan: parsed, roomAnalysis: analysis,
      eligibleCatalogCandidates: [candidate], catalogRecords: [catalogRecord],
      permissions: request.permissions,
    })).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_MISSING_PRODUCT_REFERENCE", productId: candidate.id }),
      ]),
    });
    // The real guardrail excludes this product before its single correction.
    // Returning it anyway must fail, never silently select another product.
    const correctPlan = vi.fn(async (correctionRequest: V2CorrectionRequest) =>
      parseDesignDirectorV2CorrectionResponse(JSON.stringify(productPlan), correctionRequest, logger()));
    await expect(validateAndCorrectV2Plan({
      plan: { ...productPlan, exactExistingObjectsToKeep: plan.exactExistingObjectsToKeep },
      roomAnalysis: analysis, eligibleCatalogCandidates: [candidate],
      catalogRecords: [catalogRecord], permissions: request.permissions,
    }, productRequest.providerInput, { id: "offline-parser", correctPlan }, logger()))
      .rejects.toMatchObject({ code: "V2_CORRECTION_FAILED" });
    expect(correctPlan).toHaveBeenCalledOnce();
    expect(correctPlan.mock.calls[0][0].remainingEligibleCatalogCandidates).toEqual([]);
    expect(JSON.stringify({ productPlan, candidate, catalogRecord })).toBe(before);
    expect(() => parseDesignDirectorV2CorrectionResponse(JSON.stringify({
      ...productPlan,
      catalogSelections: [...productPlan.catalogSelections, ...productPlan.catalogSelections],
    }), productRequest, logger())).toThrow(/more than once/);
    expect(() => parseDesignDirectorV2CorrectionResponse(JSON.stringify({
      ...productPlan,
      catalogDecisions: [...productPlan.catalogDecisions, ...productPlan.catalogDecisions],
    }), productRequest, logger())).toThrow(/more than once/);
  });
});