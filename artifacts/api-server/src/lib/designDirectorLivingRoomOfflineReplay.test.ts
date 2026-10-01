import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import snapshot from "./fixtures/design-director-v2-living-room-source-conflicts.json";
import type { CatalogPromptItem } from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
  evaluateV2DesignDirectorPlan,
  type V2CatalogRecord,
} from "./designDirectorValidationV2.js";

const roomAnalysis = snapshot.roomAnalysis as unknown as RoomAnalysis;
const originalPlan = snapshot.originalPlan as unknown as DesignDirectorPlan;
const candidates = snapshot.eligibleCatalogCandidates as unknown as CatalogPromptItem[];
const catalogRecords = snapshot.catalogRecords as unknown as V2CatalogRecord[];
const rugId = "b8e64e31-8bc5-4890-9564-029d330a98c3";
const evaluate = (plan: DesignDirectorPlan) => evaluateV2DesignDirectorPlan({
  plan, roomAnalysis, eligibleCatalogCandidates: candidates, catalogRecords,
  permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
});

function sourceVerifiedCopy(): DesignDirectorPlan {
  // Proposal only: never mutate the immutable fixture or the actual failed job.
  // Retain art beside the TV because only art above it is source-verified.
  const plan = structuredClone(originalPlan);
  plan.redesignExisting = plan.redesignExisting.flatMap((instruction) => {
    if (instruction.startsWith("Replace the burgundy ottoman")) return [
      "Replace the observed Round ottoman coffee table with the sculptural oak-and-stone coffee table; carry rust back only through a restrained textile accent.",
    ];
    if (instruction.startsWith("Remove the small mismatched gallery frames")) return [
      "Remove the observed Framed wall art above the television.",
      "Remove the observed Decorative metal wall piece above the arched opening.",
    ];
    return [instruction];
  });
  return plan;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Offline replay forbids provider calls"); }));
});
afterEach(() => vi.unstubAllGlobals());

describe("immutable living-room source-conflict replay", () => {
  it("checks actual source evidence before proposing movable object corrections", () => {
    expect(roomAnalysis.observedObjects).toEqual(expect.arrayContaining([
      expect.objectContaining({
        displayLabel: "Round ottoman coffee table", canonicalType: "coffee_table",
        visuallyObserved: true, confidence: "high", fixed: false,
      }),
      expect.objectContaining({
        displayLabel: "Framed wall art", approximateLocation: "back-wall above TV",
        visuallyObserved: true, confidence: "high", fixed: false,
      }),
      expect.objectContaining({
        displayLabel: "Decorative metal wall piece",
        approximateLocation: "left wall above arched opening",
        visuallyObserved: true, confidence: "high", fixed: false,
      }),
    ]));
    expect(roomAnalysis.observedObjects!.some((object) =>
      /\b(curtain|drape)\b/i.test(`${object.canonicalType} ${object.displayLabel}`))).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the exact rug blocked even though its catalog metadata retains an image key", () => {
    expect(candidates.find((item) => item.id === rugId)!.imageUrls).toEqual([]);
    expect(catalogRecords.find((item) => item.id === rugId)!.referenceImageAvailable).toBe(true);
    const result = evaluate(originalPlan);
    expect(result.result).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_MISSING_PRODUCT_REFERENCE", productId: rugId }),
      ]),
    });
    expect(result.diagnostics.selectedCatalogProductIds).toEqual([rugId]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("revalidates an evidence-scoped copy without inventing curtains, substituting products, or changing source architecture", () => {
    const before = JSON.stringify(snapshot);
    const copy = sourceVerifiedCopy();
    const result = evaluate(copy);
    expect(copy.catalogSelections).toEqual(originalPlan.catalogSelections);
    expect(copy.catalogDecisions).toEqual(originalPlan.catalogDecisions);
    expect(result.diagnostics.architectureGeometryLocked).toBe(true);
    expect(result.result).toMatchObject({
      status: "objective_conflict",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ code: "V2_MISSING_PRODUCT_REFERENCE", productId: rugId }),
        expect.objectContaining({
          code: "V2_INVENTED_ARCHITECTURE", issueType: "evidence",
          affectedInstruction: "Replace the blue window curtains with full-height flax linen panels.",
        }),
      ]),
    });
    expect(result.result.status).toBe("objective_conflict");
    if (result.result.status === "objective_conflict") {
      expect(result.result.conflicts).toHaveLength(2);
      expect(result.result.conflicts.some((conflict) =>
        conflict.issueType === "geometry")).toBe(false);
    }
    expect(JSON.stringify(snapshot)).toBe(before);
    expect(fetch).not.toHaveBeenCalled();
  });
});