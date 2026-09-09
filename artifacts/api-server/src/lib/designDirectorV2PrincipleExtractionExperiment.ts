import { createHash } from "node:crypto";
import type { CatalogPromptItem, PipelineLogger } from "./interiorRestyle.js";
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
import {
  type ExperimentReferenceManifestEntry,
  loadDesignQualityExemplars,
} from "./designDirectorV2CrossRoomExperiment.js";

export const PLAN_COMPARISON_DIMENSIONS = [
  "overallComposition",
  "dominantVsSecondaryMass",
  "objectScaleCalibration",
  "foregroundMiddleBackground",
  "visualWeightDistribution",
  "organicFormDistribution",
  "functionalZoneConnection",
  "materialRepetition",
  "stylingDensity",
  "softness",
  "negativeSpace",
  "circulation",
  "residentialCompleteness",
  "originality",
] as const;

export type PlanComparison = Record<
  (typeof PLAN_COMPARISON_DIMENSIONS)[number],
  string
>;

export type PrincipleExtractionAnswers = {
  didPrincipleExtractionImproveDesign: string;
  doesPlanDSolvePlanCWeaknesses: string;
  isPlanDMoreLikelyToReachExemplarQuality: string;
  didPlanDCopyAnyParticularExemplar: string;
};

export type PrincipleExtractionExperimentResult = {
  plan: DesignDirectorPlan;
  extractedPrinciples: string[];
  planComparison: PlanComparison;
  explicitAnswers: PrincipleExtractionAnswers;
  provider: string;
  latencyMs: number;
  callCount: 1;
  referenceManifest: ExperimentReferenceManifestEntry[];
};

export interface PrincipleExtractionExperimentInput extends DesignDirectorV2Input {
  sourceImagePath: string;
  planCBaseline: DesignDirectorPlan;
}

export function buildPrincipleExtractionGuidance(planC: DesignDirectorPlan): string {
  return `
V2 EXPERIMENT 4 — EXEMPLAR PRINCIPLE EXTRACTION BEFORE DESIGN

This is a reasoning-only experiment. Do not modify production V2 behavior, the
DesignDirectorPlan schema, deterministic validation, renderer compilation,
catalog behavior, Shop the Look behavior, or the exemplar set.

IMAGE 1 is the exact authoritative source room. Images 2, 3, and 4 are
cross-room design-quality exemplars. They have zero source-room, architectural,
camera, perspective, layout, object, and catalog authority.

Before creating Plan D, study Images 2–4 as a set and identify the 3–5 most
transferable compositional principles that would improve this specific
photographed room. The principles are temporary reasoning context only. They
must describe relationships, not objects or categories. Do not add them to
DesignDirectorPlan, persist them into renderer prose, or turn them into a
checklist.

Good abstraction includes balancing substantial architectural or furniture
masses with smaller softer forms; distributing visual weight across the whole
photograph; using foreground, middle-ground, and background scale to create
depth; preserving negative space only when surrounding elements make it
intentional; repeating materials or tones between zones; and using secondary
styling layers to connect major masses without clutter.

Do not translate principles into required categories. Do not require a lounge
chair, plant, rug, lamp, artwork, or any other specific object merely because
an exemplar contains one. Do not copy an exemplar layout. After extracting the
principles, design the strongest original North + Neighbor solution for the
actual source room. Catalog products remain opportunities, and non-shoppable
supporting design remains allowed.

Calibrate every major supporting object against both the available room and
surrounding furniture. “Substantial” does not mean oversized. “Layered” does
not mean crowded. “Negative space” does not mean leftover empty floor.
“Residential” does not mean concentrating a lounge-chair, lamp, and plant
vignette into every open area.

Evaluate the whole image before finalizing: dominant and secondary visual mass,
distribution of organic forms, relative scale, foreground/middle/background,
connected functional zones, material repetition, styling density, softness,
intentional negative space, believable circulation, and residential
completeness.

Plan C is supplied below for comparison only. It is not an instruction and
does not override the source-room facts:
${JSON.stringify(planC)}
`;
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
      PLAN_COMPARISON_DIMENSIONS.map((dimension) => [
        dimension,
        { type: "string" },
      ]),
    ),
    required: [...PLAN_COMPARISON_DIMENSIONS],
  };
}

function answersSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      didPrincipleExtractionImproveDesign: { type: "string" },
      doesPlanDSolvePlanCWeaknesses: { type: "string" },
      isPlanDMoreLikelyToReachExemplarQuality: { type: "string" },
      didPlanDCopyAnyParticularExemplar: { type: "string" },
    },
    required: [
      "didPrincipleExtractionImproveDesign",
      "doesPlanDSolvePlanCWeaknesses",
      "isPlanDMoreLikelyToReachExemplarQuality",
      "didPlanDCopyAnyParticularExemplar",
    ],
  };
}

function buildExperimentResponseSchema(eligibleIds: string[]) {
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
      planD: buildDesignDirectorPlanJsonSchema(eligibleIds),
      planComparison: comparisonSchema(),
      explicitAnswers: answersSchema(),
    },
    required: [
      "extractedPrinciples",
      "planD",
      "planComparison",
      "explicitAnswers",
    ],
  };
}

export async function loadPrincipleExtractionExemplars(
  workspaceRoot: string,
) {
  // The cross-room loader is hash- and dimension-locked to References 02, 03,
  // and 04. Its manifest is therefore the exact Plan C exemplar manifest.
  return loadDesignQualityExemplars(workspaceRoot);
}

export class OpenAiDesignDirectorV2PrincipleExtractionExperimentProvider {
  readonly id = `openai/${OPENAI_DESIGN_DIRECTOR_V2_MODEL}`;

  constructor(
    private readonly exemplars: Awaited<
      ReturnType<typeof loadPrincipleExtractionExemplars>
    >,
  ) {}

  async createPlan(
    input: PrincipleExtractionExperimentInput,
    log: PipelineLogger,
  ): Promise<PrincipleExtractionExperimentResult> {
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
      text: "Create exactly one original Plan D now. Return the required Experiment 4 JSON envelope and no commentary outside it.",
    });

    const systemPrompt = [
      buildDesignDirectorV2Prompt(input),
      buildPrincipleExtractionGuidance(input.planCBaseline),
      "The extracted principles are temporary reasoning context. Include them in the experiment envelope for reporting, but do not put them into planD fields.",
      `Compare Plan D to Plan C across exactly these dimensions: ${PLAN_COMPARISON_DIMENSIONS.join(", ")}.`,
      "Do not produce an aggregate numeric score.",
      "The explicit answers must directly answer whether principle extraction improved the design, whether Plan D solves the oversized-chair/dense-tree/isolated-vignette weaknesses, whether Plan D is more likely to reach exemplar quality, and whether it copied any particular exemplar.",
      "For this experiment, return an object with extractedPrinciples, planD, planComparison, and explicitAnswers. planD must remain exactly the existing DesignDirectorPlan schema.",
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
            name: "design_director_v2_experiment_4",
            strict: true,
            schema: buildExperimentResponseSchema(eligibleIds),
          },
        },
        max_completion_tokens: 8_000,
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 2_000);
      throw new Error(
        `Design Director V2 Experiment 4 unavailable (${response.status}): ${detail}`,
      );
    }

    const raw = responseText(await response.json())
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const parsed = JSON.parse(raw) as {
      extractedPrinciples: string[];
      planD: unknown;
      planComparison: PlanComparison;
      explicitAnswers: PrincipleExtractionAnswers;
    };
    const plan = validateDesignDirectorPlan(parsed.planD, eligibleIds);
    const latencyMs = Date.now() - startedAt;
    log.info({
      experiment: "v2-exemplar-principle-extraction-before-design",
      provider: this.id,
      latencyMs,
      callCount: 1,
      catalogFacts: input.eligibleCatalogCandidates.map(designDirectorCatalogFacts),
      selectedCatalogIds: plan.catalogSelections.map((selection) => selection.productId),
    }, "Completed the one-call Design Director V2 principle-extraction experiment");
    return {
      plan,
      extractedPrinciples: parsed.extractedPrinciples,
      planComparison: parsed.planComparison,
      explicitAnswers: parsed.explicitAnswers,
      provider: this.id,
      latencyMs,
      callCount: 1,
      referenceManifest: manifest,
    };
  }
}

export function hashPlan(plan: DesignDirectorPlan): string {
  return createHash("sha256").update(JSON.stringify(plan)).digest("hex");
}