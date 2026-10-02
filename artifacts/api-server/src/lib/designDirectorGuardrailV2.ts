import type { PipelineLogger } from "./interiorRestyle.js";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import type {
  V2CorrectionRequest,
  V2DesignDirectorCorrector,
} from "./designDirectorCorrectionV2.js";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
  evaluateV2DesignDirectorPlan,
  remainingCandidatesAfterObjectiveConflicts,
  type V2ObjectiveConflict,
  type V2ValidationDiagnostics,
  type V2ValidationInput,
} from "./designDirectorValidationV2.js";
import type { DesignDirectorV2Input } from "./designDirectorProviderV2.js";

export interface V2GuardrailOutcome {
  originalPlan: DesignDirectorPlan;
  initialConflicts: V2ObjectiveConflict[];
  correctionUsed: boolean;
  correctedPlan: DesignDirectorPlan | null;
  finalPlan: DesignDirectorPlan;
  diagnostics: V2ValidationDiagnostics;
  finalEligibleCatalogProductIds: string[];
}

export class V2CorrectionFailedError extends Error {
  readonly code = "V2_CORRECTION_FAILED" as const;
  constructor(
    readonly initialConflicts: V2ObjectiveConflict[],
    readonly correctedConflicts: V2ObjectiveConflict[],
    readonly correctedPlan: DesignDirectorPlan | null,
  ) {
    super("The single V2 objective correction still contains objective conflicts.");
  }
}

export class V2InitialValidationFailedError extends Error {
  readonly code = "V2_INITIAL_VALIDATION_FAILED" as const;
  constructor(readonly initialConflicts: V2ObjectiveConflict[]) {
    super(`Single-attempt validation failed; no correction requested: ${
      initialConflicts.map((conflict) => conflict.code).join(", ")
    }`);
  }
}

export async function validateAndCorrectV2Plan(
  validationInput: V2ValidationInput,
  providerInput: DesignDirectorV2Input,
  corrector: V2DesignDirectorCorrector,
  log: PipelineLogger,
  options: { allowCorrection?: boolean } = {},
): Promise<V2GuardrailOutcome> {
  const initial = evaluateV2DesignDirectorPlan(validationInput);
  if (initial.result.status === "valid") {
    return {
      originalPlan: validationInput.plan,
      initialConflicts: [],
      correctionUsed: false,
      correctedPlan: null,
      finalPlan: validationInput.plan,
      diagnostics: initial.diagnostics,
      finalEligibleCatalogProductIds:
        validationInput.eligibleCatalogCandidates.flatMap((item) => item.id ? [item.id] : []),
    };
  }
  if (options.allowCorrection === false) {
    throw new V2InitialValidationFailedError(initial.result.conflicts);
  }
  const remaining = remainingCandidatesAfterObjectiveConflicts(
    validationInput.eligibleCatalogCandidates,
    initial.result.conflicts,
  );
  const request: V2CorrectionRequest = {
    originalPlan: validationInput.plan,
    conflicts: initial.result.conflicts,
    providerInput,
    remainingEligibleCatalogCandidates: remaining,
    permissions: validationInput.permissions ?? DEFAULT_V2_REDESIGN_PERMISSIONS,
  };
  let correctedPlan: DesignDirectorPlan | null = null;
  try {
    correctedPlan = await corrector.correctPlan(request, log);
  } catch (error) {
    log.info({
      pipelineVersion: validationInput.freshCatalogFurnishing ? "v2-fresh" : "v2",
      code: "V2_CORRECTION_FAILED",
      err: String(error),
      initialConflicts: initial.result.conflicts,
    }, "The single Design Director V2 correction call failed");
    throw new V2CorrectionFailedError(initial.result.conflicts, [], null);
  }
  const remainingIds = new Set(remaining.flatMap((item) => item.id ? [item.id] : []));
  const corrected = evaluateV2DesignDirectorPlan({
    ...validationInput,
    plan: correctedPlan,
    eligibleCatalogCandidates: remaining,
    catalogRecords: validationInput.catalogRecords
      .filter((record) => remainingIds.has(record.id)),
  });
  if (corrected.result.status === "objective_conflict") {
    log.info({
      pipelineVersion: validationInput.freshCatalogFurnishing ? "v2-fresh" : "v2",
      code: "V2_CORRECTION_FAILED",
      initialConflicts: initial.result.conflicts,
      correctedConflicts: corrected.result.conflicts,
    }, "Corrected Design Director V2 plan still has objective conflicts");
    throw new V2CorrectionFailedError(
      initial.result.conflicts,
      corrected.result.conflicts,
      correctedPlan,
    );
  }
  return {
    originalPlan: validationInput.plan,
    initialConflicts: initial.result.conflicts,
    correctionUsed: true,
    correctedPlan,
    finalPlan: correctedPlan,
    diagnostics: corrected.diagnostics,
    finalEligibleCatalogProductIds: [...remainingIds],
  };
}