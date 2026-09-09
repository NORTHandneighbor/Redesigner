import type { PipelineLogger, CatalogPromptItem } from "./interiorRestyle.js";
import {
  buildDesignDirectorPlanJsonSchema,
  validateDesignDirectorPlan,
  type DesignDirectorPlan,
} from "./designDirectorPlanV2.js";
import {
  buildDesignDirectorV2Prompt,
  designDirectorCatalogFacts,
  OPENAI_DESIGN_DIRECTOR_V2_MODEL,
  type DesignDirectorV2Input,
} from "./designDirectorProviderV2.js";
import type { ExperimentReferenceManifestEntry } from "./designDirectorV2CrossRoomExperiment.js";
import {
  buildPrincipleExtractionGuidance,
  loadPrincipleExtractionExemplars,
} from "./designDirectorV2PrincipleExtractionExperiment.js";

export const PLAN_CDE_COMPARISON_DIMENSIONS = [
  "dominantMass",
  "secondaryMass",
  "genuineMiddleGroundDepth",
  "foregroundMiddleBackground",
  "softness",
  "organicCounterpoint",
  "scaleCalibration",
  "circulation",
  "materialRepetition",
  "visualWeightDistribution",
  "verticalInterest",
  "stylingRichness",
  "residentialCharacter",
  "wholeRoomAuthorship",
  "originality",
] as const;

type PlanCdeComparison = Record<
  (typeof PLAN_CDE_COMPARISON_DIMENSIONS)[number],
  string
>;

type MajorMoveAnalysis = {
  move: string;
  designFunction: string;
  whyFormScalePlacement: string;
  classification: "retainedIdea" | "recalibratedIdea" | "newIdea" | "rejectedIdea";
};

type ExplicitAnswers = {
  didPlanERecalibrateUsefulFunctionsPlanDRemoved: string;
  didPlanEAvoidPlanCProblems: string;
  didPlanEAvoidPlanDRisk: string;
  strongestFinishedImage: string;
  isPlanEGenuinelyOriginal: string;
};

export type RecalibrationExperimentResult = {
  plan: DesignDirectorPlan;
  extractedPrinciples: string[];
  majorMoveAnalysis: MajorMoveAnalysis[];
  comparison: PlanCdeComparison;
  explicitAnswers: ExplicitAnswers;
  provider: string;
  latencyMs: number;
  callCount: 1;
  referenceManifest: ExperimentReferenceManifestEntry[];
};

export interface RecalibrationExperimentInput extends DesignDirectorV2Input {
  sourceImagePath: string;
  planCBaseline: DesignDirectorPlan;
  planDBaseline: DesignDirectorPlan;
}

function responseText(payload: unknown): string {
  const content = (payload as {
    choices?: Array<{ message?: { content?: unknown } }>;
  }).choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    return content.map((part) =>
      typeof part === "string"
        ? part
        : part && typeof part === "object" &&
            typeof (part as { text?: unknown }).text === "string"
          ? String((part as { text: string }).text)
          : "",
    ).join("");
  }
  return String(content ?? "");
}

function comparisonSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(
      PLAN_CDE_COMPARISON_DIMENSIONS.map((dimension) => [
        dimension,
        { type: "string" },
      ]),
    ),
    required: [...PLAN_CDE_COMPARISON_DIMENSIONS],
  };
}

function majorMoveSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      move: { type: "string" },
      designFunction: { type: "string" },
      whyFormScalePlacement: { type: "string" },
      classification: {
        type: "string",
        enum: ["retainedIdea", "recalibratedIdea", "newIdea", "rejectedIdea"],
      },
    },
    required: [
      "move",
      "designFunction",
      "whyFormScalePlacement",
      "classification",
    ],
  };
}

function explicitAnswersSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      didPlanERecalibrateUsefulFunctionsPlanDRemoved: { type: "string" },
      didPlanEAvoidPlanCProblems: { type: "string" },
      didPlanEAvoidPlanDRisk: { type: "string" },
      strongestFinishedImage: { type: "string" },
      isPlanEGenuinelyOriginal: { type: "string" },
    },
    required: [
      "didPlanERecalibrateUsefulFunctionsPlanDRemoved",
      "didPlanEAvoidPlanCProblems",
      "didPlanEAvoidPlanDRisk",
      "strongestFinishedImage",
      "isPlanEGenuinelyOriginal",
    ],
  };
}

function buildResponseSchema(eligibleIds: string[]) {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      extractedPrinciples: {
        type: "array",
        minItems: 3,
        maxItems: 5,
        items: { type: "string" },
      },
      planE: buildDesignDirectorPlanJsonSchema(eligibleIds),
      majorMoveAnalysis: {
        type: "array",
        minItems: 1,
        maxItems: 12,
        items: majorMoveSchema(),
      },
      comparison: comparisonSchema(),
      explicitAnswers: explicitAnswersSchema(),
    },
    required: [
      "extractedPrinciples",
      "planE",
      "majorMoveAnalysis",
      "comparison",
      "explicitAnswers",
    ],
  };
}

export class OpenAiDesignDirectorV2RecalibrationExperimentProvider {
  readonly id = `openai/${OPENAI_DESIGN_DIRECTOR_V2_MODEL}`;

  constructor(
    private readonly exemplars: Awaited<
      ReturnType<typeof loadPrincipleExtractionExemplars>
    >,
  ) {}

