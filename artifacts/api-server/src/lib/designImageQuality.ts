import { parseGradingObservations, observationReasonCodes, type GradingObservations, type SpatialConstraint } from "./gradingObservations.js";
import { identifyRequirements, requirementId, assessRequirementEvidence } from "./gradingRequirements.js";
import { parseBoundGradingResponse } from "./gradingImageIdentity.js";

export interface CatalogProductFidelityFinding {
  product_id: string;
  detected: boolean;
  identity_confidence: number;
  shape_match: number;
  material_match: number;
  color_match: number;
  placement_match: number;
  score: number;
  evidence: string;
}

export interface CatalogGradeReference {
  productId: string;
  productName: string;
  requiredRole: string;
  url: string;
  prominent: boolean;
}

/**
 * A change the composition plan says must be visibly present in the completed
 * render. This is intentionally descriptive rather than prescriptive: QC
 * reports whether it can see the expected outcome, rather than directing a
 * second rendering pass.
 */
export interface RequiredVisibleInterventionExpectation {
  requirementId?: string;
  productId?: string;
  spatialConstraints?: SpatialConstraint[];
  expectedDescription: string;
}

export interface RequiredVisibleInterventionResult {
  requirementId?: string;
  observationIds?: string[];
  expectedDescription: string;
  realization: "requested" | "realized" | "misplaced" | "missing";
  confidence: number;
  evidence: string;
}

/**
 * A whole-image style reading. Keep these property names in camel case: this
 * report is consumed as application data, not as the structural grader's
 * provider response.
 */
export interface HolisticStyleAssessment {
  requestedStyle: string;
  perceivedPrimaryStyle: string;
  requestedStyleConfidence: number;
  conflictingStyleSignals: string[];
  strongestConflict: string | null;
}

export interface ArchitectureFidelityAssessment {
  preserved: boolean;
  confidence: number;
  evidence: string;
}

export interface FreshCatalogCompliance {
  status: "pass" | "fail" | "uncertain";
  confidence: number;
  evidence: string;
  cameraAndFixedArchitecturePreserved: boolean;
  fixedFinishesPreserved: boolean;
  sourceMovableFurnitureRemoved: boolean;
  allVisibleMovablesMatchSelectedCatalog: boolean;
  preservedSourceMovables: string[];
  unselectedMovableItems: string[];
  missingCatalogProductIds: string[];
}

export interface CompositionStyleAssessment {
  score: number;
  rationale: string;
}

export interface PostRenderQualityReport {
  observations?: GradingObservations;
  /** Application-owned manifest, never populated from a provider verdict. */
  requirementExpectations?: RequiredVisibleInterventionExpectation[];
  imageEvidence?: import("./gradingImageIdentity.js").GradingImageEvidence;
  requiredVisibleInterventions: RequiredVisibleInterventionResult[];
  compositionStyleAssessment: CompositionStyleAssessment;
  holisticStyleAssessment: HolisticStyleAssessment;
  catalogFidelity: CatalogProductFidelityFinding[];
  architectureFidelity: ArchitectureFidelityAssessment;
  freshCatalogCompliance?: FreshCatalogCompliance;
}

const CATALOG_FIDELITY_FINDING_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "product_id", "detected", "identity_confidence", "shape_match",
    "material_match", "color_match", "placement_match", "score", "evidence",
  ],
  properties: {
    product_id: { type: "string", minLength: 1 },
    detected: { type: "boolean" },
    identity_confidence: { type: "number", minimum: 0, maximum: 1 },
    shape_match: { type: "number", minimum: 0, maximum: 1 },
    material_match: { type: "number", minimum: 0, maximum: 1 },
    color_match: { type: "number", minimum: 0, maximum: 1 },
    placement_match: { type: "number", minimum: 0, maximum: 1 },
    score: { type: "integer", minimum: 0, maximum: 100 },
    evidence: { type: "string", maxLength: 500 },
  },
} as const;

/**
 * JSON response contract for report-only QC after a render exists. It is
 * separate from STRUCTURAL_GRADE_JSON_SCHEMA so it cannot affect acceptance
 * thresholds or regeneration/provider behavior.
 */
