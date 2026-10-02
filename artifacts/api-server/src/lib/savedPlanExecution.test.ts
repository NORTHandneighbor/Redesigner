import { describe, expect, it } from "vitest";
import { assertSavedPlanExecution, hasSavedPlanExecution, savedPlanHash } from "./savedPlanExecution.js";

const sourceId = "576ec86a-747e-41b0-9ec1-f3f3adfb3c19";
function job() {
  const plan = { catalogSelections: [{ productId: "product-1", role: "rug" }], designMoves: [] };
  return {
    id: "cebb105f-7a27-447d-aaef-236e1005b024", designDirectorPlan: plan,
    designDirectorValidation: { status: "valid" },
    candidateSnapshot: {
      executionPolicy: { mode: "single-attempt", automaticRetries: false },
      savedPlanExecution: { sourceJobId: sourceId, planHash: savedPlanHash(plan) },
    },
  };
}
describe("Explicit saved-plan single-render authorization", () => {
  it("accepts a distinct immutable new execution", () => {
    const value = job(); const before = JSON.stringify(value);
    expect(hasSavedPlanExecution(value)).toBe(true);
    expect(() => assertSavedPlanExecution(value)).not.toThrow();
    expect(JSON.stringify(value)).toBe(before);
  });
  it("hashes JSONB key ordering consistently", () => {
    expect(savedPlanHash({ a: 1, b: [{ c: 2, d: 3 }] }))
      .toBe(savedPlanHash({ b: [{ d: 3, c: 2 }], a: 1 }));
  });
  for (const mutation of ["plan", "validation", "source", "policy", "marker"]) {
    it(`refuses changed ${mutation} without falling back to planning`, () => {
      const value = job();
      if (mutation === "plan") value.designDirectorPlan.catalogSelections[0]!.role = "flooring";
      if (mutation === "validation") value.designDirectorValidation.status = "failed";
      if (mutation === "source") value.candidateSnapshot.savedPlanExecution.sourceJobId = value.id;
      if (mutation === "policy") value.candidateSnapshot.executionPolicy.mode = "automatic";
      if (mutation === "marker") value.candidateSnapshot.savedPlanExecution.planHash = "";
      expect(hasSavedPlanExecution(value)).toBe(true);
      expect(() => assertSavedPlanExecution(value)).toThrow();
    });
  }
  it("does not alter the normal pipeline's dispatch", () => {
    expect(hasSavedPlanExecution({ candidateSnapshot: {} })).toBe(false);
  });
});