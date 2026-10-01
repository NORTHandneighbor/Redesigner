import { describe, expect, it } from "vitest";
import { publicCatalogWarnings } from "./catalogWarnings.js";

describe("public catalog exclusion warnings", () => {
  const warning = { productId: "rug-id", productName: "Catalog rug",
    reason: "The catalog image could not be verified; this product was left out.",
    stage: "planning" };
  it("combines persisted planning and rendering omissions without duplicates or mutations", () => {
    const job = { candidateSnapshot: { catalogReferenceWarnings: [warning] },
      designDirectorValidation: { catalogReferenceWarnings: [warning,
        { ...warning, stage: "rendering" }] } };
    const before = JSON.stringify(job);
    expect(publicCatalogWarnings(job)).toEqual([warning, { ...warning, stage: "rendering" }]);
    expect(JSON.stringify(job)).toBe(before);
  });
  it("keeps legacy jobs and malformed diagnostics backwards compatible", () => {
    expect(publicCatalogWarnings({})).toEqual([]);
    expect(publicCatalogWarnings({ candidateSnapshot: [],
      designDirectorValidation: { catalogReferenceWarnings: [null, {}, { ...warning, stage: "unsafe" }] } })).toEqual([]);
  });
  it("redacts image URLs from the public reason", () => {
    expect(publicCatalogWarnings({ candidateSnapshot: { catalogReferenceWarnings: [
      { ...warning, reason: "Failed https://storage.example/image?secret=token\nLeft out." },
    ] } })[0]!.reason).toBe("Failed [image reference] Left out.");
  });
});