export const POST_RENDER_QUALITY_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "requiredVisibleInterventions",
    "compositionStyleAssessment",
    "holisticStyleAssessment",
    "catalogFidelity",
    "architectureFidelity",
  ],
  properties: {
    requiredVisibleInterventions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["expectedDescription", "realization", "confidence", "evidence"],
        properties: {
          expectedDescription: { type: "string", minLength: 1, maxLength: 500 },
          realization: {
            type: "string",
            enum: ["requested", "realized", "misplaced", "missing"],
          },
          confidence: { type: "number", minimum: 0, maximum: 1 },
          evidence: { type: "string", maxLength: 500 },
        },
      },
    },
    compositionStyleAssessment: {
      type: "object",
      additionalProperties: false,
      required: ["score", "rationale"],
      properties: {
        score: { type: "integer", minimum: 0, maximum: 100 },
        rationale: { type: "string", minLength: 1, maxLength: 500 },
      },
    },
    holisticStyleAssessment: {
      type: "object",
      additionalProperties: false,
      required: [
        "requestedStyle", "perceivedPrimaryStyle", "requestedStyleConfidence",
        "conflictingStyleSignals", "strongestConflict",
      ],
      properties: {
        requestedStyle: { type: "string", minLength: 1, maxLength: 200 },
        perceivedPrimaryStyle: { type: "string", minLength: 1, maxLength: 200 },
        requestedStyleConfidence: { type: "number", minimum: 0, maximum: 1 },
        conflictingStyleSignals: {
          type: "array",
          items: { type: "string", minLength: 1, maxLength: 300 },
        },
        strongestConflict: {
          anyOf: [
            { type: "string", minLength: 1, maxLength: 300 },
            { type: "null" },
          ],
        },
      },
    },
    catalogFidelity: { type: "array", items: CATALOG_FIDELITY_FINDING_JSON_SCHEMA },
    architectureFidelity: {
      type: "object",
      additionalProperties: false,
      required: ["preserved", "confidence", "evidence"],
      properties: {
        preserved: { type: "boolean" },
        confidence: { type: "number", minimum: 0, maximum: 1 },
        evidence: { type: "string", maxLength: 500 },
      },
    },
  },
} as const;

const FRESH_CATALOG_COMPLIANCE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "status", "confidence", "evidence", "cameraAndFixedArchitecturePreserved",
    "fixedFinishesPreserved", "sourceMovableFurnitureRemoved",
    "allVisibleMovablesMatchSelectedCatalog", "preservedSourceMovables",
    "unselectedMovableItems", "missingCatalogProductIds",
  ],
  properties: {
    status: { type: "string", enum: ["pass", "fail", "uncertain"] },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    evidence: { type: "string", minLength: 1, maxLength: 500 },
    cameraAndFixedArchitecturePreserved: { type: "boolean" },
    fixedFinishesPreserved: { type: "boolean" },
    sourceMovableFurnitureRemoved: { type: "boolean" },
    allVisibleMovablesMatchSelectedCatalog: { type: "boolean" },
    preservedSourceMovables: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 200 },
    },
    unselectedMovableItems: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 200 },
    },
    missingCatalogProductIds: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 200 },
    },
  },
} as const;

export function postRenderQualityJsonSchema(requireFreshCatalogCompliance = false) {
  if (!requireFreshCatalogCompliance) return POST_RENDER_QUALITY_JSON_SCHEMA;
  return {
    ...POST_RENDER_QUALITY_JSON_SCHEMA,
    required: [...POST_RENDER_QUALITY_JSON_SCHEMA.required, "freshCatalogCompliance"],
    properties: {
      ...POST_RENDER_QUALITY_JSON_SCHEMA.properties,
      freshCatalogCompliance: FRESH_CATALOG_COMPLIANCE_JSON_SCHEMA,
    },
  } as const;
}

