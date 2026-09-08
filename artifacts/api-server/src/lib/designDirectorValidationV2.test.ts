import { describe, expect, it, vi } from "vitest";
import type { CatalogPromptItem, PipelineLogger } from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
  validateV2DesignDirectorPlan,
  type V2CatalogRecord,
} from "./designDirectorValidationV2.js";
import {
  V2CorrectionFailedError,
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
    wallFinish: { color: "white and teal", value: "mid", undertone: "warm" },
    trimAndMillwork: "teal paneled focal wall with wood cap",
    builtIns: [],
    permanentFeatures: [],
  },
  naturalLight: { direction: "left", strength: "moderate", quality: "neutral" },
  openings: {
    windows: [],
    doors: [{ wallId: "right-wall", normalizedX: 0.8, normalizedWidth: 0.2, swingsInto: true }],
  },
  focalWall: { wallId: "back-wall", rationale: "Paneled wall" },
  circulationPaths: ["Keep the right-side path clear"],
  existingFurnishings: [
    "substantial dark wood desk",
    "white ergonomic task chair",
    "computer monitor and black monitor arm",
    "printer",
    "small tree print",
  ],
  functionCriticalItems: ["desk", "task chair", "monitor"],
  constraints: ["right-side circulation"],
  capacity: { recommendedPieceCount: { min: 0, max: 3 }, rationale: "Compact office" },
};

const candidate: CatalogPromptItem = {
  id: "product-1",
  name: "Shallow Console",
  category: "table",
  widthIn: 48,
  depthIn: 14,
  heightIn: 30,
  imageUrls: ["https://example.com/product.jpg"],
};
const record: V2CatalogRecord = {
  id: "product-1",
  name: "Shallow Console",
  category: "table",
  widthIn: 48,
  depthIn: 14,
  heightIn: 30,
  referenceImageAvailable: true,
  available: true,
};

function planFor(
  selected = false,
  overrides: Partial<DesignDirectorPlan> = {},
): DesignDirectorPlan {
  return {
    roomType: "home office",
    designIntent: "Create a complete office.",
    functionalRequirements: [
      "Maintain an ergonomic workstation with monitor use and task lighting.",
      "Keep right-side circulation clear.",
    ],
    transformationLevel: "moderate",
    catalogSelections: selected ? [{
      productId: "product-1",
      role: "storage",
      placementIntent: "Place against the back wall.",
      designPurpose: "Provide closed storage.",
    }] : [],
    catalogDecisions: [{
      productId: "product-1",
      decision: selected ? "selected" : "rejected",
      rationale: selected ? "It provides useful storage." : "Negative space is better.",
    }],
    exactExistingObjectsToKeep: [],
    redesignExisting: [],
    designMoves: [{ instruction: "Use quiet asymmetry.", priority: "primary" }],
    materialDirection: "Warm wood.",
    lightingDirection: "Retain task lighting.",
    stylingDirection: "Keep styling edited.",
    wholeRoomAssessment: { status: "resolved", rationale: "All zones are addressed." },
    ...overrides,
  };
}

function validate(
  plan: DesignDirectorPlan,
  candidates: CatalogPromptItem[] = [candidate],
  records: V2CatalogRecord[] = [record],
  roomAnalysis: RoomAnalysis = analysis,
) {
  return validateV2DesignDirectorPlan({
    plan,
    roomAnalysis,
    eligibleCatalogCandidates: candidates,
    catalogRecords: records,
    roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
  });
}

