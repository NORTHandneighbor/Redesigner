import { describe, expect, it, vi } from "vitest";
import type { CatalogPromptItem, PipelineLogger } from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import latestCorrectionFailure from "./fixtures/design-director-v2-latest-correction-failure.json";
import latestBedroomCorrectionFailure from "./fixtures/design-director-v2-latest-bedroom-correction-failure.json";
import millworkNegationCorrectionFailure from "./fixtures/design-director-v2-millwork-negation-correction-failure.json";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
  canonicalizeObservedObject,
  validateV2DesignDirectorPlan,
  type V2CatalogRecord,
  type V2ValidationInput,
} from "./designDirectorValidationV2.js";
import {
  V2CorrectionFailedError,
  validateAndCorrectV2Plan,
} from "./designDirectorGuardrailV2.js";
import {
  buildSemanticSourceRegistry,
  normalizeSemanticOperation,
} from "./semanticOperationRegistry.js";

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
      compositionAssessment: "The room is intentionally composed rather than merely empty.",
    },
    ...overrides,
  };
}

function validate(
  plan: DesignDirectorPlan,
  candidates: CatalogPromptItem[] = [candidate],
  records: V2CatalogRecord[] = [record],
  roomAnalysis: RoomAnalysis = analysis,
  permissions = DEFAULT_V2_REDESIGN_PERMISSIONS,
) {
  return validateV2DesignDirectorPlan({
    plan,
    roomAnalysis,
    eligibleCatalogCandidates: candidates,
    catalogRecords: records,
    roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
    permissions,
  });
}

function conflictsFrom(
  evaluation: ReturnType<typeof validateV2DesignDirectorPlan>,
) {
  return evaluation.status === "objective_conflict" ? evaluation.conflicts : [];
}

