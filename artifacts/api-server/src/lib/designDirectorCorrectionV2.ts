import type { PipelineLogger } from "./interiorRestyle.js";
import {
  buildDesignDirectorV2UserContent,
  designDirectorCatalogFacts,
  OPENAI_DESIGN_DIRECTOR_V2_MODEL,
  V2_SUPPORTING_DESIGN_GUIDANCE,
  type DesignDirectorV2Input,
} from "./designDirectorProviderV2.js";
import {
  buildDesignDirectorPlanJsonSchema,
  validateDesignDirectorPlan,
  type DesignDirectorPlan,
} from "./designDirectorPlanV2.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import type {
  V2ObjectiveConflict,
  V2RedesignPermissions,
} from "./designDirectorValidationV2.js";

export interface V2CorrectionRequest {
  originalPlan: DesignDirectorPlan;
  conflicts: V2ObjectiveConflict[];
  providerInput: DesignDirectorV2Input;
  remainingEligibleCatalogCandidates: DesignDirectorV2Input["eligibleCatalogCandidates"];
  permissions: V2RedesignPermissions;
}

export interface V2DesignDirectorCorrector {
  readonly id: string;
  correctPlan(
    request: V2CorrectionRequest,
    log: PipelineLogger,
  ): Promise<DesignDirectorPlan>;
}

export function authoritativeSourceLabels(analysis: RoomAnalysis): string[] {
  const fixed = analysis.fixedElements;
  const openings = analysis.openings;
  const labels = [
    ...(analysis.observedObjects ?? [])
      .filter((item) => item.visuallyObserved &&
        (item.confidence === "high" || item.confidence === "medium"))
      .map((item) => item.displayLabel),
    ...(fixed?.builtIns ?? []),
    ...(fixed?.permanentFeatures ?? []),
    fixed?.flooring?.description ?? "",
    fixed?.wallFinish?.color ? `wall finish: ${fixed.wallFinish.color}` : "",
    fixed?.trimAndMillwork ?? "",
    ...(openings?.windows ?? []).map((opening) => `window on ${opening.wallId}`),
    ...(openings?.doors ?? []).map((opening) => `door on ${opening.wallId}`),
  ];
  return [...new Set(labels.map((label) => label.trim()).filter(Boolean))];
}

export function preserveApprovedDesignDirection(
  original: DesignDirectorPlan,
  corrected: DesignDirectorPlan,
): DesignDirectorPlan {
  return {
    ...corrected,
    roomType: original.roomType,
    designIntent: original.designIntent,
    functionalRequirements: original.functionalRequirements,
    transformationLevel: original.transformationLevel,
    materialDirection: original.materialDirection,
    stylingDirection: original.stylingDirection,
    negativeDirection: original.negativeDirection,
    wholeRoomAssessment: original.wholeRoomAssessment,
  };
}