export function buildPostRenderQualitySystemPrompt(
  requestedStyle: string,
  expectedInterventions: readonly RequiredVisibleInterventionExpectation[],
  hasCatalogReferences: boolean,
  requireFreshCatalogCompliance = false,
): string {
  const interventions = expectedInterventions.length
    ? JSON.stringify(identifyRequirements(expectedInterventions))
    : "None.";
  return [
    "You are an interior-design post-render quality-control reporter.",
    "Inspect the finished AI redesign image. Return strict JSON only matching the supplied schema.",
    `Requested finished-image style: ${requestedStyle}.`,
    `Required visible interventions: ${interventions}`,
    "Identify requirements by requirementId, never by echoed or numbered description text. Return exactly one result per ID. Cite observationIds from the previously frozen scene; never turn intended instructions into observed facts. Set realization to realized only when cited object locations and spatial relationships establish the entire requirement; use misplaced for contradicting placement, missing for observed absence, and requested for missing or uncertain evidence. Confidence alone establishes nothing.",
    "Score compositionStyleAssessment from 0 to 100 for the finished composition and requested-style realization. Every missing or misplaced required intervention must materially reduce this score; explain the strongest reasons in its rationale.",
    "Assess the finished image holistically, not just individual objects. holisticStyleAssessment must report the requested style, perceived primary style, requested-style confidence from 0 to 1, all meaningful conflicting style signals, and the single strongest conflict or null when none exists.",
    hasCatalogReferences
      ? "Judge catalog fidelity for each supplied catalog reference using exact visible identity (silhouette, proportions, material, color, construction, and placement), not category similarity."
      : "No catalog references were supplied; return an empty catalogFidelity array.",
    "Judge architecture fidelity against the original room: preserved is true only when camera, crop, openings, room proportions, and fixed architecture remain faithful.",
    ...(requireFreshCatalogCompliance ? [
      "This is a fresh-catalog furnishing job. The source image is authority only for camera pose/framing, fixed architecture, openings, layout, floor, and fixed finishes. The output must remove every photographed movable furnishing and decor item. Every visible movable furnishing/decor item in the output must correspond exactly to one of the selected catalog references supplied below; no generic fillers or unselected products are allowed.",
      "Use the exact product IDs in the catalog-reference image labels when reporting missing selected products.",
      "Return freshCatalogCompliance with status pass only when the camera and fixed architecture, all fixed finishes, removal of source movable furniture/decor, and exact selected-catalog-only movable inventory are all confidently verified. Use uncertain if any check cannot be made reliably; report preserved source movables, unselected movable items, and missing selected catalog product IDs in their respective arrays. Include concise evidence and confidence from 0 to 1. Any preservation, unselected addition, missing selected product, or uncertainty must fail the application quality gate.",
    ] : []),
    "This is report-only QC. Do not request, recommend, instruct, or imply regeneration, editing, or another rendering pass.",
  ].join(" ");
}

export const SCORE_BOUNDS: Readonly<Record<keyof StructuralGradeScores, number>> = {
  architecture_camera: 30,
  function_must_keep: 15,
  style_legibility: 20,
  style_separation: 10,
  scale_layout: 10,
  buildability: 5,
  photorealism: 5,
  brand_quality: 5,
  catalog_product_fidelity: 20,
};

export const STRUCTURAL_GRADE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "hard_fail", "hard_fail_reasons", "scores",
    "catalog_product_fidelity_details", "total",
    "detected_style", "regeneration_instruction",
  ],
  properties: {
    hard_fail: { type: "boolean" },
    hard_fail_reasons: { type: "array", items: { type: "string" } },
    scores: {
      type: "object",
      additionalProperties: false,
      required: Object.keys(SCORE_BOUNDS),
      properties: Object.fromEntries(Object.entries(SCORE_BOUNDS).map(([name, maximum]) => [
        name, { type: "integer", minimum: 0, maximum },
      ])),
    },
    catalog_product_fidelity_details: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "product_id", "detected", "identity_confidence", "shape_match",
          "material_match", "color_match", "placement_match", "score", "evidence",
        ],
        properties: {
          product_id: { type: "string" },
          detected: { type: "boolean" },
          identity_confidence: { type: "number", minimum: 0, maximum: 1 },
          shape_match: { type: "number", minimum: 0, maximum: 1 },
          material_match: { type: "number", minimum: 0, maximum: 1 },
          color_match: { type: "number", minimum: 0, maximum: 1 },
          placement_match: { type: "number", minimum: 0, maximum: 1 },
          score: { type: "integer", minimum: 0, maximum: 100 },
          evidence: { type: "string", maxLength: 500 },
        },
      },
    },
    total: { type: "integer", minimum: 0, maximum: 120 },
    detected_style: { type: "string" },
    regeneration_instruction: { type: "string" },
  },
} as const;

export function buildDesignQualitySystemPrompt(hasCatalogReferences: boolean): string {
  return (
    "You are a professional interior-design semantic and design quality-control grader. " +
    "Compare the original room (Image 1) to the AI redesign (Image 2), then compare every named catalog product reference (Images 3+) to the corresponding visible product in Image 2. " +
    "Return strict JSON only. Scores: architecture_camera 0-30, function_must_keep 0-15, style_legibility 0-20, style_separation 0-10, scale_layout 0-10, buildability 0-5, photorealism 0-5, brand_quality 0-5, catalog_product_fidelity 0-20. Total is their sum, maximum 120. " +
    "Catalog fidelity is identity fidelity, not category similarity: compare silhouette, proportions, upholstery or material, color, arms, legs/base, cushions, seams, and distinctive construction. " +
    (hasCatalogReferences
      ? "Return exactly one catalog_product_fidelity_details entry per named product with detected, identity_confidence, shape_match, material_match, color_match, placement_match, overall score, and concise evidence. Each confidence/match field is 0 to 1 and score is 0 to 100. Weight prominent major furniture heavily; a missing, substituted, or materially altered product must score poorly. "
      : "No catalog product references are supplied: set catalog_product_fidelity to 20 as a neutral non-applicable score and return an empty catalog_product_fidelity_details array. ") +
    "Hard fail architecture moved/added/removed openings, materially changed camera/crop/perspective, changed room type, collage/text/watermark, or materially changed room proportions. " +
    "Passing requires total>=102 and architecture_camera>=27; when catalog references exist catalog_product_fidelity must be >=15. " +
    "If failing, give one short targeted regeneration_instruction; otherwise use an empty string."
  );
}

