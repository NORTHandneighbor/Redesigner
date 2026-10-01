import { describe, expect, it } from "vitest";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import {
  evaluateV2DesignDirectorPlan,
  type V2CatalogRecord,
} from "./designDirectorValidationV2.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import type { CatalogPromptItem } from "./interiorRestyle.js";
import {
  buildSemanticSourceRegistry,
  normalizeSemanticOperation,
  normalizeSemanticOperations,
} from "./semanticOperationRegistry.js";

const observedObjects: NonNullable<RoomAnalysis["observedObjects"]> = [
  {
    canonicalType: "coffee_table",
    displayLabel: "Round ottoman coffee table",
    fixed: false,
    approximateLocation: "center of seating area",
    visuallyObserved: true,
    confidence: "high",
  },
  {
    canonicalType: "artwork",
    displayLabel: "Framed wall art",
    fixed: false,
    approximateLocation: "back-wall above TV",
    visuallyObserved: true,
    confidence: "high",
  },
  {
    canonicalType: "wall_decor",
    displayLabel: "Decorative metal wall piece",
    fixed: false,
    approximateLocation: "left wall above arched opening",
    visuallyObserved: true,
    confidence: "high",
  },
  {
    canonicalType: "window",
    displayLabel: "Large window",
    fixed: true,
    approximateLocation: "right wall",
    visuallyObserved: true,
    confidence: "high",
  },
  {
    canonicalType: "archway",
    displayLabel: "Arched opening",
    fixed: true,
    approximateLocation: "left wall",
    visuallyObserved: true,
    confidence: "high",
  },
];

const analysis: RoomAnalysis = {
  version: 1,
  observedRoomType: "living room",
  shape: "rectangular",
  proportions: "balanced",
  estimatedFloorAreaSqFt: 260,
  estimatedCeilingHeightFt: 10,
  confidence: "high",
  fixedElements: {
    flooring: {
      material: "tile",
      tone: "warm",
      value: "mid",
      description: "Large-format tile flooring",
    },
    wallFinish: { color: "taupe beige", value: "mid", undertone: "warm" },
    trimAndMillwork: "White baseboards and ceiling trim",
    builtIns: [],
    permanentFeatures: ["Arched opening on left wall"],
  },
  naturalLight: { direction: "right", strength: "bright", quality: "warm" },
  openings: {
    windows: [{ wallId: "right-wall", normalizedX: 0.58, normalizedWidth: 0.28 }],
    doors: [],
  },
  focalWall: { wallId: "back-wall", rationale: "Television wall" },
  circulationPaths: [],
  existingFurnishings: ["round ottoman/coffee table"],
  observedObjects,
  functionCriticalItems: [],
  constraints: [],
  capacity: { recommendedPieceCount: { min: 4, max: 7 }, rationale: "Living room" },
};

function planFor(redesignExisting: string[]): DesignDirectorPlan {
  return {
    roomType: "living room",
    designIntent: "Create a restrained living room.",
    functionalRequirements: ["Maintain comfortable seating and circulation."],
    transformationLevel: "moderate",
    catalogSelections: [],
    catalogDecisions: [],
    supportingDesign: [],
    exactExistingObjectsToKeep: [],
    redesignExisting,
    designMoves: [],
    materialDirection: "Warm, natural materials.",
    lightingDirection: "Preserve useful daylight.",
    stylingDirection: "Keep styling restrained.",
    wholeRoomAssessment: {
      status: "resolved",
      rationale: "The room is complete.",
      compositionAssessment: "The room is intentionally composed.",
    },
  };
}

function validateInstructions(
  redesignExisting: string[],
  roomAnalysis: RoomAnalysis = analysis,
) {
  return evaluateV2DesignDirectorPlan({
    plan: planFor(redesignExisting),
    roomAnalysis,
    eligibleCatalogCandidates: [],
    catalogRecords: [],
  }).result;
}