export function buildDesignDirectorV2CorrectionPrompt(
  request: V2CorrectionRequest,
): string {
  return [
    "Your DesignDirectorPlan contains the following objective conflicts.",
    "Revise the design while preserving your overall design intent.",
    "Do not argue with these facts. Do not invent architecture or infrastructure.",
    "Use only the remaining eligible catalog products. Return a complete replacement DesignDirectorPlan.",
    "The roomType, designIntent, functionalRequirements, transformationLevel, materialDirection, stylingDirection, negativeDirection, and wholeRoomAssessment are approved design direction and must remain unchanged.",
    "For exactExistingObjectsToKeep.object, copy one AUTHORITATIVE SOURCE LABEL verbatim. Never embellish, combine, or rename source objects.",
    "Continue to design the entire visible room. supportingDesign remains available for generated, non-catalog furnishings and decor needed for a complete composition.",
    V2_SUPPORTING_DESIGN_GUIDANCE,
    "A rejected catalog product does not prohibit its category. supportingDesign must remain separate from catalogSelections and must not contain catalog product identities.",
    "Reassess intentional negative space versus under-design in wholeRoomAssessment.compositionAssessment.",
    "Preserve the approved design functions and compositional logic wherever objectively feasible.",
    "If a particular physical expression conflicts with source-room truth, first consider whether its scale, placement, proportion, silhouette, density, or form can be recalibrated.",
    "Do not regress automatically to an under-designed or functionally incomplete solution. Preserve approved design functions and whole-room composition wherever objectively feasible. Do not restore a prior plan. Solve only the supplied objective conflicts while retaining the strongest original whole-room composition.",
    "This is the only correction pass.",
    "ORIGINAL VALIDATED PLAN",
    JSON.stringify(request.originalPlan),
    "OBJECTIVE CONFLICTS",
    "Each conflict includes machine-readable context: code, canonical target, inferred operation, authoritative source fact, allowed and disallowed operations, issue type, and evidence status where applicable. Treat these as semantic facts; do not parrot undocumented wording.",
    JSON.stringify(request.conflicts),
    "AUTHORITATIVE ARCHITECTURE FACTS",
    JSON.stringify({
      fixedElements: request.providerInput.roomAnalysis.fixedElements,
      openings: request.providerInput.roomAnalysis.openings,
      focalWall: request.providerInput.roomAnalysis.focalWall,
      estimatedCeilingHeightFt:
        request.providerInput.roomAnalysis.estimatedCeilingHeightFt,
      observedObjects: request.providerInput.roomAnalysis.observedObjects ?? null,
    }),
    "AUTHORITATIVE SOURCE LABELS FOR EXACT PRESERVATION",
    JSON.stringify(authoritativeSourceLabels(request.providerInput.roomAnalysis)),
    "AUTHORITATIVE CIRCULATION FACTS",
    JSON.stringify({
      circulationPaths: request.providerInput.roomAnalysis.circulationPaths,
      constraints: request.providerInput.roomAnalysis.constraints,
    }),
    "ALLOWED FINISH-EDITING AND CONSTRUCTION PERMISSIONS",
    JSON.stringify(request.permissions),
    "REMAINING ELIGIBLE CATALOG CANDIDATES",
    JSON.stringify(
      request.remainingEligibleCatalogCandidates.map(designDirectorCatalogFacts),
    ),
  ].join("\n");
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

export class OpenAiDesignDirectorV2Corrector
implements V2DesignDirectorCorrector {
  readonly id = `openai/${OPENAI_DESIGN_DIRECTOR_V2_MODEL}`;

  async correctPlan(
    request: V2CorrectionRequest,
    log: PipelineLogger,
  ): Promise<DesignDirectorPlan> {
    const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
    if (!token || !baseUrl) {
      throw new Error("Managed OpenAI correction provider is not configured");
    }
    const eligibleIds = request.remainingEligibleCatalogCandidates.flatMap(
      (candidate) => candidate.id ? [candidate.id] : [],
    );
    const sourceLabels = authoritativeSourceLabels(request.providerInput.roomAnalysis);
    const userContent = buildDesignDirectorV2UserContent({
      ...request.providerInput,
      eligibleCatalogCandidates: request.remainingEligibleCatalogCandidates,
    });
    userContent.push({
      type: "text",
      text: buildDesignDirectorV2CorrectionPrompt(request),
    });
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
          {
            role: "system",
            content:
              "You are correcting objective truth conflicts in a design you already created. " +
              "Code owns the supplied facts; you retain all subjective design decisions.",
          },
          { role: "user", content: userContent },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "corrected_design_director_plan_v2",
            strict: true,
            schema: buildDesignDirectorPlanJsonSchema(eligibleIds, {
              exactExistingObjectLabels: sourceLabels,
            }),
          },
        },
        max_completion_tokens: 8_000,
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 2_000);
      throw new Error(
        `Design Director V2 correction unavailable (${response.status}): ${detail}`,
      );
    }
    const raw = responseText(await response.json())
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const plan = preserveApprovedDesignDirection(
      request.originalPlan,
      validateDesignDirectorPlan(JSON.parse(raw), eligibleIds, {
        exactExistingObjectLabels: sourceLabels,
      }),
    );
    log.info({
      pipelineVersion: "v2",
      provider: this.id,
      latencyMs: Date.now() - startedAt,
      correctedSelectedCatalogIds:
        plan.catalogSelections.map((selection) => selection.productId),
      objectiveConflictCount: request.conflicts.length,
    }, "Completed the single Design Director V2 objective correction");
    return plan;
  }
}

export function configuredDesignDirectorV2Corrector(): V2DesignDirectorCorrector {
  return new OpenAiDesignDirectorV2Corrector();
}