export interface StructuralGradeScores {
  architecture_camera: number;
  function_must_keep: number;
  style_legibility: number;
  style_separation: number;
  scale_layout: number;
  buildability: number;
  photorealism: number;
  brand_quality: number;
  catalog_product_fidelity: number;
}

export interface StructuralGradeResult {
  imageEvidence?: import("./gradingImageIdentity.js").GradingImageEvidence;
  hard_fail: boolean;
  hard_fail_reasons: string[];
  scores: StructuralGradeScores;
  catalog_product_fidelity_details: CatalogProductFidelityFinding[];
  total: number;
  detected_style: string;
  regeneration_instruction: string;
}

export const GRADE_TOTAL_PASS = 102;
export const GRADE_TOTAL_NEAR_PASS = 100;
export const GRADE_ARCH_PASS = 27;
export const GRADE_STYLE_PASS = 16;
export const GRADE_PHOTOREALISM_PASS = 4;
export const GRADE_BUILDABILITY_PASS = 4;
export const GRADE_CATALOG_PRODUCT_PASS = 15;
export const PROMINENT_PRODUCT_FIDELITY_MIN = 75;
export const PROMINENT_PRODUCT_IDENTITY_CONFIDENCE_MIN = 0.75;

export function normaliseGrade(raw: unknown): StructuralGradeResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as Record<string, unknown>;
  if (!g.scores || typeof g.scores !== "object" || Array.isArray(g.scores)) return null;
  const s = g.scores as Record<string, unknown>;
  const parsedScores = {} as StructuralGradeScores;
  for (const [key, maxVal] of Object.entries(SCORE_BOUNDS) as [keyof StructuralGradeScores, number][]) {
    const value = s[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > maxVal) return null;
    parsedScores[key] = value;
  }
  const detailsRaw = g.catalog_product_fidelity_details;
  if (!Array.isArray(detailsRaw)) return null;
  const details: CatalogProductFidelityFinding[] = [];
  const seen = new Set<string>();
  for (const rawDetail of detailsRaw) {
    if (!rawDetail || typeof rawDetail !== "object" || Array.isArray(rawDetail)) return null;
    const detail = rawDetail as Record<string, unknown>;
    if (
      typeof detail.product_id !== "string" || !detail.product_id ||
      seen.has(detail.product_id) ||
      typeof detail.detected !== "boolean" ||
      !unitScore(detail.identity_confidence) ||
      !unitScore(detail.shape_match) ||
      !unitScore(detail.material_match) ||
      !unitScore(detail.color_match) ||
      !unitScore(detail.placement_match) ||
      typeof detail.score !== "number" || !Number.isFinite(detail.score) ||
      detail.score < 0 || detail.score > 100 ||
      typeof detail.evidence !== "string"
    ) return null;
    seen.add(detail.product_id);
    details.push({
      product_id: detail.product_id,
      detected: detail.detected,
      identity_confidence: detail.identity_confidence as number,
      shape_match: detail.shape_match as number,
      material_match: detail.material_match as number,
      color_match: detail.color_match as number,
      placement_match: detail.placement_match as number,
      score: detail.score,
      evidence: detail.evidence.slice(0, 500),
    });
  }
  const sum = (Object.values(parsedScores) as number[]).reduce((a, b) => a + b, 0);
  const total = sum;
  const reasons = Array.isArray(g.hard_fail_reasons)
    ? g.hard_fail_reasons.filter((r): r is string => typeof r === "string") : [];
  const inventedOpening = reasons.some((reason) =>
    /\b(invented|added|new|appeared|extra|duplicate[ds]?)\b[\s\S]{0,40}\b(window|door|opening)\b|\b(window|door|opening)\b[\s\S]{0,40}\b(invented|added|new|appeared|extra|duplicate[ds]?)\b/i.test(reason));
  return {
    hard_fail: (typeof g.hard_fail === "boolean" ? g.hard_fail : false) || inventedOpening,
    hard_fail_reasons: reasons,
    scores: parsedScores,
    catalog_product_fidelity_details: details,
    total,
    detected_style: typeof g.detected_style === "string" ? g.detected_style : "",
    regeneration_instruction: typeof g.regeneration_instruction === "string" ? g.regeneration_instruction : "",
  };
}

function unitScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

/** Parse only complete, schema-conformant report-only post-render QC output. */
export function normalisePostRenderQualityReport(
  raw: unknown,
  requireFreshCatalogCompliance = false,
): PostRenderQualityReport | null {
  if (!isRecordWithOnlyKeys(raw, [
    "requiredVisibleInterventions", "compositionStyleAssessment",
    "holisticStyleAssessment", "catalogFidelity", "architectureFidelity",
    ...(requireFreshCatalogCompliance ? ["freshCatalogCompliance"] : []),
    ...(raw && typeof raw === "object" && "observations" in raw ? ["observations"] : []),
  ])) return null;

  const interventionsRaw = raw.requiredVisibleInterventions;
  if (!Array.isArray(interventionsRaw)) return null;
  const requiredVisibleInterventions: RequiredVisibleInterventionResult[] = [];
  const seenIds = new Set<string>();
  for (const item of interventionsRaw) {
    const newFields = item && typeof item === "object" && "requirementId" in item
      ? ["requirementId", "observationIds"] : [];
    if (!isRecordWithOnlyKeys(item, ["expectedDescription", "realization", "confidence", "evidence", ...newFields]) ||
      !nonEmptyString(item.expectedDescription, 500) ||
      (newFields.length > 0 && (!nonEmptyString(item.requirementId, 500) || !isBoundedStringArray(item.observationIds, 100, 500))) ||
      !["requested", "realized", "misplaced", "missing"].includes(String(item.realization)) ||
      !unitScore(item.confidence) ||
      !stringWithin(item.evidence, 500)
    ) return null;
    const id = typeof item.requirementId === "string" ? item.requirementId : requirementId({ expectedDescription: item.expectedDescription });
    if (seenIds.has(id)) return null;
    seenIds.add(id);
    requiredVisibleInterventions.push({
      ...(newFields.length ? { requirementId: id, observationIds: item.observationIds as string[] } : {}),
      expectedDescription: item.expectedDescription,
      realization: item.realization as RequiredVisibleInterventionResult["realization"],
      confidence: item.confidence,
      evidence: item.evidence,
    });
  }

  const style = raw.holisticStyleAssessment;
  if (!isRecordWithOnlyKeys(style, [
    "requestedStyle", "perceivedPrimaryStyle", "requestedStyleConfidence",
    "conflictingStyleSignals", "strongestConflict",
  ]) ||
    !nonEmptyString(style.requestedStyle, 200) ||
    !nonEmptyString(style.perceivedPrimaryStyle, 200) ||
    !unitScore(style.requestedStyleConfidence) ||
    !Array.isArray(style.conflictingStyleSignals) ||
    !style.conflictingStyleSignals.every((signal) => nonEmptyString(signal, 300)) ||
    !(style.strongestConflict === null || nonEmptyString(style.strongestConflict, 300))
  ) return null;

  const compositionStyle = raw.compositionStyleAssessment;
  if (!isRecordWithOnlyKeys(compositionStyle, ["score", "rationale"]) ||
    !integerInRange(compositionStyle.score, 0, 100) ||
    !nonEmptyString(compositionStyle.rationale, 500)
  ) return null;

  const catalogRaw = raw.catalogFidelity;
  if (!Array.isArray(catalogRaw)) return null;
  const catalogFidelity: CatalogProductFidelityFinding[] = [];
  const catalogIds = new Set<string>();
  for (const item of catalogRaw) {
    const finding = normaliseCatalogFidelityFinding(item);
    if (!finding || catalogIds.has(finding.product_id)) return null;
    catalogIds.add(finding.product_id);
    catalogFidelity.push(finding);
  }

  const architecture = raw.architectureFidelity;
  if (!isRecordWithOnlyKeys(architecture, ["preserved", "confidence", "evidence"]) ||
    typeof architecture.preserved !== "boolean" ||
    !unitScore(architecture.confidence) ||
    !stringWithin(architecture.evidence, 500)
  ) return null;

  let freshCatalogCompliance: FreshCatalogCompliance | undefined;
  if (requireFreshCatalogCompliance) {
    const compliance = raw.freshCatalogCompliance;
    if (!isRecordWithOnlyKeys(compliance, [
      "status", "confidence", "evidence", "cameraAndFixedArchitecturePreserved",
      "fixedFinishesPreserved", "sourceMovableFurnitureRemoved",
      "allVisibleMovablesMatchSelectedCatalog", "preservedSourceMovables",
      "unselectedMovableItems", "missingCatalogProductIds",
    ]) ||
      !["pass", "fail", "uncertain"].includes(String(compliance.status)) ||
      !unitScore(compliance.confidence) ||
      !nonEmptyString(compliance.evidence, 500) ||
      typeof compliance.cameraAndFixedArchitecturePreserved !== "boolean" ||
      typeof compliance.fixedFinishesPreserved !== "boolean" ||
      typeof compliance.sourceMovableFurnitureRemoved !== "boolean" ||
      typeof compliance.allVisibleMovablesMatchSelectedCatalog !== "boolean" ||
      !isBoundedStringArray(compliance.preservedSourceMovables, 30, 200) ||
      !isBoundedStringArray(compliance.unselectedMovableItems, 30, 200) ||
      !isBoundedStringArray(compliance.missingCatalogProductIds, 30, 200)
    ) return null;
    freshCatalogCompliance = {
      status: compliance.status as FreshCatalogCompliance["status"],
      confidence: compliance.confidence,
      evidence: compliance.evidence,
      cameraAndFixedArchitecturePreserved: compliance.cameraAndFixedArchitecturePreserved,
      fixedFinishesPreserved: compliance.fixedFinishesPreserved,
      sourceMovableFurnitureRemoved: compliance.sourceMovableFurnitureRemoved,
      allVisibleMovablesMatchSelectedCatalog: compliance.allVisibleMovablesMatchSelectedCatalog,
      preservedSourceMovables: [...compliance.preservedSourceMovables],
      unselectedMovableItems: [...compliance.unselectedMovableItems],
      missingCatalogProductIds: [...compliance.missingCatalogProductIds],
    };
  }

  let observations: GradingObservations | undefined;
  if ("observations" in raw) {
    try { observations = parseGradingObservations(raw.observations, [...catalogIds]); } catch { return null; }
  }
  return {
    ...(observations ? { observations } : {}),
    requiredVisibleInterventions,
    compositionStyleAssessment: {
      score: compositionStyle.score,
      rationale: compositionStyle.rationale,
    },
    holisticStyleAssessment: {
      requestedStyle: style.requestedStyle,
      perceivedPrimaryStyle: style.perceivedPrimaryStyle,
      requestedStyleConfidence: style.requestedStyleConfidence,
      conflictingStyleSignals: [...style.conflictingStyleSignals],
      strongestConflict: style.strongestConflict,
    },
    catalogFidelity,
    architectureFidelity: {
      preserved: architecture.preserved,
      confidence: architecture.confidence,
      evidence: architecture.evidence,
    },
    ...(freshCatalogCompliance ? { freshCatalogCompliance } : {}),
  };
}