function validatePlan(
  plan: DesignDirectorPlan,
  roomAnalysis: RoomAnalysis = analysis,
  eligibleCatalogCandidates: CatalogPromptItem[] = [],
  catalogRecords: V2CatalogRecord[] = [],
) {
  return evaluateV2DesignDirectorPlan({
    plan,
    roomAnalysis,
    eligibleCatalogCandidates,
    catalogRecords,
  }).result;
}

function conflicts(result: ReturnType<typeof validateInstructions>) {
  return result.status === "objective_conflict" ? result.conflicts : [];
}

describe("offline living-room semantic source evidence", () => {
  it("matches an ottoman only when the observed coffee-table evidence actually names an ottoman", () => {
    const registry = buildSemanticSourceRegistry(analysis);
    expect(registry.resolveTarget("burgundy ottoman").status).toBe("valid");
    expect(validateInstructions([
      "Replace the burgundy ottoman with a sculptural oak-and-stone coffee table.",
    ]).status).toBe("valid");

    const ordinaryTableAnalysis = {
      ...analysis,
      observedObjects: observedObjects.map((object) =>
        object.canonicalType === "coffee_table"
          ? { ...object, displayLabel: "Round coffee table" }
          : object),
    };
    const ordinaryTableRegistry = buildSemanticSourceRegistry(ordinaryTableAnalysis);
    expect(ordinaryTableRegistry.resolveTarget("burgundy ottoman").status).toBe("absent");
    expect(ordinaryTableRegistry.resolveTarget("coffee table").status).toBe("valid");
    expect(validateInstructions([
      "Replace the burgundy ottoman with a sculptural oak-and-stone coffee table.",
    ], ordinaryTableAnalysis)).toMatchObject({ status: "objective_conflict" });
  });

  it("uses the observed art and metal-decor identities without treating them as architecture", () => {
    const registry = buildSemanticSourceRegistry(analysis);
    expect(registry.resolveTarget("gallery frame").objects[0]?.canonicalType).toBe("wall-art");
    expect(registry.resolveTarget("decorative metal scroll").objects[0]?.canonicalType)
      .toBe("wall-decor");
    expect(registry.resolveTarget("decorative metal wall piece").objects[0]?.canonicalType)
      .toBe("wall-decor");
    expect(registry.resolveTarget("decorative metal wall piece").objects[0]?.canonicalType)
      .not.toBe("wall-finish");
    expect(registry.resolveTarget("window frame").status).toBe("absent");

    const galleryAndScroll =
      "Remove the small mismatched gallery frames above and beside the television and remove the decorative metal scroll above the arch.";
    const normalized = normalizeSemanticOperations(galleryAndScroll, registry);
    expect(normalized).toHaveLength(2);
    expect(normalized[0]).toMatchObject({
      operation: "remove",
      targetCanonicalType: "wall-art",
      targetStatus: "absent",
    });
    expect(normalized[1]).toMatchObject({
      operation: "remove",
      targetCanonicalType: "wall-decor",
      targetStatus: "valid",
    });

    const result = validateInstructions([galleryAndScroll]);
    expect(conflicts(result).some((conflict) =>
      conflict.canonicalTarget === "wall-art" && conflict.evidenceStatus === "absent"))
      .toBe(true);
    expect(conflicts(result).some((conflict) =>
      conflict.canonicalTarget === "wall-decor" && conflict.evidenceStatus === "absent"))
      .toBe(false);
  });

  it("keeps absent and low-confidence art evidence fail-closed", () => {
    const registry = buildSemanticSourceRegistry(analysis);
    expect(registry.resolveTarget("gallery frames beside the television").status).toBe("absent");

    const uncertainAnalysis = {
      ...analysis,
      observedObjects: observedObjects.map((object) =>
        object.canonicalType === "artwork"
          ? { ...object, confidence: "low" as const }
          : object),
    };
    const uncertainRegistry = buildSemanticSourceRegistry(uncertainAnalysis);
    expect(uncertainRegistry.resolveTarget("gallery frame").status).toBe("uncertain");

    const absentAnalysis = {
      ...analysis,
      observedObjects: observedObjects.filter((object) => object.canonicalType !== "artwork"),
    };
    expect(buildSemanticSourceRegistry(absentAnalysis)
      .resolveTarget("gallery frame").status).toBe("absent");
  });

  it("does not misclassify window-treatment replacement as geometry, but keeps missing evidence", () => {
    const absentTarget = normalizeSemanticOperation(
      "Replace the blue window curtains with full-height flax linen panels.",
      buildSemanticSourceRegistry(analysis),
    );
    expect(absentTarget).toMatchObject({
      targetCanonicalType: "curtain",
      targetStatus: "absent",
      geometryMutation: false,
    });
    const result = validateInstructions([
      "Replace the blue window curtains with full-height flax linen panels.",
    ]);
    expect(conflicts(result).some((conflict) =>
      conflict.issueType === "evidence" && conflict.canonicalTarget === "curtain"))
      .toBe(true);
    expect(conflicts(result).some((conflict) =>
      conflict.issueType === "geometry" &&
      /alter locked architecture geometry/i.test(conflict.message)))
      .toBe(false);
  });

  it("permits an observed movable curtain replacement and blocks fixed or mixed geometry actions", () => {
    const withMovableCurtains: RoomAnalysis = {
      ...analysis,
      observedObjects: [
        ...observedObjects,
        {
          canonicalType: "curtain",
          displayLabel: "Blue window curtains",
          fixed: false,
          approximateLocation: "right wall window",
          visuallyObserved: true,
          confidence: "high",
        },
      ],
    };
    const replaceCurtains = "Replace the blue window curtains with flax linen panels.";
    expect(normalizeSemanticOperation(
      replaceCurtains,
      buildSemanticSourceRegistry(withMovableCurtains),
    )).toMatchObject({ targetStatus: "valid", fixed: false, geometryMutation: false });
    expect(validateInstructions([replaceCurtains], withMovableCurtains).status).toBe("valid");
    expect(validateInstructions([
      "Restyle the blue window curtains.",
    ], withMovableCurtains).status).toBe("valid");

    const withFixedCurtains: RoomAnalysis = {
      ...withMovableCurtains,
      observedObjects: withMovableCurtains.observedObjects!.map((object) =>
        object.canonicalType === "curtain" ? { ...object, fixed: true } : object),
    };
    expect(normalizeSemanticOperation(
      replaceCurtains,
      buildSemanticSourceRegistry(withFixedCurtains),
    ).geometryMutation).toBe(true);

    for (const mixed of [
      "Replace the blue window curtains with flax linen panels and enlarge the window.",
      "Replace the blue window curtains with flax linen panels, enlarge the window.",
      "Replace the blue window curtains with flax linen panels and remove the wall.",
      "Replace the blue window curtains with flax linen panels and add a new opening.",
      "Replace the blue window curtains with a new window.",
      "Replace the blue window curtains with a large window.",
      "Replace the blue window curtains with a sliding glass door.",
      "Replace the blue window curtains with generic panels.",
    ]) {
      const operations = normalizeSemanticOperations(mixed, buildSemanticSourceRegistry(withMovableCurtains));
      expect(operations.some((operation) => operation.geometryMutation), mixed).toBe(true);
      expect(conflicts(validateInstructions([mixed], withMovableCurtains))
        .some((conflict) => conflict.issueType === "geometry"), mixed).toBe(true);
    }
  });

  it("catches mixed fixed-geometry actions in every actionable plan field", () => {
    const mixed = "Replace the round ottoman coffee table and raise the ceiling.";
    const registry = buildSemanticSourceRegistry(analysis);
    for (const instruction of [
      mixed,
      "Replace the round ottoman coffee table and lower the ceiling.",
      "Replace the round ottoman coffee table and raise the floor.",
      "Replace the round ottoman coffee table and enlarge the window.",
      "Replace the round ottoman coffee table and shrink the window opening.",
      "Replace the round ottoman coffee table and widen the window opening.",
      "Replace the round ottoman coffee table and narrow the doorway.",
    ]) {
      const operations = normalizeSemanticOperations(instruction, registry);
      expect(operations).toHaveLength(2);
      expect(operations[1], instruction).toMatchObject({ geometryMutation: true });
      expect(validateInstructions([instruction]).status).toBe("objective_conflict");
    }

    const designMovePlan = planFor([]);
    designMovePlan.designMoves = [{ instruction: mixed, priority: "primary" }];
    expect(conflicts(validatePlan(designMovePlan)).some((conflict) =>
      conflict.issueType === "geometry")).toBe(true);

    const supportingPlan = planFor([]);
    supportingPlan.supportingDesign = [{
      item: "A sculptural coffee table",
      placementIntent: mixed,
      designPurpose: "Connect the seating composition.",
    }];
    expect(conflicts(validatePlan(supportingPlan)).some((conflict) =>
      conflict.issueType === "geometry")).toBe(true);

    const catalogPlan = planFor([]);
    const candidate: CatalogPromptItem = {
      id: "offline-coffee-table",
      name: "Oak coffee table",
      category: "coffee table",
      imageUrls: ["https://example.test/oak-coffee-table.jpg"],
    };
    catalogPlan.catalogSelections = [{
      productId: candidate.id!,
      role: "coffee table",
      placementIntent: mixed,
      designPurpose: "Connect the seating composition.",
    }];
    catalogPlan.catalogDecisions = [{
      productId: candidate.id!,
      decision: "selected",
      rationale: "Exact eligible catalog selection.",
    }];
    const record: V2CatalogRecord = {
      id: candidate.id!,
      name: candidate.name,
      category: candidate.category,
      referenceImageAvailable: true,
      available: true,
    };
    expect(conflicts(validatePlan(catalogPlan, analysis, [candidate], [record]))
      .some((conflict) => conflict.issueType === "geometry")).toBe(true);
  });

  it("requires source evidence for restyling an existing object, including legacy analysis", () => {
    expect(validateInstructions([
      "Restyle the nonexistent blue window curtains.",
    ]).status).toBe("objective_conflict");

    const absentLegacyAnalysis: RoomAnalysis = {
      ...analysis,
      observedObjects: undefined,
      existingFurnishings: ["Existing sofa"],
    };
    expect(validateInstructions([
      "Restyle the blue window curtains.",
    ], absentLegacyAnalysis).status).toBe("objective_conflict");

    const observedLegacyAnalysis: RoomAnalysis = {
      ...absentLegacyAnalysis,
      existingFurnishings: ["Existing sofa", "Blue window curtains"],
    };
    expect(validateInstructions([
      "Restyle the blue window curtains.",
    ], observedLegacyAnalysis).status).toBe("valid");
  });

  it("verifies wall-art landmarks and counts only distinct verified gallery frames", () => {
    const wrongLandmark = validateInstructions([
      "Remove the framed wall art above the arched opening.",
    ]);
    expect(conflicts(wrongLandmark).some((conflict) =>
      conflict.canonicalTarget === "wall-art" &&
      conflict.evidenceStatus === "absent")).toBe(true);

    const oneVerifiedOneUncertain: RoomAnalysis = {
      ...analysis,
      observedObjects: [
        ...observedObjects,
        {
          canonicalType: "artwork",
          displayLabel: "Second framed wall art",
          fixed: false,
          approximateLocation: "right wall",
          visuallyObserved: true,
          confidence: "low",
        },
      ],
    };
    expect(buildSemanticSourceRegistry(oneVerifiedOneUncertain)
      .resolveTarget("gallery frames").status).toBe("absent");
    expect(validateInstructions([
      "Remove the gallery frames.",
    ], oneVerifiedOneUncertain).status).toBe("objective_conflict");
    const twoVerified: RoomAnalysis = {
      ...oneVerifiedOneUncertain,
      observedObjects: oneVerifiedOneUncertain.observedObjects!.map((object) =>
        object.displayLabel === "Second framed wall art"
          ? { ...object, confidence: "high" as const }
          : object),
    };
    expect(buildSemanticSourceRegistry(twoVerified)
      .resolveTarget("gallery frames").status).toBe("valid");
  });
});