  async createPlan(
    input: RecalibrationExperimentInput,
    log: PipelineLogger,
  ): Promise<RecalibrationExperimentResult> {
    const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
    if (!token || !baseUrl) {
      throw new Error("Managed OpenAI multimodal provider is not configured");
    }
    const eligibleIds = input.eligibleCatalogCandidates.flatMap((candidate) =>
      candidate.id ? [candidate.id] : []);
    const manifest: ExperimentReferenceManifestEntry[] = [{
      imageNumber: 1,
      role: "authoritative-original-room",
      kind: "original-room",
      label: "IMAGE 1 — authoritative original customer room photograph",
      authority: "sole-source-room-authority",
      exactPath: input.sourceImagePath,
      sha256: null,
      dimensions: null,
    }, ...this.exemplars.manifest];
    const userContent: unknown[] = [
      {
        type: "text",
        text: "IMAGE 1 is the authoritative original customer room and the sole authority for camera, perspective, crop, architecture, walls, openings, ceiling, built-ins, millwork geometry, and existing-room conditions.",
      },
      { type: "image_url", image_url: { url: input.sourceImageUrl, detail: "high" } },
    ];
    for (const exemplar of this.exemplars.images) {
      userContent.push({
        type: "text",
        text: `IMAGE ${exemplar.imageNumber} is kind=design-quality-exemplar. It has zero source-room, camera, perspective, crop, architectural, layout, object, or catalog authority.`,
      });
      userContent.push({
        type: "image_url",
        image_url: { url: exemplar.dataUrl, detail: "high" },
      });
    }
    let imageNumber = 5;
    for (const candidate of input.eligibleCatalogCandidates) {
      const imageUrl = candidate.primaryReferenceImage?.url ?? candidate.imageUrls?.[0];
      if (!candidate.id || !imageUrl) continue;
      const label =
        `IMAGE ${imageNumber} — CATALOG CANDIDATE REFERENCE; product identity only; exact productId=${candidate.id}; name=${candidate.name}; category=${candidate.category}; not a design-quality exemplar and no source-room authority`;
      userContent.push({ type: "text", text: label });
      userContent.push({
        type: "image_url",
        image_url: { url: imageUrl, detail: "high" },
      });
      manifest.push({
        imageNumber,
        role: "catalog-candidate-reference",
        kind: "catalog-candidate",
        label,
        authority: "product-identity-only",
        exactPath: null,
        sha256: null,
        dimensions: null,
        productId: candidate.id,
      });
      imageNumber += 1;
    }
    userContent.push({
      type: "text",
      text: "Create exactly one original Plan E now. Return the required Experiment 5 JSON envelope and no commentary outside it.",
    });

    const systemPrompt = [
      buildDesignDirectorV2Prompt(input),
      buildPrincipleExtractionGuidance(input.planCBaseline),
      "EXPERIMENT 5 — RECALIBRATION BEFORE DELETION",
      "This is a controlled planning experiment only. Do not modify production V2, validate, compile, render, change the DesignDirectorPlan schema, or change the source room, catalog snapshot, references, guidance, model, or settings.",
      "The Experiment 4 principle-first instruction above remains active. Generate exactly one Plan E.",
      "When an otherwise valuable design move creates a scale, circulation, density, hierarchy, or integration problem, first consider whether the move can be recalibrated before eliminating its design function. Recalibration may change scale, proportion, visual weight, placement, orientation, spacing, silhouette, material, opacity, density, height, quantity, or relationship to surrounding elements.",
      "Do not preserve an object merely because a previous plan contained it. Do not remove an object merely because a previous execution was poorly calibrated. Preserve the design function when it improves the room, not necessarily the specific object.",
      "Do not choose between Plan C and Plan D or mechanically average them. Plan C and Plan D are diagnostic evidence only. Solve the underlying photographed room.",
      "Before finalizing, evaluate dominant mass, secondary mass, genuine middle-ground depth, foreground/middle/background, softness, organic counterpoint, scale, circulation, material repetition, visual-weight distribution, vertical interest, styling richness, residential character, and whole-room authorship.",
      "Plan C baseline for diagnostic comparison only:",
      JSON.stringify(input.planCBaseline),
      "Plan D baseline for diagnostic comparison only:",
      JSON.stringify(input.planDBaseline),
      `Compare Plan C, Plan D, and Plan E across exactly these dimensions: ${PLAN_CDE_COMPARISON_DIMENSIONS.join(", ")}.`,
      "For every major Plan E move, report its design function, why its form/scale/placement serves that function, and whether it is a retained idea, recalibrated idea, new idea, or rejected idea.",
      "Do not produce an aggregate numeric score.",
      "Return an object with extractedPrinciples, planE, majorMoveAnalysis, comparison, and explicitAnswers. planE must remain exactly the existing DesignDirectorPlan schema.",
    ].join("\n");

    const startedAt = Date.now();
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: OPENAI_DESIGN_DIRECTOR_V2_MODEL,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userContent },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "design_director_v2_experiment_5",
            strict: true,
            schema: buildResponseSchema(eligibleIds),
          },
        },
        max_completion_tokens: 8_000,
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 2_000);
      throw new Error(
        `Design Director V2 Experiment 5 unavailable (${response.status}): ${detail}`,
      );
    }
    const raw = responseText(await response.json())
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const parsed = JSON.parse(raw) as {
      extractedPrinciples: string[];
      planE: unknown;
      majorMoveAnalysis: MajorMoveAnalysis[];
      comparison: PlanCdeComparison;
      explicitAnswers: ExplicitAnswers;
    };
    const plan = validateDesignDirectorPlan(parsed.planE, eligibleIds);
    const latencyMs = Date.now() - startedAt;
    log.info({
      experiment: "v2-principle-first-recalibration-before-deletion",
      provider: this.id,
      latencyMs,
      callCount: 1,
      catalogFacts: input.eligibleCatalogCandidates.map(designDirectorCatalogFacts),
      selectedCatalogIds: plan.catalogSelections.map((selection) => selection.productId),
    }, "Completed the one-call Design Director V2 recalibration experiment");
    return {
      plan,
      extractedPrinciples: parsed.extractedPrinciples,
      majorMoveAnalysis: parsed.majorMoveAnalysis,
      comparison: parsed.comparison,
      explicitAnswers: parsed.explicitAnswers,
      provider: this.id,
      latencyMs,
      callCount: 1,
      referenceManifest: manifest,
    };
  }
}