function isBoundedStringArray(
  value: unknown,
  maxItems: number,
  maxLength: number,
): value is string[] {
  return Array.isArray(value) &&
    value.length <= maxItems &&
    value.every((item) => nonEmptyString(item, maxLength));
}

/** Ensure a report accounted for every expected visible intervention once. */
export function hasCompleteRequiredVisibleInterventionResults(
  report: PostRenderQualityReport,
  expectations: readonly RequiredVisibleInterventionExpectation[],
): boolean {
  const expected = new Set(expectations.map(requirementId));
  const actual = new Set(report.requiredVisibleInterventions.map(item =>
    item.requirementId ?? requirementId(item)));
  return expected.size === expectations.length && actual.size === report.requiredVisibleInterventions.length &&
    expected.size === actual.size && [...expected].every(id => actual.has(id));
}

export interface FreshCatalogComplianceDiagnostic {
  outcome: "pass" | "failed" | "uncertain" | "unavailable";
  reasonCodes: string[];
  confidence: number | null;
  evidence: string;
  preservedSourceMovables: string[];
  unselectedMovableItems: string[];
  missingCatalogProductIds: string[];
}

/** Fail-closed acceptance check used only by new-job fresh-catalog renders. */
export function evaluateFreshCatalogCompliance(
  report: PostRenderQualityReport | null,
  references: readonly CatalogGradeReference[],
): FreshCatalogComplianceDiagnostic {
  if (!report) {
    return {
      outcome: "unavailable",
      reasonCodes: ["grader_unavailable"],
      confidence: null,
      evidence: "Fresh-catalog compliance grading did not return a usable report.",
      preservedSourceMovables: [],
      unselectedMovableItems: [],
      missingCatalogProductIds: references.map((reference) => reference.productId),
    };
  }
  const compliance = report.freshCatalogCompliance;
  if (!compliance) {
    return {
      outcome: "unavailable",
      reasonCodes: ["fresh_compliance_fields_missing"],
      confidence: null,
      evidence: "Fresh-catalog compliance fields were missing from the grader report.",
      preservedSourceMovables: [],
      unselectedMovableItems: [],
      missingCatalogProductIds: references.map((reference) => reference.productId),
    };
  }
  // Unconditional until a trustworthy geometry verifier and its evidence-bound
  // acceptance contract are implemented. Provider booleans cannot bypass this.
  const reasonCodes: string[] = ["architecture_geometry_verification_uncertain"];
  // Older persisted reports remain readable, but cannot newly approve a draft.
  if (!report.observations) reasonCodes.push("observed_scene_missing");
  else {
    try {
      parseGradingObservations(report.observations, references.map(r => r.productId));
      reasonCodes.push(...observationReasonCodes(report.observations));
    } catch { reasonCodes.push("observed_scene_invalid"); }
  }
  const expected = report.requirementExpectations;
  if (!expected || !hasCompleteRequiredVisibleInterventionResults(report, expected)) {
    reasonCodes.push("required_intervention_evidence_incomplete");
  } else {
    for (const result of report.requiredVisibleInterventions) {
      const requirement = expected.find(e => requirementId(e) === result.requirementId);
      if (!result.requirementId || !requirement) {
        reasonCodes.push("required_intervention_identity_missing");
        continue;
      }
      if (!report.observations) continue;
      const support = assessRequirementEvidence(result, requirement, report.observations);
      if (support !== "verified") reasonCodes.push(`required_intervention_evidence_${support}`);
      if (result.realization !== "realized") reasonCodes.push("required_intervention_not_realized");
      if (result.confidence < .8) reasonCodes.push("required_intervention_evidence_uncertain");
    }
  }
  if (!report.imageEvidence || !expected) reasonCodes.push("grading_image_evidence_missing");
  else {
    try {
      parseBoundGradingResponse({ report: {}, imageBindings: report.imageEvidence.bindings }, references,
        expected.map(requirementId), report.imageEvidence.manifest);
    } catch { reasonCodes.push("grading_image_evidence_invalid"); }
  }
  if (references.length === 0) reasonCodes.push("selected_catalog_references_empty");
  if (compliance.status === "uncertain" || compliance.confidence < 0.8) {
    reasonCodes.push("compliance_uncertain");
  } else if (compliance.status !== "pass") {
    reasonCodes.push("compliance_reported_failure");
  }
  if (!compliance.cameraAndFixedArchitecturePreserved ||
    !report.architectureFidelity.preserved || report.architectureFidelity.confidence < 0.8) {
    reasonCodes.push("camera_or_fixed_architecture_uncertain");
  }
  if (!compliance.fixedFinishesPreserved) reasonCodes.push("fixed_finishes_changed");
  if (!compliance.sourceMovableFurnitureRemoved || compliance.preservedSourceMovables.length > 0) {
    reasonCodes.push("source_movable_furniture_preserved");
  }
  if (!compliance.allVisibleMovablesMatchSelectedCatalog ||
    compliance.unselectedMovableItems.length > 0) {
    reasonCodes.push("unselected_movable_items");
  }
  const referenceIds = new Set(references.map((reference) => reference.productId));
  const findings = new Map(report.catalogFidelity.map((finding) =>
    [finding.product_id, finding] as const));
  const missingCatalogProductIds = new Set(compliance.missingCatalogProductIds);
  for (const reference of references) {
    const finding = findings.get(reference.productId);
    if (!finding?.detected || finding.identity_confidence < 0.8 || finding.score < 75) {
      missingCatalogProductIds.add(reference.productId);
    }
  }
  if (report.catalogFidelity.length !== referenceIds.size ||
    report.catalogFidelity.some((finding) => !referenceIds.has(finding.product_id))) {
    reasonCodes.push("catalog_reference_findings_incomplete");
  }
  if (missingCatalogProductIds.size > 0) reasonCodes.push("selected_catalog_products_missing");
  const outcome = reasonCodes.length === 0 ? "pass"
    : reasonCodes.some(code => code.includes("uncertain")) ? "uncertain" : "failed";
  return {
    outcome,
    reasonCodes: [...new Set(reasonCodes)],
    confidence: compliance.confidence,
    evidence: compliance.evidence.slice(0, 500),
    preservedSourceMovables: compliance.preservedSourceMovables.slice(0, 30),
    unselectedMovableItems: compliance.unselectedMovableItems.slice(0, 30),
    missingCatalogProductIds: [...missingCatalogProductIds].slice(0, 30),
  };
}

