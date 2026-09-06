import { describe, expect, it } from "vitest";
import {
  buildDesignQualitySystemPrompt,
  hasCompleteCatalogFidelityDetails,
  isGradePassing,
  normaliseGrade,
  type CatalogGradeReference,
} from "./designImageQuality.js";

const references: CatalogGradeReference[] = [{
  productId: "sofa-1",
  productName: "Oak Frame Sofa",
  requiredRole: "seating",
  url: "https://example.com/sofa.jpg",
}];

function rawGrade() {
  return {
    hard_fail: false,
    hard_fail_reasons: [],
    scores: {
      architecture_camera: 28,
      function_must_keep: 14,
      style_legibility: 18,
      style_separation: 9,
      scale_layout: 9,
      buildability: 4,
      photorealism: 4,
      brand_quality: 4,
      catalog_product_fidelity: 18,
    },
    catalog_product_fidelity_details: [{
      product_id: "sofa-1",
      score: 88,
      evidence: "Matching oak frame, arms, cushions, and upholstery.",
    }],
    total: 108,
    detected_style: "earthy modern",
    regeneration_instruction: "",
  };
}

describe("semantic/design image quality", () => {
  it("normalizes the expanded 120-point scorecard", () => {
    const grade = normaliseGrade(rawGrade());
    expect(grade).not.toBeNull();
    expect(grade?.scores.catalog_product_fidelity).toBe(18);
    expect(grade?.catalog_product_fidelity_details[0]).toMatchObject({
      product_id: "sofa-1",
      score: 88,
    });
    expect(grade?.total).toBe(108);
  });

  it("requires a substantial catalog-product score when references are supplied", () => {
    const grade = normaliseGrade(rawGrade())!;
    expect(isGradePassing(grade, true)).toBe(true);
    grade.scores.catalog_product_fidelity = 14;
    expect(isGradePassing(grade, true)).toBe(false);
  });

  it("rejects missing or unexpected per-product fidelity findings", () => {
    const grade = normaliseGrade(rawGrade())!;
    expect(hasCompleteCatalogFidelityDetails(grade, references)).toBe(true);
    grade.catalog_product_fidelity_details = [];
    expect(hasCompleteCatalogFidelityDetails(grade, references)).toBe(false);
  });

  it("treats catalog fidelity as neutral only when no references exist", () => {
    const prompt = buildDesignQualitySystemPrompt(false);
    expect(prompt).toMatch(/set catalog_product_fidelity to 20/i);
    expect(prompt).toMatch(/empty catalog_product_fidelity_details/i);
  });

  it("instructs the grader to compare exact product identity rather than category", () => {
    const prompt = buildDesignQualitySystemPrompt(true);
    expect(prompt).toMatch(/identity fidelity, not category similarity/i);
    expect(prompt).toMatch(/silhouette, proportions, upholstery or material/i);
  });
});