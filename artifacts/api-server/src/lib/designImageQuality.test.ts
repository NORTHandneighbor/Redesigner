import { describe, expect, it } from "vitest";
import {
  POST_RENDER_QUALITY_JSON_SCHEMA,
  postRenderQualityJsonSchema,
  buildPostRenderQualitySystemPrompt,
  buildDesignQualitySystemPrompt,
  hasCompleteRequiredVisibleInterventionResults,
  hasCompleteCatalogFidelityDetails,
  evaluateFreshCatalogCompliance as evaluateActualFreshCatalogCompliance,
  isGradePassing,
  normalisePostRenderQualityReport,
  normaliseGrade,
  type CatalogGradeReference,
} from "./designImageQuality.js";
import { addSyntheticEvidence } from "./testFixtures/gradingEvidence.js";

// These existing unit cases isolate compliance flags. Give them complete
// synthetic evidence; gradingEvidence.test.ts separately proves legacy-only
// reports cannot approve, so this is not a fallback in application code.
const evaluateFreshCatalogCompliance: typeof evaluateActualFreshCatalogCompliance = (report, refs) =>
  evaluateActualFreshCatalogCompliance(report ? addSyntheticEvidence(report, refs) : report, refs);

const references: CatalogGradeReference[] = [{
  productId: "sofa-1",
  productName: "Oak Frame Sofa",
  requiredRole: "seating",
  url: "https://example.com/sofa.jpg",
  prominent: true,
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
      detected: true,
      identity_confidence: 0.9,
      shape_match: 0.92,
      material_match: 0.86,
      color_match: 0.9,
      placement_match: 0.88,
      score: 88,
      evidence: "Matching oak frame, arms, cushions, and upholstery.",
    }],
    total: 108,
    detected_style: "earthy modern",
    regeneration_instruction: "",
  };
}

function rawPostRenderReport() {
  return {
    requiredVisibleInterventions: [{
      expectedDescription: "A large woven rug anchors the seating area.",
      realization: "realized",
      confidence: 0.94,
      evidence: "A large natural-fiber rug is clearly visible beneath the sofa and chairs.",
    }],
    compositionStyleAssessment: {
      score: 86,
      rationale: "The required rug is visible and the composition reads as a coherent Earthy Modern room.",
    },
    holisticStyleAssessment: {
      requestedStyle: "Earthy Modern",
      perceivedPrimaryStyle: "Earthy Modern",
      requestedStyleConfidence: 0.91,
      conflictingStyleSignals: ["The chrome side table reads slightly industrial."],
      strongestConflict: "The chrome side table reads slightly industrial.",
    },
    catalogFidelity: [{
      product_id: "sofa-1",
      detected: true,
      identity_confidence: 0.9,
      shape_match: 0.92,
      material_match: 0.86,
      color_match: 0.9,
      placement_match: 0.88,
      score: 88,
      evidence: "Matching oak frame, arms, cushions, and upholstery.",
    }],
    architectureFidelity: {
      preserved: true,
      confidence: 0.97,
      evidence: "The original window wall, door opening, perspective, and proportions remain intact.",
    },
  };
}

