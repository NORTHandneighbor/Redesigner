import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  freshValidatorReplayCases,
  replayFreshValidator,
} from "./freshValidatorReplay.js";
import { evaluateV2DesignDirectorPlan, type V2ObjectiveConflict, type V2ValidationInput } from "./designDirectorValidationV2.js";

const fixtures = [
  { file: "fresh-validator-failed-plan.json", conflicts: 18, catalogConflicts: 11 },
  { file: "fresh-validator-placement-plan.json", conflicts: 2, catalogConflicts: 0 },
  { file: "fresh-validator-rug-plan.json", conflicts: 1, catalogConflicts: 0 },
].map(spec => ({
  ...spec,
  ...JSON.parse(readFileSync(
    new URL(`./__fixtures__/${spec.file}`, import.meta.url), "utf8",
  )) as { input: V2ValidationInput; historical: V2ObjectiveConflict[] },
}));

for (const fixture of fixtures) {
describe(`Immutable saved fresh-plan validator replay: ${fixture.file}`, () => {
  const networkGuard = vi.fn(() => { throw new Error("Offline validation must not call providers or fetch images."); });
  beforeAll(() => vi.stubGlobal("fetch", networkGuard));
  afterEach(() => expect(networkGuard).not.toHaveBeenCalled());
  afterAll(() => vi.unstubAllGlobals());
  it("resolves every recorded conflict while preserving the exact saved input", () => {
    const result = replayFreshValidator(fixture.input, fixture.historical);
    expect(result.historicalConflictCount).toBe(fixture.conflicts);
    expect(result.historicalCatalogConflictCount).toBe(fixture.catalogConflicts);
    expect(result.baseline).toMatchObject({ status: "valid", conflicts: [] });
    expect(result.conflictReview.every(conflict => conflict.resolved)).toBe(true);
    expect(result.inputUnchanged).toBe(true);
    expect(result.allPassed).toBe(true);
  }, 60000);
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
}