function normaliseCatalogFidelityFinding(raw: unknown): CatalogProductFidelityFinding | null {
  if (!isRecordWithOnlyKeys(raw, [
    "product_id", "detected", "identity_confidence", "shape_match", "material_match",
    "color_match", "placement_match", "score", "evidence",
  ]) ||
    !nonEmptyString(raw.product_id) ||
    typeof raw.detected !== "boolean" ||
    !unitScore(raw.identity_confidence) ||
    !unitScore(raw.shape_match) ||
    !unitScore(raw.material_match) ||
    !unitScore(raw.color_match) ||
    !unitScore(raw.placement_match) ||
    !integerInRange(raw.score, 0, 100) ||
    !stringWithin(raw.evidence, 500)
  ) return null;
  return {
    product_id: raw.product_id,
    detected: raw.detected,
    identity_confidence: raw.identity_confidence,
    shape_match: raw.shape_match,
    material_match: raw.material_match,
    color_match: raw.color_match,
    placement_match: raw.placement_match,
    score: raw.score,
    evidence: raw.evidence,
  };
}

function isRecordWithOnlyKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === keys.length &&
    Object.keys(record).every((key) => keys.includes(key));
}

function stringWithin(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length <= maxLength;
}

function nonEmptyString(value: unknown, maxLength = Number.POSITIVE_INFINITY): value is string {
  return stringWithin(value, maxLength) && value.length > 0;
}