function rawFreshPostRenderReport() {
  return {
    ...rawPostRenderReport(),
    freshCatalogCompliance: {
      status: "pass",
      confidence: 0.96,
      evidence: "The source chair is gone; the exact selected sofa is the only movable furnishing.",
      cameraAndFixedArchitecturePreserved: true,
      fixedFinishesPreserved: true,
      sourceMovableFurnitureRemoved: true,
      allVisibleMovablesMatchSelectedCatalog: true,
      preservedSourceMovables: [],
      unselectedMovableItems: [],
      missingCatalogProductIds: [],
    },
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

  it("fails automatic acceptance when a prominent product scores below 75", () => {
    const grade = normaliseGrade(rawGrade())!;
    grade.catalog_product_fidelity_details[0].score = 74;
    expect(isGradePassing(grade, references)).toBe(false);
  });

  it("fails automatic acceptance when a prominent product is missing or low-confidence", () => {
    const missing = normaliseGrade(rawGrade())!;
    missing.catalog_product_fidelity_details[0].detected = false;
    expect(isGradePassing(missing, references)).toBe(false);

    const uncertain = normaliseGrade(rawGrade())!;
    uncertain.catalog_product_fidelity_details[0].identity_confidence = 0.74;
    expect(isGradePassing(uncertain, references)).toBe(false);
  });

  it("does not let a non-prominent accent veto an otherwise passing room", () => {
    const grade = normaliseGrade(rawGrade())!;
    grade.catalog_product_fidelity_details[0].score = 60;
    grade.catalog_product_fidelity_details[0].identity_confidence = 0.6;
    expect(isGradePassing(grade, [{ ...references[0], prominent: false }])).toBe(true);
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

describe("report-only post-render quality", () => {
  it("defines a strict report schema with the required style-assessment shape", () => {
    expect(POST_RENDER_QUALITY_JSON_SCHEMA.additionalProperties).toBe(false);
    expect(POST_RENDER_QUALITY_JSON_SCHEMA.required).toContain("compositionStyleAssessment");
    expect(POST_RENDER_QUALITY_JSON_SCHEMA.properties.holisticStyleAssessment.required).toEqual([
      "requestedStyle",
      "perceivedPrimaryStyle",
      "requestedStyleConfidence",
      "conflictingStyleSignals",
      "strongestConflict",
    ]);
    expect(postRenderQualityJsonSchema().required).not.toContain("freshCatalogCompliance");
    expect(postRenderQualityJsonSchema(true).required).toContain("freshCatalogCompliance");
  });

  it("normalizes a complete report without changing structural grading", () => {
    const report = normalisePostRenderQualityReport(rawPostRenderReport());
    expect(report?.holisticStyleAssessment).toMatchObject({
      requestedStyle: "Earthy Modern",
      perceivedPrimaryStyle: "Earthy Modern",
      requestedStyleConfidence: 0.91,
    });
    expect(report?.requiredVisibleInterventions[0]).toMatchObject({
      expectedDescription: "A large woven rug anchors the seating area.",
      realization: "realized",
    });
    expect(report?.architectureFidelity.preserved).toBe(true);
    expect(report?.compositionStyleAssessment.score).toBe(86);
  });

  it("requires and evaluates explicit fresh-catalog compliance evidence", () => {
    const report = normalisePostRenderQualityReport(rawFreshPostRenderReport(), true);
    expect(report?.freshCatalogCompliance).toMatchObject({
      status: "pass",
      sourceMovableFurnitureRemoved: true,
      allVisibleMovablesMatchSelectedCatalog: true,
    });
    expect(evaluateFreshCatalogCompliance(report, references)).toMatchObject({
      outcome: "uncertain",
      reasonCodes: expect.arrayContaining(["architecture_geometry_verification_uncertain"]),
    });
    expect(evaluateFreshCatalogCompliance(report, [])).toMatchObject({
      outcome: expect.not.stringMatching(/^pass$/),
      reasonCodes: expect.arrayContaining(["selected_catalog_references_empty"]),
    });

    const missingFields = rawPostRenderReport();
    expect(normalisePostRenderQualityReport(missingFields, true)).toBeNull();
    expect(evaluateFreshCatalogCompliance(null, references)).toMatchObject({
      outcome: "unavailable",
      reasonCodes: ["grader_unavailable"],
    });
  });

  it("fails fresh quality when photographed furniture is preserved or a vase is invented", () => {
    const preservedChair = rawFreshPostRenderReport();
    preservedChair.freshCatalogCompliance.status = "fail";
    preservedChair.freshCatalogCompliance.sourceMovableFurnitureRemoved = false;
    (preservedChair.freshCatalogCompliance.preservedSourceMovables as string[])
      .push("photographed source chair");
    expect(evaluateFreshCatalogCompliance(
      normalisePostRenderQualityReport(preservedChair, true),
      references,
    )).toMatchObject({
      outcome: expect.not.stringMatching(/^pass$/),
      reasonCodes: expect.arrayContaining(["source_movable_furniture_preserved"]),
    });

    const inventedVase = rawFreshPostRenderReport();
    inventedVase.freshCatalogCompliance.status = "fail";
    inventedVase.freshCatalogCompliance.allVisibleMovablesMatchSelectedCatalog = false;
    (inventedVase.freshCatalogCompliance.unselectedMovableItems as string[])
      .push("unselected ceramic vase");
    expect(evaluateFreshCatalogCompliance(
      normalisePostRenderQualityReport(inventedVase, true),
      references,
    )).toMatchObject({
      outcome: expect.not.stringMatching(/^pass$/),
      reasonCodes: expect.arrayContaining(["unselected_movable_items"]),
    });
  });

  it("fails closed for uncertain or missing selected-catalog findings", () => {
    const uncertain = rawFreshPostRenderReport();
    uncertain.freshCatalogCompliance.status = "uncertain";
    uncertain.freshCatalogCompliance.confidence = 0.55;
    expect(evaluateFreshCatalogCompliance(
      normalisePostRenderQualityReport(uncertain, true),
      references,
    )).toMatchObject({
      outcome: "uncertain",
      reasonCodes: expect.arrayContaining(["compliance_uncertain"]),
    });

    const missingProduct = rawFreshPostRenderReport();
    (missingProduct.freshCatalogCompliance.missingCatalogProductIds as string[]).push("sofa-1");
    expect(evaluateFreshCatalogCompliance(
      normalisePostRenderQualityReport(missingProduct, true),
      references,
    )).toMatchObject({
      outcome: expect.not.stringMatching(/^pass$/),
      reasonCodes: expect.arrayContaining(["selected_catalog_products_missing"]),
    });
  });

  it("rejects extra fields, invalid confidence, and malformed style conflicts", () => {
    const extra = rawPostRenderReport();
    Object.assign(extra, { regenerationInstruction: "Try again" });
    expect(normalisePostRenderQualityReport(extra)).toBeNull();

    const invalidConfidence = rawPostRenderReport();
    invalidConfidence.requiredVisibleInterventions[0].confidence = 1.01;
    expect(normalisePostRenderQualityReport(invalidConfidence)).toBeNull();

    const invalidConflict = rawPostRenderReport();
    invalidConflict.holisticStyleAssessment.strongestConflict = "";
    expect(normalisePostRenderQualityReport(invalidConflict)).toBeNull();
  });

  it("requires each expected visible intervention exactly once", () => {
    const report = normalisePostRenderQualityReport(rawPostRenderReport())!;
    const expectations = [{ expectedDescription: "A large woven rug anchors the seating area." }];
    expect(hasCompleteRequiredVisibleInterventionResults(report, expectations)).toBe(true);
    expect(hasCompleteRequiredVisibleInterventionResults(report, [
      { expectedDescription: "A sculptural floor lamp is visible." },
    ])).toBe(false);
  });

  it("instructs report-only assessment of interventions, style, catalog, and architecture", () => {
    const prompt = buildPostRenderQualitySystemPrompt(
      "Earthy Modern",
      [{ expectedDescription: "A large woven rug anchors the seating area." }],
      true,
    );
    expect(prompt).toMatch(/exactly one result per ID/i);
    expect(prompt).toMatch(/use misplaced for contradicting placement/i);
    expect(prompt).toMatch(/never turn intended instructions into observed facts/i);
    expect(prompt).toMatch(/holistically/i);
    expect(prompt).toMatch(/catalog fidelity/i);
    expect(prompt).toMatch(/architecture fidelity/i);
    expect(prompt).toMatch(/missing or misplaced required intervention must materially reduce this score/i);
    expect(prompt).toMatch(/do not request, recommend, instruct, or imply regeneration/i);
    expect(prompt).not.toMatch(/fresh-catalog furnishing job/i);
    const freshPrompt = buildPostRenderQualitySystemPrompt("Earthy Modern", [], true, true);
    expect(freshPrompt).toMatch(/remove every photographed movable furnishing/i);
    expect(freshPrompt).toMatch(/no generic fillers or unselected products/i);
    expect(freshPrompt).toMatch(/Use uncertain if any check cannot be made reliably/i);
  });
});