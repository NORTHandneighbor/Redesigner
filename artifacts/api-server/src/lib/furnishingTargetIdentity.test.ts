import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildSemanticSourceRegistry,
  normalizeSemanticOperations,
} from "./semanticOperationRegistry.js";
import { evaluateV2DesignDirectorPlan, type V2ValidationInput } from "./designDirectorValidationV2.js";

const input = JSON.parse(readFileSync(
  new URL("./__fixtures__/fresh-validator-rug-plan.json", import.meta.url), "utf8",
)).input as V2ValidationInput;
const selected = new Set(input.plan.catalogSelections.map(item => item.productId));
const products = input.eligibleCatalogCandidates.filter(item => item.id && selected.has(item.id))
  .map(item => ({ ...item, id: item.id! }));
const rug = products.find(item => item.category === "rug")!;
const registry = buildSemanticSourceRegistry(input.roomAnalysis);

describe("Catalog target identity and locked architectural anchors", () => {
  for (const verb of ["Place", "Lay", "Set", "Position", "Install", "Arrange"]) {
    it(`binds ${verb.toLowerCase()} to the rug ID, not its carpet title or flooring anchor`, () => {
      const [operation] = normalizeSemanticOperations(
        `${verb} ${rug.name} on the existing tile floor.`, registry, products,
      );
      expect(operation).toMatchObject({
        targetObjectId: `catalog:${rug.id}`,
        targetCanonicalType: "area-rug", fixed: false,
        sourceEvidence: "supporting-design", geometryMutation: false,
        affectsArchitecture: false, parentOrAnchorCanonicalType: "flooring",
        anchorStatus: "valid",
      });
    });
  }
  for (const name of ["Window Wall Floor Carpet Rug", "Floor Field Area Rug", "Wall-Hugging Carpet"]) {
    it(`uses the same structured rug identity for title "${name}"`, () => {
      const renamed = structuredClone(input);
      const renameStrings = (value: unknown): unknown => {
        if (typeof value === "string") return value.replaceAll(rug.name, name);
        if (Array.isArray(value)) return value.map(renameStrings);
        if (value && typeof value === "object") return Object.fromEntries(
          Object.entries(value).map(([key, item]) => [key, renameStrings(item)]));
        return value;
      };
      const modified = renameStrings(renamed) as V2ValidationInput;
      expect(evaluateV2DesignDirectorPlan(modified).result).toMatchObject({ status: "valid" });
    });
  }
  it("does not let a selected rug anchor authorize an actual floor edit", () => {
    const operations = normalizeSemanticOperations(
      `Replace the existing floor beneath ${rug.name} with hardwood flooring.`, registry, products,
    );
    expect(operations.some(item => item.geometryMutation && item.fixed)).toBe(true);
  });
  it("validates the architectural member of a mixed furnishing target", () => {
    const operations = normalizeSemanticOperations(
      "Remove the curtains and the architectural window.", registry, products,
    );
    expect(operations).toHaveLength(2);
    expect(operations.some(item => item.targetCanonicalType === "window" && item.geometryMutation)).toBe(true);
  });
});