describe("V2 deterministic truth validation", () => {
  it("requires selected products to exist in the exact eligible snapshot and current catalog", () => {
    expect(validate(planFor(true), [], [])).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVALID_CATALOG_ID", productId: "product-1" }),
      ]),
    });
  });

  it("keeps rejected products out of selected renderer inputs", () => {
    const result = validate(planFor(false));
    expect(result).toMatchObject({ status: "valid" });
    if (result.status === "valid") expect(result.plan.catalogSelections).toEqual([]);
  });

  it("requires one consistent decision for every eligible candidate", () => {
    expect(validate(planFor(false, { catalogDecisions: [] }))).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVALID_CATALOG_ID" }),
      ]),
    });
  });

  it("requires a selected product reference image", () => {
    expect(validate(
      planFor(true),
      [{ ...candidate, imageUrls: [] }],
      [{ ...record, referenceImageAvailable: false }],
    )).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_MISSING_PRODUCT_REFERENCE" }),
      ]),
    });
  });

  it("rejects obvious opening and circulation obstruction", () => {
    const opening = planFor(true);
    opening.catalogSelections[0]!.placementIntent = "Block the door opening.";
    expect(validate(opening)).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_OPENING_CONFLICT" }),
      ]),
    });
    const circulation = planFor(true);
    circulation.catalogSelections[0]!.placementIntent = "Obstruct the circulation path.";
    expect(validate(circulation)).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_CIRCULATION_CONFLICT" }),
      ]),
    });
  });

  it("rejects curtains when no window exists", () => {
    const curtain = { ...candidate, name: "Linen Curtains", category: "decor" };
    expect(validate(planFor(true), [curtain], [{ ...record, name: curtain.name, category: "decor" }]))
      .toMatchObject({
        status: "objective_conflict",
        conflicts: expect.arrayContaining([
          expect.objectContaining({ code: "V2_UNSUPPORTED_INSTALLATION" }),
        ]),
      });
  });

  it("requires observed ceiling infrastructure for a chandelier", () => {
    const chandelier = { ...candidate, name: "Woven Chandelier", category: "lamp" };
    const chandelierRecord = { ...record, name: chandelier.name, category: "lamp" };
    expect(validate(planFor(true), [chandelier], [chandelierRecord]))
      .toMatchObject({
        status: "objective_conflict",
        conflicts: expect.arrayContaining([
          expect.objectContaining({ code: "V2_UNSUPPORTED_INSTALLATION" }),
        ]),
      });
    const supported: RoomAnalysis = {
      ...analysis,
      fixedElements: {
        ...analysis.fixedElements,
        permanentFeatures: ["Existing ceiling light junction box"],
      },
    };
    expect(validate(planFor(true), [chandelier], [chandelierRecord], supported))
      .toMatchObject({ status: "valid" });
  });

  it("allows authorized paint changes but not geometry changes", () => {
    expect(validate(planFor(false, {
      redesignExisting: ["Repaint the white walls warm bone."],
    }))).toMatchObject({ status: "valid" });
    expect(validate(planFor(false, {
      redesignExisting: ["Move the back wall to enlarge the office."],
    }))).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVENTED_ARCHITECTURE" }),
      ]),
    });
  });

  it("rejects invented exact-preserve objects", () => {
    expect(validate(planFor(false, {
      exactExistingObjectsToKeep: [{ object: "velvet sofa", reason: "Keep it." }],
    }))).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVALID_EXACT_PRESERVE" }),
      ]),
    });
  });

  it("preserves office function without exact-preserving every original object", () => {
    expect(validate(planFor(false, { exactExistingObjectsToKeep: [] })))
      .toMatchObject({ status: "valid" });
  });

  it("does not reject subjective design choices", () => {
    expect(validate(planFor(false, {
      designMoves: [{
        instruction: "Use sparse styling, low asymmetry, and no greenery.",
        priority: "primary",
      }],
    }))).toMatchObject({ status: "valid" });
  });

  it("allows one correction to remove an invalid selected product", async () => {
    const chandelier = { ...candidate, name: "Woven Chandelier", category: "lamp" };
    const original = planFor(true);
    const corrected = planFor(false, { catalogDecisions: [] });
    const correctPlan = vi.fn().mockResolvedValue(corrected);
    const outcome = await validateAndCorrectV2Plan({
      plan: original,
      roomAnalysis: analysis,
      eligibleCatalogCandidates: [chandelier],
      catalogRecords: [{ ...record, name: chandelier.name, category: "lamp" }],
      permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
    }, {
      sourceImageUrl: "https://example.com/room.jpg",
      roomAnalysis: analysis,
      roomType: "home-office",
      eligibleCatalogCandidates: [chandelier],
    }, { id: "test", correctPlan }, { info: vi.fn() } as PipelineLogger);
    expect(correctPlan).toHaveBeenCalledOnce();
    expect(outcome.correctionUsed).toBe(true);
    expect(outcome.finalPlan.catalogSelections).toEqual([]);
  });

  it("stops after a second objective failure", async () => {
    const chandelier = { ...candidate, name: "Woven Chandelier", category: "lamp" };
    const original = planFor(true);
    const stillInvalid = planFor(false, {
      catalogDecisions: [],
      exactExistingObjectsToKeep: [{ object: "velvet sofa", reason: "Keep it." }],
    });
    const correctPlan = vi.fn().mockResolvedValue(stillInvalid);
    await expect(validateAndCorrectV2Plan({
      plan: original,
      roomAnalysis: analysis,
      eligibleCatalogCandidates: [chandelier],
      catalogRecords: [{ ...record, name: chandelier.name, category: "lamp" }],
    }, {
      sourceImageUrl: "https://example.com/room.jpg",
      roomAnalysis: analysis,
      roomType: "home-office",
      eligibleCatalogCandidates: [chandelier],
    }, { id: "test", correctPlan }, { info: vi.fn() } as PipelineLogger))
      .rejects.toBeInstanceOf(V2CorrectionFailedError);
    expect(correctPlan).toHaveBeenCalledOnce();
  });
});