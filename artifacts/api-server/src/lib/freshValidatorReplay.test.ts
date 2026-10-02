import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  freshValidatorReplayCases,
  replayFreshValidator,
} from "./freshValidatorReplay.js";
import { evaluateV2DesignDirectorPlan, type V2ObjectiveConflict, type V2ValidationInput } from "./designDirectorValidationV2.js";

const fixture = JSON.parse(readFileSync(
  new URL("./__fixtures__/fresh-validator-failed-plan.json", import.meta.url), "utf8",
)) as { input: V2ValidationInput; historical: V2ObjectiveConflict[] };

describe("Immutable saved fresh-plan validator replay", () => {
  const networkGuard = vi.fn(() => { throw new Error("Offline validation must not call providers or fetch images."); });
  beforeAll(() => vi.stubGlobal("fetch", networkGuard));
  afterEach(() => expect(networkGuard).not.toHaveBeenCalled());
  afterAll(() => vi.unstubAllGlobals());
  it("resolves all 18 recorded conflicts, including all 11 catalog-reference conflicts", () => {
    const result = replayFreshValidator(fixture.input, fixture.historical);
    expect(result.historicalConflictCount).toBe(18);
    expect(result.historicalCatalogConflictCount).toBe(11);
    expect(result.baseline).toMatchObject({ status: "valid", conflicts: [] });
    expect(result.conflictReview.every(conflict => conflict.resolved)).toBe(true);
    expect(result.inputUnchanged).toBe(true);
    expect(result.allPassed).toBe(true);
  });
  for (const test of freshValidatorReplayCases(fixture.input)) {
    it(test.name, () => {
      const result = evaluateV2DesignDirectorPlan(structuredClone(test.input));
      expect(result.result.status).toBe(test.shouldPass ? "valid" : "objective_conflict");
      if (test.expectedCode && result.result.status === "objective_conflict") {
        expect(result.result.conflicts.map(conflict => conflict.code)).toContain(test.expectedCode);
      }
    });
  }
});