function integerInRange(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum && value <= maximum;
}

export function isGradePassing(
  grade: StructuralGradeResult,
  catalogReferences: boolean | CatalogGradeReference[] = false,
): boolean {
  const hasCatalogReferences = catalogReferences === true ||
    (Array.isArray(catalogReferences) && catalogReferences.length > 0);
  const prominentProductsPass = Array.isArray(catalogReferences)
    ? areProminentCatalogProductsPassing(grade, catalogReferences)
    : true;
  return !grade.hard_fail &&
    grade.total >= GRADE_TOTAL_PASS &&
    grade.scores.architecture_camera >= GRADE_ARCH_PASS &&
    grade.scores.style_legibility >= GRADE_STYLE_PASS &&
    grade.scores.photorealism >= GRADE_PHOTOREALISM_PASS &&
    grade.scores.buildability >= GRADE_BUILDABILITY_PASS &&
    (!hasCatalogReferences || grade.scores.catalog_product_fidelity >= GRADE_CATALOG_PRODUCT_PASS) &&
    prominentProductsPass;
}

/**
 * Accept a marginal aggregate miss only when every independently enforced
 * quality dimension already passes. This prevents a one- or two-point total
 * variance from discarding an otherwise valid render without weakening any
 * architecture, style, realism, buildability, or product-identity guardrail.
 */
export function isGradeNearThreshold(
  grade: StructuralGradeResult,
  catalogReferences: boolean | CatalogGradeReference[] = false,
): boolean {
  const hasCatalogReferences = catalogReferences === true ||
    (Array.isArray(catalogReferences) && catalogReferences.length > 0);
  const prominentProductsPass = Array.isArray(catalogReferences)
    ? areProminentCatalogProductsPassing(grade, catalogReferences)
    : true;
  return !grade.hard_fail &&
    grade.total >= GRADE_TOTAL_NEAR_PASS &&
    grade.total < GRADE_TOTAL_PASS &&
    grade.scores.architecture_camera >= GRADE_ARCH_PASS &&
    grade.scores.style_legibility >= GRADE_STYLE_PASS &&
    grade.scores.photorealism >= GRADE_PHOTOREALISM_PASS &&
    grade.scores.buildability >= GRADE_BUILDABILITY_PASS &&
    (!hasCatalogReferences || grade.scores.catalog_product_fidelity >= GRADE_CATALOG_PRODUCT_PASS) &&
    prominentProductsPass;
}

export function areProminentCatalogProductsPassing(
  grade: StructuralGradeResult,
  references: CatalogGradeReference[],
): boolean {
  const findingById = new Map(
    grade.catalog_product_fidelity_details.map((finding) => [finding.product_id, finding]),
  );
  return references.filter((reference) => reference.prominent).every((reference) => {
    const finding = findingById.get(reference.productId);
    return Boolean(
      finding?.detected &&
      finding.score >= PROMINENT_PRODUCT_FIDELITY_MIN &&
      finding.identity_confidence >= PROMINENT_PRODUCT_IDENTITY_CONFIDENCE_MIN,
    );
  });
}

export function isGradeFailing(
  grade: StructuralGradeResult,
  catalogReferences: boolean | CatalogGradeReference[] = false,
): boolean {
  return !isGradePassing(grade, catalogReferences);
}

export function hasCompleteCatalogFidelityDetails(
  grade: StructuralGradeResult,
  references: CatalogGradeReference[],
): boolean {
  const expected = new Set(references.map((reference) => reference.productId));
  const actual = new Set(grade.catalog_product_fidelity_details.map((finding) => finding.product_id));
  return expected.size === actual.size && [...expected].every((productId) => actual.has(productId));
}