describe("V2 deterministic truth validation", () => {
  it("does not require preserving current movable furniture in a fresh-catalog plan", () => {
    const evaluation = validateV2DesignDirectorPlan({
      plan: planFor(true),
      roomAnalysis: analysis,
      eligibleCatalogCandidates: [candidate],
      catalogRecords: [record],
      roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
      freshCatalogFurnishing: true,
    });
    expect(evaluation).toMatchObject({ status: "valid" });
  });

  it("scopes fresh fixed-finish conflicts to affirmative finish-edit targets", () => {
    const evaluate = (materialDirection: string) =>
      validateV2DesignDirectorPlan({
        plan: planFor(true, { materialDirection }),
        roomAnalysis: analysis,
        eligibleCatalogCandidates: [candidate],
        catalogRecords: [record],
        roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
        freshCatalogFurnishing: true,
      });
    for (const instruction of [
      "Retain each selected product exactly as referenced: neutral tailored upholstery, softly distressed warm-beige textile pattern, and matte natural wood. Together they create tactile contrast against the warm tile and taupe-beige walls without recoloring or embellishment.",
      "Do not repaint walls or recolor flooring; retain the original wall paint and tile without recoloring, repainting, or refinishing them.",
      "Avoid changing fixed finishes.",
    ]) {
      expect(evaluate(instruction)).toMatchObject({ status: "valid" });
    }
    for (const instruction of [
      "Recolor the taupe walls.",
      "Recolor the tile flooring.",
      "Do not repaint the walls, but repaint the fixed trim.",
      "Keep the selected catalog finishes, while recoloring the walls.",
    ]) {
      expect(conflictsFrom(evaluate(instruction))).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "V2_UNAUTHORIZED_FINISH_CHANGE" }),
      ]));
    }
  });

  describe("fresh catalog product identity and fit", () => {
    const photographedSectionalAnalysis: RoomAnalysis = {
      ...analysis,
      observedRoomType: "living room",
      existingFurnishings: ["photographed gray sectional sofa"],
      observedObjects: [{
        canonicalType: "sectionalSofa",
        displayLabel: "photographed gray sectional sofa",
        fixed: false,
        approximateLocation: "center of the seating area",
        visuallyObserved: true,
        confidence: "high",
        functionCritical: false,
      }],
      functionCriticalItems: [],
      constraints: [],
      circulationPaths: [],
    };
    const emptyLivingRoomAnalysis: RoomAnalysis = {
      ...photographedSectionalAnalysis,
      existingFurnishings: [],
      observedObjects: [],
    };
    const radleySofaId = "radley-sofa";
    const arloChairId = "arlo-chair";
    const radleySofa: CatalogPromptItem = {
      ...candidate,
      id: radleySofaId,
      name: "Radley Sofa",
      category: "sofa",
      widthIn: 86,
      depthIn: 38,
      heightIn: 34,
    };
    const arloChair: CatalogPromptItem = {
      ...candidate,
      id: arloChairId,
      name: "Arlo Chair",
      category: "chair",
      widthIn: 34,
      depthIn: 36,
      heightIn: 32,
    };
    const radleyRecord: V2CatalogRecord = {
      ...record,
      id: radleySofaId,
      name: radleySofa.name,
      category: radleySofa.category,
      widthIn: radleySofa.widthIn,
      depthIn: radleySofa.depthIn,
      heightIn: radleySofa.heightIn,
      available: true,
    };
    const arloRecord: V2CatalogRecord = {
      ...record,
      id: arloChairId,
      name: arloChair.name,
      category: arloChair.category,
      widthIn: arloChair.widthIn,
      depthIn: arloChair.depthIn,
      heightIn: arloChair.heightIn,
      available: true,
    };
    const seatingCandidates = [radleySofa, arloChair];
    const seatingRecords = [radleyRecord, arloRecord];

    it("rejects selected catalog seating placed beside or around a photographed sectional as an identity conflict", () => {
      const evaluation = validateV2DesignDirectorPlan({
        plan: planFor(true, {
          designIntent: "Furnish the living room with the selected catalog seating.",
          catalogSelections: [
            {
              productId: radleySofaId,
              role: "sofa",
              placementIntent: "Place the Radley Sofa beside the existing photographed sectional.",
              designPurpose: "Provide the Radley Sofa.",
            },
            {
              productId: arloChairId,
              role: "accent chair",
              placementIntent: "Place the Arlo Chair around the existing photographed sectional.",
              designPurpose: "Provide the Arlo Chair.",
            },
          ],
          catalogDecisions: [
            {
              productId: radleySofaId,
              decision: "selected",
              rationale: "The exact available catalog product is suitable.",
            },
            {
              productId: arloChairId,
              decision: "selected",
              rationale: "The exact available catalog product is suitable.",
            },
          ],
        }),
        roomAnalysis: photographedSectionalAnalysis,
        eligibleCatalogCandidates: seatingCandidates,
        catalogRecords: seatingRecords,
        roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
        freshCatalogFurnishing: true,
      });

      const conflicts = conflictsFrom(evaluation);
      expect(evaluation.status).toBe("objective_conflict");
      expect(conflicts).toEqual(expect.arrayContaining([
        expect.objectContaining({
          code: "V2_INVALID_CATALOG_ID",
          issueType: "identity",
          affectedInstruction: "Place the Radley Sofa beside the existing photographed sectional.",
        }),
        expect.objectContaining({
          code: "V2_INVALID_CATALOG_ID",
          issueType: "identity",
          affectedInstruction: "Place the Arlo Chair around the existing photographed sectional.",
        }),
      ]));
      expect(conflicts).not.toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "V2_PHYSICAL_FIT_CONFLICT" }),
      ]));
    });

    it("does not fresh-fail when the photographed sectional is explicitly removed before selected seating is placed", () => {
      const evaluation = validateV2DesignDirectorPlan({
        plan: planFor(true, {
          designIntent:
            "Remove the existing photographed sectional; furnish the room with the Radley Sofa and Arlo Chair.",
          catalogSelections: [
            {
              productId: radleySofaId,
              role: "sofa",
              placementIntent: "Place the Radley Sofa against the back wall.",
              designPurpose: "Provide the Radley Sofa.",
            },
            {
              productId: arloChairId,
              role: "accent chair",
              placementIntent: "Place the Arlo Chair in the seating area.",
              designPurpose: "Provide the Arlo Chair.",
            },
          ],
          catalogDecisions: [
            {
              productId: radleySofaId,
              decision: "selected",
              rationale: "The exact available catalog product is suitable.",
            },
            {
              productId: arloChairId,
              decision: "selected",
              rationale: "The exact available catalog product is suitable.",
            },
          ],
        }),
        roomAnalysis: photographedSectionalAnalysis,
        eligibleCatalogCandidates: seatingCandidates,
        catalogRecords: seatingRecords,
        roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
        freshCatalogFurnishing: true,
      });

      expect(conflictsFrom(evaluation)).not.toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVALID_CATALOG_ID" }),
      ]));
      expect(evaluation.status).toBe("valid");
    });

    it("allows the selected Radley Sofa itself with realistic product proportions", () => {
      const evaluation = validateV2DesignDirectorPlan({
        plan: planFor(true, {
          designIntent: "Furnish the empty living room with the selected Radley Sofa.",
          catalogSelections: [{
            productId: radleySofaId,
            role: "sofa",
            placementIntent: "Place the Radley Sofa against the back wall.",
            designPurpose: "Provide the room's seating.",
          }],
          catalogDecisions: [{
          productId: radleySofaId,
            decision: "selected",
            rationale: "The exact available catalog product is suitable.",
          }],
        }),
        roomAnalysis: emptyLivingRoomAnalysis,
        eligibleCatalogCandidates: [radleySofa],
        catalogRecords: [radleyRecord],
        roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
        freshCatalogFurnishing: true,
      });

      expect(evaluation).toMatchObject({ status: "valid" });
    });

    it("allows a fresh product whose whole footprint fits after a 90-degree rotation, while leaving non-fresh fit unchanged", () => {
      const rotatingSofa: CatalogPromptItem = {
        ...radleySofa,
        widthIn: 148,
        depthIn: 113,
      };
      const rotatingRecord: V2CatalogRecord = {
        ...radleyRecord,
        widthIn: rotatingSofa.widthIn,
        depthIn: rotatingSofa.depthIn,
      };
      const plan = planFor(true, {
        designIntent: "Furnish the empty living room with the selected Radley Sofa.",
        catalogSelections: [{
          productId: radleySofaId,
          role: "sofa",
          placementIntent: "Place the Radley Sofa in the seating area.",
          designPurpose: "Provide the room's seating.",
        }],
        catalogDecisions: [{
          productId: radleySofaId,
          decision: "selected",
          rationale: "The exact available catalog product is suitable.",
        }],
      });
      const roomDimensions = { widthFt: 12, lengthFt: 13, ceilingHeightFt: 10 };
      const freshEvaluation = validateV2DesignDirectorPlan({
        plan,
        roomAnalysis: emptyLivingRoomAnalysis,
        eligibleCatalogCandidates: [rotatingSofa],
        catalogRecords: [rotatingRecord],
        roomDimensions,
        freshCatalogFurnishing: true,
      });
      const ordinaryEvaluation = validateV2DesignDirectorPlan({
        plan,
        roomAnalysis: emptyLivingRoomAnalysis,
        eligibleCatalogCandidates: [rotatingSofa],
        catalogRecords: [rotatingRecord],
        roomDimensions,
      });

      expect(freshEvaluation).toMatchObject({ status: "valid" });
      expect(conflictsFrom(freshEvaluation)).not.toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "V2_PHYSICAL_FIT_CONFLICT" }),
      ]));
      expect(conflictsFrom(ordinaryEvaluation)).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "V2_PHYSICAL_FIT_CONFLICT" }),
      ]));
    });

    it("rejects a fresh product larger than both measured room axes even after rotation", () => {
      const oversizedSofa: CatalogPromptItem = {
        ...radleySofa,
        widthIn: 160,
        depthIn: 170,
      };
      const oversizedRecord: V2CatalogRecord = {
        ...radleyRecord,
        widthIn: oversizedSofa.widthIn,
        depthIn: oversizedSofa.depthIn,
      };
      const evaluation = validateV2DesignDirectorPlan({
        plan: planFor(true, {
          designIntent: "Furnish the empty living room with the selected Radley Sofa.",
          catalogSelections: [{
            productId: radleySofaId,
            role: "sofa",
            placementIntent: "Place the Radley Sofa in the seating area.",
            designPurpose: "Provide the room's seating.",
          }],
          catalogDecisions: [{
            productId: radleySofaId,
            decision: "selected",
            rationale: "The exact available catalog product is suitable.",
          }],
        }),
        roomAnalysis: emptyLivingRoomAnalysis,
        eligibleCatalogCandidates: [oversizedSofa],
        catalogRecords: [oversizedRecord],
        roomDimensions: { widthFt: 12, lengthFt: 13, ceilingHeightFt: 10 },
        freshCatalogFurnishing: true,
      });

      expect(conflictsFrom(evaluation)).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "V2_PHYSICAL_FIT_CONFLICT" }),
      ]));
    });

    it("does not infer 34-by-36-inch room limits when dimensions are absent", () => {
      const largerThanHeuristic: CatalogPromptItem = {
        ...radleySofa,
        widthIn: 40,
        depthIn: 38,
      };
      const largerThanHeuristicRecord: V2CatalogRecord = {
        ...radleyRecord,
        widthIn: largerThanHeuristic.widthIn,
        depthIn: largerThanHeuristic.depthIn,
      };
      const evaluation = validateV2DesignDirectorPlan({
        plan: planFor(true, {
          designIntent: "Furnish the empty living room with the selected Radley Sofa.",
          catalogSelections: [{
            productId: radleySofaId,
            role: "sofa",
            placementIntent: "Place the Radley Sofa in the seating area.",
            designPurpose: "Provide the room's seating.",
          }],
          catalogDecisions: [{
            productId: radleySofaId,
            decision: "selected",
            rationale: "The exact available catalog product is suitable.",
          }],
        }),
        roomAnalysis: emptyLivingRoomAnalysis,
        eligibleCatalogCandidates: [largerThanHeuristic],
        catalogRecords: [largerThanHeuristicRecord],
        freshCatalogFurnishing: true,
      });

      expect(evaluation).toMatchObject({ status: "valid" });
      expect(conflictsFrom(evaluation)).not.toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "V2_PHYSICAL_FIT_CONFLICT" }),
      ]));
    });

    it("scopes fresh-catalog preservation and additions to actual targets", () => {
      const selectedRug = { ...candidate, id: "selected-rug", name: "Earthy Patterned Rug", category: "rug" };
      const selectedConsole = {
        ...candidate, id: "selected-console", name: "Everett Long Wood Foyer Table",
        category: "console table",
      };
      const rugRecord = { ...record, id: selectedRug.id, name: selectedRug.name, category: selectedRug.category };
      const consoleRecord = {
        ...record, id: selectedConsole.id, name: selectedConsole.name,
        category: selectedConsole.category,
      };
      const selectedCandidates = [radleySofa, selectedRug, selectedConsole];
      const selectedRecords = [radleyRecord, rugRecord, consoleRecord];
      const selections = [
        {
          productId: radleySofaId, role: "sectional sofa",
          placementIntent: "Install Macy's Radley Couch in the seating area.",
          designPurpose: "Provide the selected catalog sectional.",
        },
        {
          productId: selectedRug.id, role: "area rug",
          placementIntent: "Place the selected rug beneath the seating.",
          designPurpose: "Soften the tile.",
        },
        {
          productId: selectedConsole.id, role: "console",
          placementIntent: "Place the Everett Long Wood Foyer Table at the focal wall.",
          designPurpose: "Provide a natural-wood focal surface.",
        },
      ];
      const decisions = selections.map(({ productId }) => ({
        productId, decision: "selected" as const, rationale: "Exact eligible catalog item.",
      }));
      const acceptedPlan = planFor(true, {
        designIntent:
          "Create a warm, grounded room with tailored seating, an earthy rug, and a natural-wood focal surface.",
        catalogSelections: selections,
        catalogDecisions: decisions,
        designMoves: [
          { instruction: "Use Everett Long Wood Foyer Table as the sole focal-wall furnishing and keep it bare.", priority: "primary" },
          { instruction: "Retain generous open floor around the composition so both openings remain connected and the large sectional reads intentional.", priority: "primary" },
          { instruction: "Maintain the catalog sectional cushions as supplied, leave the console unstyled, and preserve purposeful negative space.", priority: "primary" },
          { instruction: "Remove every photographed movable furnishing, textile, artwork, electronic component, lamp, accessory, and window treatment before installing the catalog composition.", priority: "primary" },
          { instruction: "Install Macy's Radley Couch and the selected rug as one centered seating composition, preserving the product's complete configuration.", priority: "primary" },
        ],
        lightingDirection:
          "Use the existing ceiling-fan light when needed; add no new fixtures or lighting infrastructure.",
      });
      const accepted = validateV2DesignDirectorPlan({
        plan: acceptedPlan,
        roomAnalysis: photographedSectionalAnalysis,
        eligibleCatalogCandidates: selectedCandidates,
        catalogRecords: selectedRecords,
        roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
        freshCatalogFurnishing: true,
      });
      expect(accepted).toMatchObject({ status: "valid" });
      expect(conflictsFrom(accepted)).not.toEqual(expect.arrayContaining([
        expect.objectContaining({
          code: "V2_INVENTED_ARCHITECTURE",
          affectedInstruction: expect.stringContaining("window treatment"),
        }),
      ]));

      for (const instruction of [
        "Retain the photographed gray sectional sofa as existing furniture.",
        "Add a new decorative chair beside the selected rug.",
        "Replace the selected rug with a non-catalog accent chair.",
      ]) {
        const rejected = validateV2DesignDirectorPlan({
          plan: planFor(true, {
            catalogSelections: selections,
            catalogDecisions: decisions,
            designMoves: [{ instruction, priority: "primary" }],
          }),
          roomAnalysis: photographedSectionalAnalysis,
          eligibleCatalogCandidates: selectedCandidates,
          catalogRecords: selectedRecords,
          roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
          freshCatalogFurnishing: true,
        });
        expect(rejected.status).toBe("objective_conflict");
        expect(conflictsFrom(rejected).some((conflict) =>
          ["V2_INVALID_EXACT_PRESERVE", "V2_INVALID_CATALOG_ID"].includes(conflict.code),
        )).toBe(true);
      }
    });

    it("still rejects real fresh-plan architecture and infrastructure changes", () => {
      for (const instruction of [
        "Remove the existing window.",
        "Add a new ceiling fixture and junction box.",
        "Move the existing window.",
        "Enlarge the archway.",
        "Create a new doorway.",
      ]) {
        const evaluation = validateV2DesignDirectorPlan({
          plan: planFor(true, {
            designMoves: [{ instruction, priority: "primary" }],
          }),
          roomAnalysis: {
            ...photographedSectionalAnalysis,
            openings: {
              windows: [{ wallId: "back-wall", normalizedX: 0.5, normalizedWidth: 0.3 }],
              doors: [],
            },
          },
          eligibleCatalogCandidates: [radleySofa],
          catalogRecords: [radleyRecord],
          roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
          freshCatalogFurnishing: true,
        });
        expect(conflictsFrom(evaluation).some((conflict) =>
          conflict.code === "V2_INVENTED_ARCHITECTURE" ||
          conflict.code === "V2_UNSUPPORTED_INSTALLATION",
        )).toBe(true);
      }
    });
  });

  it("rejects photographed keeps and non-catalog additions in fresh-catalog plans", () => {
    const evaluation = validateV2DesignDirectorPlan({
      plan: planFor(true, {
        exactExistingObjectsToKeep: [{
          object: "substantial dark wood desk",
          reason: "Keep the existing work surface.",
        }],
        supportingDesign: [{
          item: "decorative plant",
          placementIntent: "Place beside the wall.",
          designPurpose: "Add organic height.",
        }],
      }),
      roomAnalysis: analysis,
      eligibleCatalogCandidates: [candidate],
      catalogRecords: [record],
      roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
      freshCatalogFurnishing: true,
    });
    expect(evaluation).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVALID_EXACT_PRESERVE" }),
        expect.objectContaining({ code: "V2_INVALID_CATALOG_ID" }),
      ]),
    });
  });

  it("rejects instructions for movable additions outside the exact selected catalog products", () => {
    const evaluation = validateV2DesignDirectorPlan({
      plan: planFor(true, {
        designMoves: [{
          instruction: "Add a potted plant beside the console.",
          priority: "primary",
        }],
      }),
      roomAnalysis: analysis,
      eligibleCatalogCandidates: [candidate],
      catalogRecords: [record],
      roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
      freshCatalogFurnishing: true,
    });
    expect(evaluation).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({
          code: "V2_INVALID_CATALOG_ID",
          affectedInstruction: "Add a potted plant beside the console.",
        }),
      ]),
    });
  });

  it("rejects fixed-finish edits regardless of which renderer-bearing field requests them", () => {
    for (const overrides of [
      { materialDirection: "Repaint the observed walls warm beige." },
      { lightingDirection: "Refinish the fixed trim to dark walnut." },
      { designIntent: "Create a warm office by painting the existing paneling terracotta." },
    ]) {
      const evaluation = validateV2DesignDirectorPlan({
        plan: planFor(true, overrides),
        roomAnalysis: analysis,
        eligibleCatalogCandidates: [candidate],
        catalogRecords: [record],
        roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
        freshCatalogFurnishing: true,
      });
      expect(evaluation).toMatchObject({
        status: "objective_conflict",
        conflicts: expect.arrayContaining([
          expect.objectContaining({ code: "V2_UNAUTHORIZED_FINISH_CHANGE" }),
        ]),
      });
    }
  });

  it("rejects keeping photographed movable furniture outside exactExistingObjectsToKeep", () => {
    for (const overrides of [
      { materialDirection: "Retain the photographed walnut desk as the room's brown anchor." },
      { lightingDirection: "Keep the current task chair beside the workstation." },
      { designIntent: "Leave the visible desk in place while adding a catalog console." },
    ]) {
      const evaluation = validateV2DesignDirectorPlan({
        plan: planFor(true, overrides),
        roomAnalysis: analysis,
        eligibleCatalogCandidates: [candidate],
        catalogRecords: [record],
        roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
        freshCatalogFurnishing: true,
      });
      expect(evaluation).toMatchObject({
        status: "objective_conflict",
        conflicts: expect.arrayContaining([
          expect.objectContaining({ code: "V2_INVALID_EXACT_PRESERVE" }),
        ]),
      });
    }
  });

  it("does not let a selected item exempt an adjacent unselected addition", () => {
    const rug = { ...candidate, id: "rug", name: "Selected Wool Rug", category: "rug" };
    const sofa = { ...candidate, id: "sofa", name: "Unselected Sofa", category: "sofa" };
    const rugRecord = { ...record, id: rug.id, name: rug.name, category: rug.category };
    const sofaRecord = { ...record, id: sofa.id, name: sofa.name, category: sofa.category };
    const mixedPlan = planFor(true, {
      catalogSelections: [{
        productId: rug.id,
        role: "area rug",
        placementIntent: "Place the Selected Wool Rug in the seating zone.",
        designPurpose: "Ground the room.",
      }],
      catalogDecisions: [
        { productId: rug.id, decision: "selected", rationale: "The exact image is suitable." },
        { productId: sofa.id, decision: "rejected", rationale: "Do not add the sofa." },
      ],
      designMoves: [{
        instruction: "Place the Selected Wool Rug, and add an unselected sofa for balance.",
        priority: "primary",
      }],
    });
    const evaluation = validateV2DesignDirectorPlan({
      plan: mixedPlan,
      roomAnalysis: analysis,
      eligibleCatalogCandidates: [rug, sofa],
      catalogRecords: [rugRecord, sofaRecord],
      roomDimensions: { widthFt: 10, lengthFt: 12, ceilingHeightFt: 10 },
      freshCatalogFurnishing: true,
    });
    expect(evaluation).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({
          code: "V2_INVALID_CATALOG_ID",
          affectedInstruction: "Place the Selected Wool Rug, and add an unselected sofa for balance.",
        }),
      ]),
    });
  });

  it("normalizes target and placement anchor as separate source identities", () => {
    const bedroom = {
      ...analysis,
      observedRoomType: "bedroom",
      openings: {
        windows: [{ wallId: "right-wall", normalizedX: 0.8, normalizedWidth: 0.2 }],
        doors: [],
      },
      observedObjects: [
        {
          canonicalType: "bed",
          displayLabel: "metal bed frame",
          fixed: false,
          visuallyObserved: true,
          confidence: "high" as const,
        },
        {
          canonicalType: "curtain",
          displayLabel: "patterned curtains",
          fixed: false,
          approximateLocation: "right-wall window",
          visuallyObserved: true,
          confidence: "high" as const,
        },
      ],
    };
    const registry = buildSemanticSourceRegistry(bedroom);
    const curtains = normalizeSemanticOperation(
      "Install removable curtains at the existing right-wall window.",
      registry,
    );
    expect(curtains).toMatchObject({
      operation: "install_removable",
      targetCanonicalType: "curtain",
      parentOrAnchorCanonicalType: "window",
      affectsArchitecture: false,
    });
    expect(curtains.targetObjectId).toMatch(/^observed:curtain-/);
    expect(curtains.parentOrAnchorId).toBe("architecture:window-1");
  });

  it("keeps clearance adjectives and placement relations separate from removal actions", () => {
    const instruction =
      "Place the Everett Long Wood Foyer Table against the clear back-wall span, visually centered with Macy's Radley Couch while remaining below and clear of the HVAC vents.";
    const operation = normalizeSemanticOperation(
      instruction,
      buildSemanticSourceRegistry(analysis),
    );
    expect(operation).toMatchObject({
      operation: "add",
      targetText: "the Everett Long Wood Foyer Table",
    });
    expect(operation.targetText).not.toMatch(/vent|window|wall/i);
    expect(operation.anchorText).toBe("the clear back-wall span");

    for (const placement of [
      "Place the selected table below and clear of the HVAC vents.",
      "Place the selected table beside the wall without removing or relocating vents.",
      "Position the selected table away from vents while keeping openings unobstructed.",
    ]) {
      expect(normalizeSemanticOperation(
        placement, buildSemanticSourceRegistry(analysis),
      ).operation).toBe("add");
    }
    expect(normalizeSemanticOperation(
      "Clear the back wall of its HVAC vents.",
      buildSemanticSourceRegistry(analysis),
    )).toMatchObject({ operation: "remove", targetText: "HVAC vents" });
  });

  it("normalizes parent-child bedding operations without promoting the bed to target", () => {
    const bedroom = {
      ...analysis,
      observedRoomType: "bedroom",
      observedObjects: [{
        canonicalType: "bed",
        displayLabel: "metal bed frame with bedding",
        fixed: false,
        visuallyObserved: true,
        confidence: "high" as const,
      }],
    };
    const operation = normalizeSemanticOperation(
      "Redress the bedding on the metal bed frame.",
      buildSemanticSourceRegistry(bedroom),
    );
    expect(operation).toMatchObject({
      operation: "restyle",
      targetCanonicalType: "bedding",
      parentOrAnchorCanonicalType: "bed",
      affectsArchitecture: false,
    });
    expect(operation.targetObjectId).toMatch(/^observed:bedding-/);
    expect(operation.parentOrAnchorId).toMatch(/^observed:bed-/);

    const exactParent = normalizeSemanticOperation(
      "Preserve metal bed frame with bedding.",
      buildSemanticSourceRegistry(bedroom),
    );
    expect(exactParent.targetObjectId).toMatch(/^observed:bed-/);
    expect(exactParent.targetCanonicalType).toBe("bed");
    expect(exactParent.anchorText).toBeUndefined();
  });

  it("does not synthesize child evidence from a generic parent label", () => {
    const bedroom = {
      ...analysis,
      observedRoomType: "bedroom",
      observedObjects: [{
        canonicalType: "bed",
        displayLabel: "metal bed frame",
        fixed: false,
        visuallyObserved: true,
        confidence: "high" as const,
      }],
    };
    const registry = buildSemanticSourceRegistry(bedroom);
    expect(registry.resolveTarget("bedding")).toMatchObject({
      status: "absent",
      objects: [],
    });
    const operation = normalizeSemanticOperation("Replace the bedding.", registry);
    expect(operation.targetObjectId).toBeUndefined();
    expect(operation.targetStatus).toBe("absent");
  });

  it("keeps window-shade and lamp-shade child families fail-closed", () => {
    const registry = buildSemanticSourceRegistry({
      ...analysis,
      observedObjects: [{
        canonicalType: "tableLamp",
        displayLabel: "table lamp with lamp shade",
        fixed: false,
        visuallyObserved: true,
        confidence: "high" as const,
      }],
    });
    const wovenWindowShade = normalizeSemanticOperation(
      "Replace the woven window shade.",
      registry,
    );
    expect(wovenWindowShade.targetCanonicalType).toBe("window-covering");
    expect(wovenWindowShade.targetStatus).toBe("absent");
  });

  it("fails closed for destructive unknown-risk language in every plan source", () => {
    const destructive = "Destroy the existing fixed window.";
    const plans = [
      planFor(false, { designMoves: [{ instruction: destructive, priority: "primary" }] }),
      planFor(false, {
        redesignExisting: [destructive],
      }),
      planFor(false, {
        catalogSelections: [{
          productId: "product-1", role: "decor",
          placementIntent: destructive, designPurpose: "Objective placement.",
        }],
      }),
      planFor(false, {
        supportingDesign: [{
          item: destructive,
          placementIntent: "Place the result.",
          designPurpose: "Objective change.",
        }],
      }),
      planFor(false, { lightingDirection: destructive }),
    ];
    for (const plan of plans) {
      const result = validate(plan);
      const conflicts = result.status === "objective_conflict" ? result.conflicts : [];
      expect(conflicts.some((conflict) =>
        conflict.affectedInstruction?.includes(destructive) &&
        conflict.code === "V2_INVENTED_ARCHITECTURE")).toBe(true);
    }
  });

  it("keeps authoritative parent IDs when child anchors repeat the child label", () => {
    const source = {
      ...analysis,
      observedObjects: [
        {
          canonicalType: "bed",
          displayLabel: "metal bed frame with bedding",
          fixed: false,
          visuallyObserved: true,
          confidence: "high" as const,
        },
        {
          canonicalType: "sectionalSofa",
          displayLabel: "sectional sofa with pillows",
          fixed: false,
          visuallyObserved: true,
          confidence: "high" as const,
        },
        {
          canonicalType: "tableLamp",
          displayLabel: "table lamp with shade",
          fixed: false,
          visuallyObserved: true,
          confidence: "high" as const,
        },
        {
          canonicalType: "consoleTable",
          displayLabel: "console table with tabletop styling",
          fixed: false,
          visuallyObserved: true,
          confidence: "high" as const,
        },
      ],
    };
    const registry = buildSemanticSourceRegistry(source);
    for (const [instruction, childType, parentType] of [
      ["Redress the bedding on metal bed frame with bedding.", "bedding", "bed"],
      ["Restyle the pillows on sectional sofa with pillows.", "throw-pillow", "sectional-sofa"],
      ["Restyle the lamp shade on table lamp with shade.", "shade", "table-lamp"],
      ["Restyle the tabletop styling on console table with tabletop styling.", "tabletop-styling", "console"],
    ] as const) {
      const operation = normalizeSemanticOperation(instruction, registry);
      expect(operation.targetCanonicalType).toBe(childType);
      expect(operation.parentOrAnchorCanonicalType).toBe(parentType);
      expect(operation.targetObjectId).toBeDefined();
      expect(operation.parentOrAnchorId).toBeDefined();
      expect(operation.targetObjectId).not.toBe(operation.parentOrAnchorId);
      const parent = registry.objects.find((object) =>
        object.id === operation.parentOrAnchorId);
      expect(parent?.canonicalType).toBe(parentType);
    }
  });

  it("maps an authoritative fixed label before lexical parsing", () => {
    const bedroom = {
      ...analysis,
      fixedElements: {
        ...analysis.fixedElements,
        trimAndMillwork: "Simple white baseboards and standard painted trim.",
      },
    };
    const result = buildSemanticSourceRegistry(bedroom).resolve(
      "Simple white baseboards and standard painted trim",
      { fixedOnly: true },
    );
    expect(result).toMatchObject({
      status: "valid",
      objects: [{ id: "architecture:trim-1", canonicalType: "trim", fixed: true }],
    });
  });

  it("keeps synthetic placement anchors distinct across room relationships", () => {
    const source = {
      ...analysis,
      observedObjects: [
        { canonicalType: "dining-table", displayLabel: "dining table", fixed: false, visuallyObserved: true, confidence: "high" as const },
        { canonicalType: "fireplace", displayLabel: "fireplace", fixed: true, visuallyObserved: true, confidence: "high" as const },
        { canonicalType: "vanity", displayLabel: "bathroom vanity", fixed: true, visuallyObserved: true, confidence: "high" as const },
        { canonicalType: "console", displayLabel: "entry console", fixed: false, visuallyObserved: true, confidence: "high" as const },
      ],
    };
    const registry = buildSemanticSourceRegistry(source);
    for (const [instruction, target, anchor] of [
      ["Place a lamp on the left nightstand.", "table-lamp", "nightstand"],
      ["Place branches in a vessel.", "branches", "vessel"],
      ["Place a pillow on the sofa.", "throw-pillow", "sofa"],
      ["Install curtains at the window.", "curtain", "window"],
      ["Add a pendant above the dining table.", "ceiling-light", "dining-table"],
      ["Place a rug beneath the dining table.", "area-rug", "dining-table"],
      ["Add artwork above the fireplace.", "wall-art", "fireplace"],
      ["Hang a mirror above the vanity.", "mirror", "vanity"],
      ["Place artwork above the entry console.", "wall-art", "console"],
    ] as const) {
      const operation = normalizeSemanticOperation(instruction, registry);
      expect(operation.targetCanonicalType, instruction).toBe(target);
      expect(operation.parentOrAnchorCanonicalType, instruction).toBe(anchor);
      expect(operation.targetObjectId, instruction).not.toBe(operation.parentOrAnchorId);
    }
  });

  it("resolves and rejects every supported source-backed placement anchor", () => {
    const relationshipSource: RoomAnalysis = {
      ...analysis,
      observedObjects: [
        { canonicalType: "nightstand", displayLabel: "nightstand", fixed: false, visuallyObserved: true, confidence: "high" },
        { canonicalType: "vessel", displayLabel: "ceramic vessel", fixed: false, visuallyObserved: true, confidence: "high" },
        { canonicalType: "sofa", displayLabel: "sofa", fixed: false, visuallyObserved: true, confidence: "high" },
        { canonicalType: "dining-table", displayLabel: "dining table", fixed: false, visuallyObserved: true, confidence: "high" },
        { canonicalType: "fireplace", displayLabel: "fireplace", fixed: true, visuallyObserved: true, confidence: "high" },
        { canonicalType: "vanity", displayLabel: "vanity", fixed: true, visuallyObserved: true, confidence: "high" },
        { canonicalType: "console", displayLabel: "console", fixed: false, visuallyObserved: true, confidence: "high" },
      ],
      openings: {
        ...analysis.openings,
        windows: [{ wallId: "right-wall", normalizedX: 0.5, normalizedWidth: 0.3 }],
      },
    };
    const relationships = [
      ["Place a lamp on the nightstand.", "table-lamp", "nightstand"],
      ["Place branches in the vessel.", "branches", "vessel"],
      ["Place a pillow on the sofa.", "throw-pillow", "sofa"],
      ["Install curtains at the window.", "curtain", "window"],
      ["Add a pendant above the dining table.", "ceiling-light", "dining-table"],
      ["Place a rug beneath the dining table.", "area-rug", "dining-table"],
      ["Add artwork above the fireplace.", "wall-art", "fireplace"],
      ["Hang a mirror above the vanity.", "mirror", "vanity"],
      ["Place artwork above the console.", "wall-art", "console"],
    ] as const;
    for (const [instruction, targetType, anchorType] of relationships) {
      const operation = normalizeSemanticOperation(
        instruction,
        buildSemanticSourceRegistry(relationshipSource),
      );
      expect(operation.anchorStatus, instruction).toBe("valid");
      expect(operation.parentOrAnchorCanonicalType, instruction).toBe(anchorType);
      expect(operation.targetCanonicalType, instruction).toBe(targetType);
      expect(operation.parentOrAnchorId, instruction).not.toMatch(/^anchor:/);
      expect(operation.targetObjectId, instruction).not.toBe(operation.parentOrAnchorId);

      const missingAnchorSource = {
        ...relationshipSource,
        observedObjects: relationshipSource.observedObjects?.filter((object) =>
          object.canonicalType !== anchorType),
        openings: anchorType === "window"
          ? { ...relationshipSource.openings, windows: [] }
          : relationshipSource.openings,
      };
      const missingOperation = normalizeSemanticOperation(
        instruction,
        buildSemanticSourceRegistry(missingAnchorSource),
      );
      expect(["absent", "uncertain"], instruction).toContain(missingOperation.anchorStatus);
      const result = validate(
        planFor(false, { designMoves: [{ instruction, priority: "primary" }] }),
        [candidate],
        [record],
        missingAnchorSource,
      );
      expect(result.status, instruction).toBe("objective_conflict");
      if (result.status === "objective_conflict") {
        expect(result.conflicts.some((conflict) =>
          conflict.parentOrAnchorType === anchorType)).toBe(true);
      }
    }
  });

  it("resolves media cabinet wording to an authoritative built-in anchor", () => {
    const registry = buildSemanticSourceRegistry({
      ...analysis,
      fixedElements: {
        ...analysis.fixedElements,
        builtIns: ["long low built-in media/storage cabinet along left wall"],
      },
    });
    const operation = normalizeSemanticOperation(
      "Place the branch arrangement on the media cabinet near the right side of the television.",
      registry,
    );
    expect(operation.targetCanonicalType).toBe("branches");
    expect(operation.targetObjectId).toMatch(/^proposed:branches-/);
    expect(operation.parentOrAnchorCanonicalType).toBe("media-console");
    expect(operation.anchorStatus).toBe("valid");
    expect(operation.parentOrAnchorId).toMatch(/^architecture:built-in-/);
  });

  it("uses structured fixed status for cabinet operations and honors negation", () => {
    const observedCabinet = {
      fixed: false,
      confidence: "high" as const,
      displayLabel: "tall display cabinet",
      canonicalType: "displayCabinet",
      functionCritical: false,
      visuallyObserved: true,
      approximateLocation: "left wall",
    };
    const structuredAnalysis = {
      ...analysis,
      observedObjects: [observedCabinet],
    };
    const movable = validate(
      planFor(false, { redesignExisting: ["Remove the existing tall display cabinet."] }),
      [candidate],
      [record],
      structuredAnalysis,
    );
    expect(movable.status === "valid"
      ? []
      : movable.conflicts.map((conflict) => conflict.code))
      .not.toContain("V2_INVENTED_ARCHITECTURE");

    const fixed = validate(
      planFor(false, { redesignExisting: ["Remove the existing tall display cabinet."] }),
      [candidate],
      [record],
      { ...structuredAnalysis, observedObjects: [{ ...observedCabinet, fixed: true }] },
    );
    expect(fixed).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVENTED_ARCHITECTURE" }),
      ]),
    });

    const emptyRegistry = { ...analysis, observedObjects: [] };
    for (const instruction of [
      "Do not remove the velvet sofa.",
      "Never replace the velvet sofa.",
      "Avoid moving the velvet sofa.",
      "Keep the path open without removing the velvet sofa.",
    ]) {
      const result = validate(
        planFor(false, { redesignExisting: [instruction] }),
        [candidate],
        [record],
        emptyRegistry,
      );
      expect(result, instruction).toMatchObject({ status: "valid" });
    }
  });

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

  it("does not misread explicit clear-path language as an obstruction", () => {
    expect(validate(planFor(false, {
      designMoves: [{
        instruction: "Keep the back wall unobstructed and preserve the right-side path.",
        priority: "primary",
      }],
    }))).toMatchObject({ status: "valid" });
    for (const instruction of [
      "Add vertical interest without narrowing circulation or obstructing an opening.",
      "Frame the existing right-wall window without covering or replacing the woven blind.",
      "Add an organic form without blocking the window or reducing the clear path.",
      "Preserve access while adding vertical interest.",
    ]) {
      expect(validate(planFor(false, {
        designMoves: [{ instruction, priority: "primary" }],
      })), instruction).toMatchObject({ status: "valid" });
    }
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

  it("keeps affirmative architecture and infrastructure modifications objective conflicts", () => {
    for (const instruction of [
      "Install a ceiling fixture.",
      "Add a hardwired sconce.",
      "Create a junction box.",
      "Move the doorway.",
      "Add a window.",
    ]) {
      expect(validate(planFor(false, {
        lightingDirection: instruction,
      }))).toMatchObject({
        status: "objective_conflict",
        conflicts: expect.arrayContaining([
          expect.objectContaining({ code: "V2_INVENTED_ARCHITECTURE" }),
        ]),
      });
    }
  });

  it("does not treat negated or preservation architecture language as modification", () => {
    for (const instruction of [
      "Do not install a ceiling fixture.",
      "Do not add or imply a ceiling fixture or junction box.",
      "Use only plug-in fixtures without altering the electrical system.",
      "Preserve the existing ceiling.",
      "Keep the paneled wall unchanged.",
      "Do not add a ceiling fixture; use a plug-in table lamp instead.",
    ]) {
      expect(validate(planFor(false, {
        lightingDirection: instruction,
      }))).toMatchObject({ status: "valid" });
    }
  });

  it("still rejects a mixed preservation and affirmative modification clause", () => {
    expect(validate(planFor(false, {
      lightingDirection: "Preserve the ceiling but add a hardwired sconce.",
    }))).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVENTED_ARCHITECTURE" }),
      ]),
    });
  });

  it("does not misread a lower wall area or explicit no-install direction as construction", () => {
    expect(validate(planFor(false, {
      supportingDesign: [{
        item: "low freestanding cabinet",
        placementIntent: "Set against the lower right portion of the wall.",
        designPurpose: "Add closed storage.",
      }],
      lightingDirection:
        "Use plug-in lamps; do not install a ceiling fixture or alter electrical infrastructure.",
    }))).toMatchObject({ status: "valid" });
  });

  it("recognizes task and ambient lighting as retained task lighting", () => {
    expect(validate(planFor(false, {
      functionalRequirements: [
        "Maintain an ergonomic workstation with monitor use.",
        "Improve task and ambient lighting using plug-in fixtures.",
        "Keep right-side circulation clear.",
      ],
    }))).toMatchObject({ status: "valid" });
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

  it("allows supporting design without catalog identity or reference validation", () => {
    expect(validate(planFor(false, {
      supportingDesign: [{
        item: "tall olive tree in a dark vessel",
        placementIntent: "Place at the back-left clear of the chair and walkway.",
        designPurpose: "Add organic height and soften the composition.",
      }],
    }))).toMatchObject({ status: "valid" });
  });

  it("canonicalizes generic furnishing aliases without collapsing distinct classes", () => {
    expect(canonicalizeObservedObject("sectional sofa")).toEqual({ canonicalType: "sectional-sofa" });
    expect(canonicalizeObservedObject("couch")).toEqual({ canonicalType: "sectional-sofa" });
    expect(canonicalizeObservedObject("media console")).toEqual({ canonicalType: "media-console" });
    expect(canonicalizeObservedObject("mediaCabinet")).toEqual({ canonicalType: "media-console" });
    expect(canonicalizeObservedObject("built-in media cabinet")).toEqual({ canonicalType: "media-console" });
    expect(canonicalizeObservedObject("long low built-in media/storage cabinet")).toEqual({ canonicalType: "media-console" });
    expect(canonicalizeObservedObject("displayCabinet")).toEqual({ canonicalType: "display-cabinet" });
    expect(canonicalizeObservedObject("existing display tower")).toEqual({ canonicalType: "display-cabinet" });
    expect(canonicalizeObservedObject("framed posters on the back wall")).toEqual({ canonicalType: "wall-art" });
    expect(canonicalizeObservedObject("ceilingLight")).toEqual({ canonicalType: "ceiling-light" });
    expect(canonicalizeObservedObject("ceiling-mounted light fixture")).toEqual({ canonicalType: "ceiling-light" });
    expect(canonicalizeObservedObject("window shade")).toEqual({ canonicalType: "window-covering" });
    expect(canonicalizeObservedObject("throw pillows")).toEqual({ canonicalType: "throw-pillow" });
    expect(canonicalizeObservedObject("throw blanket")).toEqual({ canonicalType: "throw-blanket" });
    expect(canonicalizeObservedObject("area rug")).toEqual({ canonicalType: "area-rug" });
    expect(canonicalizeObservedObject("floating wall shelf")).toEqual({ canonicalType: "wall-shelf" });
    expect(canonicalizeObservedObject("bedside lamp")).toEqual({ canonicalType: "table-lamp" });
    expect(canonicalizeObservedObject("pair of brass-base bedside lamps with ivory shades"))
      .toEqual({ canonicalType: "table-lamp" });
    expect(canonicalizeObservedObject("large gray ceiling pendant shade and fixture"))
      .toEqual({ canonicalType: "ceiling-light" });
    expect(canonicalizeObservedObject("left round side table")).toEqual({ canonicalType: "side-table" });
    expect(canonicalizeObservedObject("patterned curtains")).toEqual({ canonicalType: "curtain" });
    expect(canonicalizeObservedObject("metal bed frame")).toEqual({ canonicalType: "bed" });
    expect(canonicalizeObservedObject("flat-screen television")).toEqual({ canonicalType: "television" });
    expect(canonicalizeObservedObject("dining table")).toEqual({ canonicalType: "dining-table" });
    expect(canonicalizeObservedObject("coffee table")).toEqual({ canonicalType: "coffee-table" });
    expect(canonicalizeObservedObject("sofa table")).toBeNull();
    expect(canonicalizeObservedObject("chair cushion")).toBeNull();
    expect(canonicalizeObservedObject("table lamp")).toEqual({ canonicalType: "table-lamp" });
    expect(canonicalizeObservedObject("desk lamp")).toBeNull();
  });

  it("validates exact-preserve evidence through the structured registry", () => {
    const withRegistry = {
      ...analysis,
      observedRoomType: "living room",
      existingFurnishings: [],
      observedObjects: [{
        canonicalType: "sectionalSofa",
        displayLabel: "sectional sofa",
        fixed: false,
        approximateLocation: "center",
        visuallyObserved: true,
        confidence: "high" as const,
      }],
    };
    expect(validate(planFor(false, {
      exactExistingObjectsToKeep: [{ object: "couch", reason: "Keep the seating." }],
    }), [candidate], [record], withRegistry)).toMatchObject({ status: "valid" });
    expect(validate(planFor(false, {
      exactExistingObjectsToKeep: [{ object: "velvet sofa", reason: "Keep it." }],
    }), [candidate], [record], { ...withRegistry, observedObjects: [] }))
      .toMatchObject({ status: "objective_conflict" });
  });

  it("accepts corrected fixture and display-tower wording when the registry has exact evidence", () => {
    const withRegistry = {
      ...analysis,
      observedRoomType: "living room",
      observedObjects: [
        {
          canonicalType: "ceilingLight",
          displayLabel: "Ceiling-mounted light fixture",
          fixed: true,
          approximateLocation: "ceiling center",
          visuallyObserved: true,
          confidence: "high" as const,
          functionCritical: false,
        },
        {
          canonicalType: "displayCabinet",
          displayLabel: "Tall cabinet/display tower",
          fixed: false,
          approximateLocation: "left wall",
          visuallyObserved: true,
          confidence: "high" as const,
          functionCritical: false,
        },
      ],
    };
    expect(validate(planFor(false, {
      exactExistingObjectsToKeep: [{
        object: "Ceiling-mounted light fixture",
        reason: "Keep the verified fixed light unchanged.",
      }],
      redesignExisting: [
        "Edit the existing display tower by reducing scattered small objects.",
      ],
    }), [candidate], [record], withRegistry)).toMatchObject({ status: "valid" });
  });

  it("replays bedroom correction language against structured object and finish evidence", () => {
    const bedroomAnalysis: RoomAnalysis = {
      ...analysis,
      observedRoomType: "bedroom",
      openings: {
        windows: [{ wallId: "right-wall", normalizedX: 0.78, normalizedWidth: 0.18 }],
        doors: [],
      },
      fixedElements: {
        ...analysis.fixedElements,
        wallFinish: { color: "off-white", value: "light", undertone: "warm" },
        trimAndMillwork: "Simple white baseboards and standard painted trim.",
      },
      observedObjects: [
        { canonicalType: "wallShelf", displayLabel: "floating wall shelf", fixed: true, approximateLocation: "back wall", visuallyObserved: true, confidence: "high", functionCritical: false },
        { canonicalType: "decorativeFrame", displayLabel: "leaning window-frame decor", fixed: false, approximateLocation: "on wall shelf", visuallyObserved: true, confidence: "high", functionCritical: false },
        { canonicalType: "plant", displayLabel: "small potted cactus", fixed: false, approximateLocation: "on wall shelf", visuallyObserved: true, confidence: "high", functionCritical: false },
        { canonicalType: "bed", displayLabel: "metal bed frame with bedding", fixed: false, approximateLocation: "center", visuallyObserved: true, confidence: "high", functionCritical: true },
        { canonicalType: "nightstand", displayLabel: "left round side table", fixed: false, approximateLocation: "left", visuallyObserved: true, confidence: "high", functionCritical: false },
        { canonicalType: "tableLamp", displayLabel: "left bedside lamp", fixed: false, approximateLocation: "left", visuallyObserved: true, confidence: "high", functionCritical: false },
        { canonicalType: "curtain", displayLabel: "patterned curtains", fixed: false, approximateLocation: "right-wall window", visuallyObserved: true, confidence: "high", functionCritical: false },
      ],
    };
    const bedroomReplay = validate(planFor(false, {
      exactExistingObjectsToKeep: [
        { object: "Floating wall shelf", reason: "Keep the verified shelf." },
        { object: "Warm off-white walls, simple white baseboards, and standard painted trim", reason: "Keep fixed finishes." },
      ],
      redesignExisting: [
        "Remove the observed leaning window-frame decor and small potted cactus from the fixed wall shelf.",
        "Retain the metal frame portion of the observed bed while replacing its bedding.",
        "Remove the observed left round side table from the bedside zone.",
        "Replace the observed left bedside lamp with a coordinated compact ceramic lamp.",
        "Replace the observed patterned curtains with narrow solid linen panels.",
      ],
      designMoves: [{
        priority: "primary",
        instruction: "Keep both panels fully gathered beyond the glazed opening, with no fabric crossing or blocking the window.",
      }],
    }), [candidate], [record], bedroomAnalysis);
    expect(bedroomReplay, JSON.stringify(bedroomReplay, null, 2))
      .toMatchObject({ status: "valid" });
  });

  it("takes fixed status from source evidence rather than a generic object alias", () => {
    const movableCabinet = {
      ...analysis,
      observedObjects: [{
        canonicalType: "displayCabinet",
        displayLabel: "tall glass-front display cabinet",
        fixed: false,
        approximateLocation: "left wall",
        visuallyObserved: true,
        confidence: "high" as const,
      }],
    };
    expect(validate(planFor(false, {
      exactExistingObjectsToKeep: [{
        object: "Tall glass-front display cabinet on the left wall",
        reason: "Keep useful movable storage.",
      }],
    }), [candidate], [record], movableCabinet)).toMatchObject({ status: "valid" });
    expect(validate(planFor(false, {
      exactExistingObjectsToKeep: [{
        object: "Built-in display cabinet",
        reason: "Keep the alleged built-in.",
      }],
    }), [candidate], [record], movableCabinet)).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVALID_EXACT_PRESERVE" }),
      ]),
    });
  });

  it("replays the failed living-room plans without the recorded validator false positives", () => {
    const failedRoomAnalysis: RoomAnalysis = {
      ...analysis,
      observedRoomType: "living room",
      openings: {
        windows: [{ wallId: "right-wall", normalizedX: 0.92, normalizedWidth: 0.12 }],
        doors: [],
      },
      circulationPaths: [
        "Keep the center-left aisle between the media cabinetry and sectional clear.",
        "Maintain access to the right-wall window.",
      ],
      existingFurnishings: [
        "sectional sofa", "media cabinet", "television", "display cabinet",
        "area rug", "framed posters", "throw pillows", "throw blanket",
      ],
      observedObjects: [
        { canonicalType: "sectionalSofa", displayLabel: "gray sectional sofa", fixed: false, approximateLocation: "right side", visuallyObserved: true, confidence: "high", functionCritical: false },
        { canonicalType: "mediaCabinet", displayLabel: "long gray media cabinet", fixed: false, approximateLocation: "left wall", visuallyObserved: true, confidence: "high", functionCritical: false },
        { canonicalType: "television", displayLabel: "flat-screen TV", fixed: false, approximateLocation: "left wall", visuallyObserved: true, confidence: "high", functionCritical: false },
        { canonicalType: "displayCabinet", displayLabel: "tall glass-front cabinet", fixed: false, approximateLocation: "left wall", visuallyObserved: true, confidence: "high", functionCritical: false },
        { canonicalType: "areaRug", displayLabel: "large light patterned area rug", fixed: false, approximateLocation: "center floor", visuallyObserved: true, confidence: "high", functionCritical: false },
        { canonicalType: "wallArt", displayLabel: "framed posters", fixed: true, approximateLocation: "back wall", visuallyObserved: true, confidence: "high", functionCritical: null },
        { canonicalType: "windowBlind", displayLabel: "woven window blind", fixed: true, approximateLocation: "right-wall window", visuallyObserved: true, confidence: "high", functionCritical: null },
        { canonicalType: "ceilingLight", displayLabel: "ceiling-mounted track lighting", fixed: true, approximateLocation: "ceiling", visuallyObserved: true, confidence: "high", functionCritical: null },
        { canonicalType: "throwPillow", displayLabel: "assorted throw pillows", fixed: false, approximateLocation: "sectional", visuallyObserved: true, confidence: "high", functionCritical: false },
        { canonicalType: "throwBlanket", displayLabel: "light throw blanket", fixed: false, approximateLocation: "sectional", visuallyObserved: true, confidence: "high", functionCritical: false },
      ],
    };
    const recordedInitialConflicts = [
      ["V2_OPENING_CONFLICT", "Frame the existing right-wall window without covering or replacing the woven blind."],
      ["V2_INVALID_EXACT_PRESERVE", "Long media cabinetry and tall glass-front storage cases"],
      ["V2_INVALID_EXACT_PRESERVE", "Flat-screen television"],
      ["V2_INVALID_EXACT_PRESERVE", "Three movie-poster prints"],
      ["V2_INVALID_EXACT_PRESERVE", "Ceiling-mounted track lighting"],
      ["V2_INVENTED_ARCHITECTURE", "Reframe the three movie posters consistently in slim dark-bronze frames with warm off-white mats, then rehang them as one level, evenly spaced composition centered over the sectional."],
      ["V2_INVENTED_ARCHITECTURE", "Remove the existing gray sectional, pale rug, mismatched pillows, and lightweight white throw."],
      ["V2_INVENTED_ARCHITECTURE", "Edit the glass cabinets so functional storage is concealed below and only a few substantial objects remain visible above."],
    ] as const;
    const recordedCorrectedConflicts = [
      ["V2_CIRCULATION_CONFLICT", "Add vertical interest and an organic counterpoint without narrowing circulation or obstructing an opening."],
      ["V2_INVALID_EXACT_PRESERVE", "Long gray media cabinet on the left wall"],
      ["V2_INVALID_EXACT_PRESERVE", "Tall glass-front display cabinet on the left wall"],
      ["V2_INVALID_EXACT_PRESERVE", "Framed posters on the back wall"],
      ["V2_INVENTED_ARCHITECTURE", "Remove the observed gray sectional, large light patterned rug, assorted throw pillows, and light throw blanket to make way for the warmer replacement furnishings and textiles."],
    ] as const;
    expect(recordedInitialConflicts).toHaveLength(8);
    expect(recordedCorrectedConflicts).toHaveLength(5);

    const original = planFor(false, {
      exactExistingObjectsToKeep: [
        { object: "Long media cabinetry and tall glass-front storage cases", reason: "Keep storage." },
        { object: "Flat-screen television", reason: "Keep media function." },
        { object: "Three movie-poster prints", reason: "Keep personal art." },
        { object: "Ceiling-mounted track lighting", reason: "Keep existing lighting." },
      ],
      redesignExisting: [
        recordedInitialConflicts[5][1],
        recordedInitialConflicts[6][1],
        recordedInitialConflicts[7][1],
      ],
      designMoves: [{ instruction: recordedInitialConflicts[0][1], priority: "primary" }],
    });
    const corrected = planFor(false, {
      exactExistingObjectsToKeep: [
        { object: "Long gray media cabinet on the left wall", reason: "Keep storage." },
        { object: "Tall glass-front display cabinet on the left wall", reason: "Keep storage." },
        { object: "Framed posters on the back wall", reason: "Keep personal art." },
      ],
      redesignExisting: [recordedCorrectedConflicts[4][1]],
      designMoves: [{ instruction: recordedCorrectedConflicts[0][1], priority: "primary" }],
    });

    const originalReplay = validate(original, [candidate], [record], failedRoomAnalysis);
    expect(originalReplay, JSON.stringify(originalReplay))
      .toMatchObject({ status: "valid" });
    expect(validate(corrected, [candidate], [record], failedRoomAnalysis))
      .toMatchObject({ status: "valid" });
  });

  it("replays the newest correction-failed job from its immutable fixture", () => {
    const fixture = latestCorrectionFailure as unknown as {
      roomAnalysis: RoomAnalysis;
      initialPlan: DesignDirectorPlan;
      correctedPlan: DesignDirectorPlan;
      initialConflicts: Array<{ code: string }>;
      correctedConflicts: Array<{ code: string }>;
      eligibleCatalogCandidates: CatalogPromptItem[];
      roomDimensions?: V2ValidationInput["roomDimensions"];
    };
    expect(fixture.initialConflicts).toHaveLength(2);
    expect(fixture.correctedConflicts).toHaveLength(1);
    const records: V2CatalogRecord[] = fixture.eligibleCatalogCandidates.flatMap((item) =>
      item.id ? [{
        id: item.id,
        name: item.name,
        category: item.category,
        widthIn: item.widthIn,
        depthIn: item.depthIn,
        heightIn: item.heightIn,
        referenceImageAvailable:
          Boolean(item.primaryReferenceImage?.url ?? item.imageUrls?.[0]),
        available: true,
      }] : []);
    const replay = (plan: DesignDirectorPlan) => validateV2DesignDirectorPlan({
      plan,
      roomAnalysis: fixture.roomAnalysis,
      eligibleCatalogCandidates: fixture.eligibleCatalogCandidates,
      catalogRecords: records,
      roomDimensions: fixture.roomDimensions,
      permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
    });
    const initialReplay = replay(fixture.initialPlan);
    expect(initialReplay, JSON.stringify(initialReplay)).toMatchObject({ status: "valid" });
    const correctedReplay = replay(fixture.correctedPlan);
    expect(correctedReplay).toMatchObject({ status: "valid" });

    const withoutDisplayCabinet = {
      ...fixture.roomAnalysis,
      observedObjects: fixture.roomAnalysis.observedObjects?.filter((item) =>
        item.canonicalType !== "displayCabinet"),
    };
    expect(validateV2DesignDirectorPlan({
      plan: fixture.initialPlan,
      roomAnalysis: withoutDisplayCabinet,
      eligibleCatalogCandidates: fixture.eligibleCatalogCandidates,
      catalogRecords: records,
      permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
    })).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVALID_EXACT_PRESERVE" }),
      ]),
    });

    const wrongWindowWall = {
      ...fixture.correctedPlan,
      exactExistingObjectsToKeep: fixture.correctedPlan.exactExistingObjectsToKeep.map((kept) =>
        kept.object === "Window on the right wall"
          ? { ...kept, object: "Window on the left wall" }
          : kept),
    };
    expect(replay(wrongWindowWall)).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVALID_EXACT_PRESERVE" }),
      ]),
    });

    const carpetEvidence = {
      ...fixture.roomAnalysis,
      fixedElements: {
        ...fixture.roomAnalysis.fixedElements,
        flooring: {
          ...fixture.roomAnalysis.fixedElements.flooring,
          material: "carpet",
          description: "Warm low-pile carpet.",
        },
      },
    };
    expect(validateV2DesignDirectorPlan({
      plan: fixture.initialPlan,
      roomAnalysis: carpetEvidence,
      eligibleCatalogCandidates: fixture.eligibleCatalogCandidates,
      catalogRecords: records,
      permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
    })).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVALID_EXACT_PRESERVE" }),
      ]),
    });
  }, 20000);

  it("revalidates the persisted freestanding-console corrected plan without model calls or plan edits", () => {
    const fixture = millworkNegationCorrectionFailure as unknown as {
      metadata: { terminalFailureStage: string };
      roomAnalysis: RoomAnalysis;
      correctedPlan: DesignDirectorPlan;
      initialConflicts: Array<{ code: string; productId?: string }>;
      correctedConflicts: Array<{ code: string; affectedInstruction?: string }>;
      eligibleCatalogCandidates: CatalogPromptItem[];
      remainingEligibleCatalogCandidates: CatalogPromptItem[];
      remainingCatalogRecords: V2CatalogRecord[];
      roomDimensions: V2ValidationInput["roomDimensions"] | null;
      permissions: V2ValidationInput["permissions"];
    };
    const immutableBefore = JSON.stringify(fixture);
    expect(fixture.metadata.terminalFailureStage).toBe("corrected_validation");
    expect(fixture.correctedConflicts).toEqual([
      expect.objectContaining({
        code: "V2_UNSUPPORTED_INSTALLATION",
        affectedInstruction: expect.stringContaining("without introducing built-in millwork"),
      }),
    ]);
    const excludedIds = new Set(fixture.initialConflicts.flatMap((conflict) =>
      conflict.productId ? [conflict.productId] : []));
    expect(fixture.remainingEligibleCatalogCandidates).toEqual(
      fixture.eligibleCatalogCandidates.filter((item) => !excludedIds.has(item.id!)),
    );
    expect(fixture.correctedPlan.supportingDesign.some((item) =>
      item.item.includes("freestanding console") &&
      item.designPurpose.includes("without introducing built-in millwork"))).toBe(true);
    const result = validateV2DesignDirectorPlan({
      plan: fixture.correctedPlan,
      roomAnalysis: fixture.roomAnalysis,
      eligibleCatalogCandidates: fixture.remainingEligibleCatalogCandidates,
      catalogRecords: fixture.remainingCatalogRecords,
      roomDimensions: fixture.roomDimensions ?? undefined,
      permissions: fixture.permissions,
    });
    expect(result).toMatchObject({ status: "valid" });
    expect(JSON.stringify(fixture)).toBe(immutableBefore);
  });

  it("replays the actual newest bedroom fixture without model calls", () => {
    const fixture = latestBedroomCorrectionFailure as unknown as {
      roomAnalysis: RoomAnalysis;
      initialPlan: DesignDirectorPlan;
      correctedPlan: DesignDirectorPlan;
      eligibleCatalogCandidates: CatalogPromptItem[];
      initialConflicts: Array<{ code: string }>;
      correctedConflicts: Array<{ code: string }>;
    };
    const records: V2CatalogRecord[] = fixture.eligibleCatalogCandidates.flatMap((item) =>
      item.id ? [{
        id: item.id,
        name: item.name,
        category: item.category,
        widthIn: item.widthIn,
        depthIn: item.depthIn,
        heightIn: item.heightIn,
        referenceImageAvailable: Boolean(item.primaryReferenceImage?.url ?? item.imageUrls?.[0]),
        available: true,
      }] : []);
    const replay = (plan: DesignDirectorPlan) => validateV2DesignDirectorPlan({
      plan,
      roomAnalysis: fixture.roomAnalysis,
      eligibleCatalogCandidates: fixture.eligibleCatalogCandidates,
      catalogRecords: records,
      permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
    });
    const initial = replay(fixture.initialPlan);
    const corrected = replay(fixture.correctedPlan);
    expect(initial.status).toBe("objective_conflict");
    expect(fixture.initialConflicts.length).toBeGreaterThan(0);
    expect(corrected.status).toBe("objective_conflict");
    if (corrected.status === "objective_conflict") {
      // Remaining conflicts are reported rather than hidden. Check each
      // formerly false-positive family independently; a genuine pendant
      // shade conflict may remain because no shade child is observed.
      const affected = corrected.conflicts.map((conflict) =>
        conflict.affectedInstruction?.toLowerCase() ?? "");
      for (const pattern of [
        /trim|baseboard/,
        /bedding/,
        /patterned curtains|window treatment/,
        /install(?:ation)?[^\n]*(?:window|curtain)|(?:window|curtain)[^\n]*install/,
      ]) {
        expect(affected.some((instruction) => pattern.test(instruction))).toBe(false);
      }
    }
  });

  it("fails closed for uncertain or non-observed registry evidence", () => {
    const base = {
      ...analysis,
      observedObjects: [{
        canonicalType: "sectionalSofa",
        displayLabel: "sofa",
        fixed: false,
        visuallyObserved: false,
        confidence: "high" as const,
      }],
    };
    const result = validate(planFor(false, {
      exactExistingObjectsToKeep: [{ object: "sofa", reason: "Keep it." }],
    }), [candidate], [record], base);
    expect(result).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVALID_EXACT_PRESERVE", evidenceStatus: "uncertain" }),
      ]),
    });
  });

  it.each(["living room", "bedroom", "dining room", "home office"])(
    "keeps room-agnostic observed-object validation for %s",
    (roomType) => {
      const room = {
        ...analysis,
        observedRoomType: roomType,
        existingFurnishings: [],
        observedObjects: [{
          canonicalType: "table",
          displayLabel: "observed table",
          fixed: false,
          visuallyObserved: true,
          confidence: "medium" as const,
        }],
      };
      expect(validate(planFor(false, {
        exactExistingObjectsToKeep: [{ object: "observed table", reason: "Keep it." }],
      }), [candidate], [record], room)).toMatchObject({ status: "valid" });
    },
  );

  it("handles finish polarity and separates replacement operations", () => {
    for (const instruction of [
      "Leave the finish unchanged.",
      "Do not repaint cabinetry.",
      "Preserve the cabinet as-is.",
      "Keep the current finish.",
      "Do not refinish the wood.",
      "No finish change.",
      "Leave the finish unchanged but repaint cabinetry mushroom.",
    ]) {
      const result = validate(planFor(false, { redesignExisting: [instruction] }));
      if (instruction.startsWith("Leave the finish unchanged but")) {
        expect(result).toMatchObject({ status: "valid" });
      } else {
        expect(result, instruction).toMatchObject({ status: "valid" });
      }
    }
    expect(validate(planFor(false, { redesignExisting: ["Repaint cabinetry mushroom."] }))
      .status).toBe("valid");
    for (const instruction of [
      "Replace cabinet counter.",
      "Introduce a new countertop.",
      "Swap the counter surface.",
    ]) {
      const result = validate(planFor(false, { redesignExisting: [instruction] }));
      expect(result).toMatchObject({
        status: "objective_conflict",
        conflicts: expect.arrayContaining([
          expect.objectContaining({ operation: "counter replacement" }),
        ]),
      });
    }
    expect(validate(planFor(false, { redesignExisting: ["Replace the cabinet hardware."] }))
      .status).toBe("valid");
    expect(validateV2DesignDirectorPlan({
      plan: planFor(false, {
        redesignExisting: ["Leave the cabinet finish unchanged but repaint the cabinetry mushroom."],
      }),
      roomAnalysis: analysis,
      eligibleCatalogCandidates: [candidate],
      catalogRecords: [record],
      permissions: {
        ...DEFAULT_V2_REDESIGN_PERMISSIONS,
        editableFixedFinishes: {
          ...DEFAULT_V2_REDESIGN_PERMISSIONS.editableFixedFinishes,
          woodFinish: false,
        },
      },
    })).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({
          code: "V2_UNAUTHORIZED_FINISH_CHANGE",
          operation: "finish edit",
        }),
      ]),
    });
  });

  it("scopes finish negation across punctuation and coordination", () => {
    const disabled = {
      ...DEFAULT_V2_REDESIGN_PERMISSIONS,
      editableFixedFinishes: { ...DEFAULT_V2_REDESIGN_PERMISSIONS.editableFixedFinishes, woodFinish: false },
    };
    for (const instruction of [
      "Do not paint and refinish cabinetry.",
      "Do not paint; refinish cabinetry.",
      "Do not paint, refinish cabinetry.",
    ]) {
      expect(validate(planFor(false, { redesignExisting: [instruction] }), [candidate], [record], analysis, disabled), instruction)
        .toMatchObject({ status: "valid" });
    }
    for (const instruction of [
      "Leave finish unchanged, repaint cabinetry mushroom.",
      "Leave finish unchanged; repaint cabinetry mushroom.",
      "Leave finish unchanged, however repaint cabinetry mushroom.",
      "Leave finish unchanged but repaint cabinetry mushroom.",
    ]) {
      expect(validate(planFor(false, { redesignExisting: [instruction] }), [candidate], [record], analysis, disabled))
        .toMatchObject({
          status: "objective_conflict",
          conflicts: expect.arrayContaining([
            expect.objectContaining({ code: "V2_UNAUTHORIZED_FINISH_CHANGE" }),
          ]),
        });
    }
  });

  it("supplies complete conservative context for every objective conflict", () => {
    const result = validate(planFor(false, {
      redesignExisting: ["Replace cabinet counter."],
    }));
    expect(result.status).toBe("objective_conflict");
    if (result.status === "objective_conflict") {
      for (const conflict of result.conflicts) {
        expect(conflict).toEqual(expect.objectContaining({
          canonicalTarget: expect.any(String),
          operation: expect.any(String),
          authoritativeSourceFact: expect.any(String),
          allowedOperations: expect.any(Array),
          disallowedOperations: expect.any(Array),
          issueType: expect.any(String),
        }));
      }
    }
  });

  it.each([
    "Replace the built-in cabinetry.",
    "Swap the cabinet doors.",
    "Reconstruct the millwork.",
    "Remove the built-in cabinet.",
  ])("rejects unauthorized cabinetry geometry operation: %s", (instruction) => {
    const result = validate(planFor(false, { redesignExisting: [instruction] }));
    expect(result).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({
          code: "V2_INVENTED_ARCHITECTURE",
          operation: "geometry/construction",
          issueType: "geometry",
        }),
      ]),
    });
  });

  it("allows cabinetry construction only when millwork permission is explicit", () => {
    expect(validate(planFor(false, { redesignExisting: ["Replace the built-in cabinetry."] }))
      .status).toBe("objective_conflict");
    expect(validate(planFor(false, { redesignExisting: ["Replace the built-in cabinetry."] }), [candidate], [record], analysis)
      .status).toBe("objective_conflict");
    expect(validateV2DesignDirectorPlan({
      plan: planFor(false, { redesignExisting: ["Replace the built-in cabinetry."] }),
      roomAnalysis: analysis,
      eligibleCatalogCandidates: [candidate],
      catalogRecords: [record],
      permissions: {
        ...DEFAULT_V2_REDESIGN_PERMISSIONS,
        construction: { ...DEFAULT_V2_REDESIGN_PERMISSIONS.construction, millwork: true },
      },
    }).status).toBe("valid");
  });

  it("respects cabinetry geometry negation while rejecting a later affirmative operation", () => {
    for (const instruction of [
      "Do not replace the built-in cabinetry.",
      "Preserve the cabinets without removing or reconstructing them.",
      "Do not alter the cabinetry.",
      "Avoid rebuilding or relocating the millwork.",
      "Replace the cabinet hardware.",
    ]) {
      expect(validate(planFor(false, { redesignExisting: [instruction] })), instruction)
        .toMatchObject({ status: "valid" });
    }
    expect(validate(planFor(false, {
      redesignExisting: [
        "Do not remove the built-in cabinetry, but replace the cabinet beside it.",
      ],
    }))).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({
          code: "V2_INVENTED_ARCHITECTURE",
          operation: "geometry/construction",
        }),
      ]),
    });
    for (const instruction of [
      "Do not remove the cabinetry; rebuild the millwork.",
      "Replace the cabinet hardware but rebuild the cabinetry.",
    ]) {
      expect(validate(planFor(false, { redesignExisting: [instruction] })), instruction)
        .toMatchObject({
          status: "objective_conflict",
          conflicts: expect.arrayContaining([
            expect.objectContaining({
              code: "V2_INVENTED_ARCHITECTURE",
              operation: "geometry/construction",
            }),
          ]),
        });
    }
    expect(validate(planFor(false, {
      redesignExisting: ["Replace the sofa but preserve the built-in cabinetry."],
    }))).toMatchObject({ status: "valid" });
    for (const instruction of [
      "Keep the built-in cabinetry intact, and replace the sofa.",
      "Preserve the cabinets; replace the sofa.",
    ]) {
      expect(validate(planFor(false, { redesignExisting: [instruction] })), instruction)
        .toMatchObject({ status: "valid" });
    }
  });

  it("rejects eligible catalog identities disguised as supporting design", () => {
    expect(validate(planFor(false, {
      supportingDesign: [{
        item: "Shallow Console",
        placementIntent: "Place against the back wall.",
        designPurpose: "Add storage.",
      }],
    }))).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_INVALID_CATALOG_ID" }),
      ]),
    });
  });

  it("applies opening, circulation, and installation truth checks to supporting design", () => {
    for (const [placementIntent, code] of [
      ["Place a basket across the door opening.", "V2_OPENING_CONFLICT"],
      ["Let a lounge chair obstruct the circulation path.", "V2_CIRCULATION_CONFLICT"],
      ["Rewire the electrical junction for a wall lamp.", "V2_UNSUPPORTED_INSTALLATION"],
    ] as const) {
      expect(validate(planFor(false, {
        supportingDesign: [{
          item: "supporting design object",
          placementIntent,
          designPurpose: "Complete the room.",
        }],
      }))).toMatchObject({
        status: "objective_conflict",
        conflicts: expect.arrayContaining([expect.objectContaining({ code })]),
      });
    }
  });

  describe("clause-scoped supporting installation checks", () => {
    const supportFor = (instruction: string, field: "item" | "placementIntent" | "designPurpose") =>
      planFor(false, {
        supportingDesign: [{
          item: "low freestanding oak console",
          placementIntent: "Place against the back wall.",
          designPurpose: "Provide closed storage.",
          [field]: instruction,
        }],
      });

    it.each([
      "Provide closed storage without introducing built-in millwork.",
      "Use a freestanding cabinet, not built-in cabinetry.",
      "Use a non-built-in cabinet.",
      "Do not introduce built-in storage.",
      "Avoid installing floor-to-ceiling shelving.",
      "Use plug-in lamps without altering electrical wiring.",
      "No new plumbing pipes are needed.",
      "Place a console without adding built-in cabinetry, and use a plug-in lamp.",
      "Install no new electrical wiring.",
      "Use a console without any new built-in cabinetry.",
    ])("allows an explicit non-construction description: %s", (instruction) => {
      for (const field of ["item", "placementIntent", "designPurpose"] as const) {
        expect(validate(supportFor(instruction, field)), `${field}: ${instruction}`)
          .toMatchObject({ status: "valid" });
      }
    });

    it.each([
      "Install built-in cabinets.",
      "floor-to-ceiling built-in bookcase",
      "Use built-in storage without adding electrical wiring.",
      "Without introducing built-in millwork, install new electrical wiring.",
      "Avoid built-in shelving but install new plumbing pipes.",
      "Do not introduce built-in millwork; add built-in cabinetry.",
      "Do not install electrical wiring, and run new plumbing pipes.",
      "Avoid plumbing work while adding a hardwired sconce.",
      "Install new electrical wiring without introducing built-in millwork.",
      "Run new plumbing pipes without introducing built-in millwork.",
      "Not only built-in cabinetry but also a console.",
      "Not without built-in cabinetry.",
      "Avoid built-in millwork and use built-in cabinetry instead.",
      "Use a console that is not dark with built-in storage.",
      "Use a console that is not dark and install new electrical wiring.",
      "Use no clutter with a lamp and run new plumbing pipes.",
      "Avoid built-in millwork with built-in cabinetry instead.",
    ])("keeps an affirmative construction request blocked: %s", (instruction) => {
      for (const field of ["item", "placementIntent", "designPurpose"] as const) {
        expect(validate(supportFor(instruction, field)), `${field}: ${instruction}`)
          .toMatchObject({
            status: "objective_conflict",
            conflicts: expect.arrayContaining([
              expect.objectContaining({ code: "V2_UNSUPPORTED_INSTALLATION" }),
            ]),
          });
      }
    });
  });

  it("rejects explicit support-item fit, construction, and required-function conflicts", () => {
    for (const [item, placementIntent, code] of [
      [
        "a 20 foot wide freestanding shelving unit",
        "Place it along the back wall.",
        "V2_PHYSICAL_FIT_CONFLICT",
      ],
      [
        "floor-to-ceiling built-in bookcase",
        "Construct it on the back wall.",
        "V2_UNSUPPORTED_INSTALLATION",
      ],
      [
        "large lounge chair",
        "Place it to block the workstation.",
        "V2_REQUIRED_FUNCTION_LOST",
      ],
    ] as const) {
      expect(validate(planFor(false, {
        supportingDesign: [{
          item,
          placementIntent,
          designPurpose: "Complete the composition.",
        }],
      }))).toMatchObject({
        status: "objective_conflict",
        conflicts: expect.arrayContaining([expect.objectContaining({ code })]),
      });
    }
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