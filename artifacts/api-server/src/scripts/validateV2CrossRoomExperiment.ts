import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import { configuredDesignDirectorV2Corrector } from "../lib/designDirectorCorrectionV2.js";
import type { DesignDirectorPlan } from "../lib/designDirectorPlanV2.js";
import { loadCurrentCatalogRecords } from "../lib/designDirectorV2.js";
import {
  designDirectorCatalogFacts,
  type DesignDirectorV2Input,
} from "../lib/designDirectorProviderV2.js";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
  evaluateV2DesignDirectorPlan,
  remainingCandidatesAfterObjectiveConflicts,
  type V2ObjectiveConflict,
  type V2ValidationDiagnostics,
  type V2ValidationEvaluation,
} from "../lib/designDirectorValidationV2.js";
import type { CatalogPromptItem, PipelineLogger } from "../lib/interiorRestyle.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";

const OFFICE_JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const PLAN_C_REPORT =
  "reports/design-director-v2-cross-room-office-2026-09-08T21-54-50-809Z-9eca11c8-032448eb5d87.raw.json";
const CHANDELIER_ID = "f6b4bdc6-b8e8-412a-8f8e-65b583d16066";
const workspaceRoot = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();
const resolveWorkspacePath = (filePath: string) =>
  path.isAbsolute(filePath) ? filePath : path.resolve(workspaceRoot, filePath);
const sha256 = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

type PlanCReport = {
  experiment: string;
  sourceJobId: string;
  baselineReport: string;
  eligibleCatalogCandidates: unknown[];
  designDirectorPlan: DesignDirectorPlan;
  provider: string;
  designDirectorCallCount: number;
  designDirectorLatencyMs: number;
};

function selectedProducts(
  plan: DesignDirectorPlan,
  candidates: CatalogPromptItem[],
) {
  const byId = new Map(candidates.flatMap((candidate) =>
    candidate.id ? [[candidate.id, candidate] as const] : []));
  return plan.catalogSelections.map((selection) => {
    const candidate = byId.get(selection.productId);
    return {
      productId: selection.productId,
      name: candidate?.name ?? null,
      category: candidate?.category ?? null,
      dimensionsIn: {
        width: candidate?.widthIn ?? null,
        depth: candidate?.depthIn ?? null,
        height: candidate?.heightIn ?? null,
      },
      referenceImageAvailable: Boolean(
        candidate?.primaryReferenceImage?.url ?? candidate?.imageUrls?.[0],
      ),
      role: selection.role,
      placementIntent: selection.placementIntent,
    };
  });
}

function conflictsFor(
  conflicts: V2ObjectiveConflict[],
  codes: V2ObjectiveConflict["code"][],
) {
  return conflicts.filter((conflict) => codes.includes(conflict.code));
}

function validationSummary(
  evaluation: V2ValidationEvaluation,
): {
  status: V2ValidationEvaluation["result"]["status"];
  conflicts: V2ObjectiveConflict[];
  diagnostics: V2ValidationDiagnostics;
} {
  return {
    status: evaluation.result.status,
    conflicts: evaluation.result.status === "objective_conflict"
      ? evaluation.result.conflicts
      : [],
    diagnostics: evaluation.diagnostics,
  };
}

const planCBytes = await fs.readFile(resolveWorkspacePath(PLAN_C_REPORT));
const planCReport = JSON.parse(planCBytes.toString("utf8")) as PlanCReport;
if (
  planCReport.experiment !== "v2-cross-room-visual-exemplars" ||
  planCReport.sourceJobId !== OFFICE_JOB_ID ||
  planCReport.designDirectorCallCount !== 1
) {
  throw new Error("The immutable one-call Plan C report is required");
}
const baselineBytes = await fs.readFile(
  resolveWorkspacePath(planCReport.baselineReport),
);
const baseline = JSON.parse(baselineBytes.toString("utf8")) as {
  sourceJobId: string;
  eligibleCatalogCandidates: unknown[];
};
if (baseline.sourceJobId !== OFFICE_JOB_ID) {
  throw new Error("Plan C baseline source job drift");
}

const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, OFFICE_JOB_ID))
  .limit(1);
if (!job || job.roomType !== "home-office" || !job.roomAnalysis) {
  throw new Error("Exact persisted office job with room analysis is required");
}

const events: Array<{ message: string; fields: unknown }> = [];
const log: PipelineLogger = {
  info(fields, message) {
    events.push({ message, fields });
    console.log(JSON.stringify({ message, fields }));
  },
};
const candidates = await matchCatalogItems(
  job.roomType,
  job.styleId ?? "earthy-modern",
  500,
  log,
);
const currentCatalogFacts = candidates.map(designDirectorCatalogFacts);
assert.deepStrictEqual(
  currentCatalogFacts,
  baseline.eligibleCatalogCandidates,
  "current eligible catalog facts must match the approved baseline",
);
assert.deepStrictEqual(
  currentCatalogFacts,
  planCReport.eligibleCatalogCandidates,
  "current eligible catalog facts must match Plan C",
);

const catalogRecords = await loadCurrentCatalogRecords(candidates);
const roomAnalysis = job.roomAnalysis as RoomAnalysis;
const roomDimensions = job.roomDimensions && typeof job.roomDimensions === "object"
  ? job.roomDimensions as {
      widthFt?: number;
      lengthFt?: number;
      ceilingHeightFt?: number;
    }
  : undefined;
const validationInput = {
  plan: planCReport.designDirectorPlan,
  roomAnalysis,
  eligibleCatalogCandidates: candidates,
  catalogRecords,
  roomDimensions,
  permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
};
const initial = evaluateV2DesignDirectorPlan(validationInput);
const initialConflicts = initial.result.status === "objective_conflict"
  ? initial.result.conflicts
  : [];

const lockBasis = JSON.stringify({
  experiment: "v2-cross-room-plan-c-objective-validation",
  planCSha256: sha256(planCBytes),
  baselineSha256: sha256(baselineBytes),
});
const experimentKey = sha256(lockBasis);
const lockPath = resolveWorkspacePath(
  `reports/.locks/design-director-v2-cross-room-validation-${experimentKey}.lock.json`,
);
await fs.mkdir(path.dirname(lockPath), { recursive: true });
const startedAt = new Date().toISOString();
await fs.writeFile(lockPath, `${JSON.stringify({
  experiment: "v2-cross-room-plan-c-objective-validation",
  sourceJobId: OFFICE_JOB_ID,
  sourcePlanCReport: PLAN_C_REPORT,
  sourcePlanCSha256: sha256(planCBytes),
  validationStartedAt: startedAt,
  maximumCorrectionCalls: initialConflicts.length > 0 ? 1 : 0,
  rendererCompilationAuthorized: false,
  imageGenerationAuthorized: false,
}, null, 2)}\n`, { flag: "wx" });

let correctionInvoked = false;
let correctionLatencyMs: number | null = null;
let correctedPlan: DesignDirectorPlan | null = null;
let correctedEvaluation: V2ValidationEvaluation | null = null;
let correctedConflicts: V2ObjectiveConflict[] = [];
let terminalFailure: "V2_CORRECTION_FAILED" | null = null;
let correctionError: string | null = null;
let finalEligibleCandidates = candidates;

if (initialConflicts.length > 0) {
  correctionInvoked = true;
  finalEligibleCandidates = remainingCandidatesAfterObjectiveConflicts(
    candidates,
    initialConflicts,
  );
  const storage = new ObjectStorageService();
  const sourceImageUrl = await storage.getSignedDownloadUrl(
    job.sourceStorageKey,
    3600,
  );
  const providerInput: DesignDirectorV2Input = {
    sourceImageUrl,
    roomAnalysis,
    roomType: job.roomType,
    moodId: job.moodId,
    customerRequest: [
      "Preserve the aesthetic ambition, whole-room composition, spatial layering,",
      "softness, scale variation, material richness, and residential completeness",
      "of Plan C. Correct only supplied objective conflicts. Do not regress to a",
      "sparse workstation-only solution. Do not invent architecture or infrastructure.",
      "If an infeasible object must be removed, redesign the complete composition",
      "so the whole room remains resolved.",
    ].join(" "),
    eligibleCatalogCandidates: candidates,
  };
  const correctionStartedAt = Date.now();
  try {
    correctedPlan = await configuredDesignDirectorV2Corrector().correctPlan({
      originalPlan: planCReport.designDirectorPlan,
      conflicts: initialConflicts,
      providerInput,
      remainingEligibleCatalogCandidates: finalEligibleCandidates,
      permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
    }, log);
    correctionLatencyMs = Date.now() - correctionStartedAt;
    const remainingIds = new Set(finalEligibleCandidates.flatMap((candidate) =>
      candidate.id ? [candidate.id] : []));
    correctedEvaluation = evaluateV2DesignDirectorPlan({
      ...validationInput,
      plan: correctedPlan,
      eligibleCatalogCandidates: finalEligibleCandidates,
      catalogRecords: catalogRecords.filter((record) =>
        remainingIds.has(record.id)),
    });
    correctedConflicts = correctedEvaluation.result.status === "objective_conflict"
      ? correctedEvaluation.result.conflicts
      : [];
    if (correctedConflicts.length > 0) terminalFailure = "V2_CORRECTION_FAILED";
  } catch (error) {
    terminalFailure = "V2_CORRECTION_FAILED";
    correctionError = error instanceof Error ? error.message : String(error);
  }
}

const finalPlan = correctedPlan ?? planCReport.designDirectorPlan;
const finalEvaluation = correctedEvaluation ?? initial;
const finalStatus = terminalFailure ??
  (finalEvaluation.result.status === "valid" ? "valid" : "objective_conflict");
const guestSupportingItems = planCReport.designDirectorPlan.supportingDesign
  .filter((item) => /guest chair|pedestal table|olive tree/i.test(item.item));
const guestCatalogSelections = planCReport.designDirectorPlan.catalogSelections
  .filter((selection) => /guest chair|occasional table|beside the new guest/i.test(
    `${selection.role} ${selection.placementIntent}`,
  ));
const sourceGeometryIsQuantitative = Boolean(
  roomDimensions?.widthFt && roomDimensions?.lengthFt,
);
const guestItemsHaveQuantitativeFootprints = guestSupportingItems.every((item) =>
  /\d+(?:\.\d+)?\s*(?:inches|inch|in|feet|foot|ft)\b/i.test(
    `${item.item} ${item.placementIntent}`,
  ));
const guestZoneAssessmentStatus =
  sourceGeometryIsQuantitative && guestItemsHaveQuantitativeFootprints
    ? "no_objective_conflict_detected"
    : "indeterminate_insufficient_quantitative_geometry";

const runId =
  `${startedAt.replace(/[:.]/g, "-")}-${job.id.slice(0, 8)}-${experimentKey.slice(0, 12)}`;
const reportPath =
  `reports/design-director-v2-cross-room-validation-${runId}.json`;
const report = {
  experiment: "v2-cross-room-plan-c-objective-validation",
  pipelineVersion: "v2",
  acceptanceStage: "deterministic_truth_validation",
  runId,
  runStartedAt: startedAt,
  sourceJobId: OFFICE_JOB_ID,
  sourcePlanCReport: {
    path: PLAN_C_REPORT,
    sha256: sha256(planCBytes),
  },
  sourceBaselineReport: {
    path: planCReport.baselineReport,
    sha256: sha256(baselineBytes),
  },
  originalPlanCPlanning: {
    provider: planCReport.provider,
    callCount: planCReport.designDirectorCallCount,
    latencyMs: planCReport.designDirectorLatencyMs,
  },
  catalogSnapshot: {
    candidateCount: currentCatalogFacts.length,
    matchedBaseline: true,
    matchedPlanC: true,
  },
  originalPlanCSelectedProducts: selectedProducts(
    planCReport.designDirectorPlan,
    candidates,
  ),
  originalDesignDirectorPlan: planCReport.designDirectorPlan,
  completeObjectiveValidationResult: validationSummary(initial),
  chandelierInstallationResult: {
    productId: CHANDELIER_ID,
    selected: planCReport.designDirectorPlan.catalogSelections
      .some((selection) => selection.productId === CHANDELIER_ID),
    observedSupportedCeilingElectricalOrMountingPoint:
      initial.diagnostics.selectedCeilingFixtureHasObservedInstallationPoint,
    electricalConstructionAuthorized:
      DEFAULT_V2_REDESIGN_PERMISSIONS.construction.electrical,
    result: conflictsFor(initialConflicts, ["V2_UNSUPPORTED_INSTALLATION"])
      .some((conflict) => conflict.productId === CHANDELIER_ID ||
        /ceiling fixture/i.test(conflict.message))
      ? "V2_UNSUPPORTED_INSTALLATION"
      : "passed",
    conflicts: conflictsFor(initialConflicts, ["V2_UNSUPPORTED_INSTALLATION"]),
  },
  guestZonePhysicalFitResult: {
    result: guestZoneAssessmentStatus,
    deterministicValidatorResult: initial.diagnostics.physicalFitValidation,
    sourceRoomDimensions: roomDimensions ?? null,
    estimatedCeilingHeightFt: roomAnalysis.estimatedCeilingHeightFt,
    guestSupportingItems,
    guestCatalogSelections,
    basis: sourceGeometryIsQuantitative && guestItemsHaveQuantitativeFootprints
      ? "Known room dimensions and explicit item footprints produced no deterministic conflict."
      : "The source facts and Plan C do not provide enough quantitative floor-plane geometry and item footprints to prove either fit or collision. No conflict is invented.",
  },
  guestZoneCirculationResult: {
    result: guestZoneAssessmentStatus,
    deterministicValidatorResult: initial.diagnostics.circulationValidation,
    authoritativeCirculationPaths: roomAnalysis.circulationPaths,
    authoritativeConstraints: roomAnalysis.constraints,
    basis: "Plan C explicitly preserves the right-side route, workstation operation, task-chair movement, and outlet clearance. Existing facts do not quantify the residual clearances, so the validator detects no explicit obstruction but cannot prove the full grouping fits.",
  },
  allObjectiveConflicts: initialConflicts,
  correction: {
    invoked: correctionInvoked,
    callCount: correctionInvoked ? 1 : 0,
    latencyMs: correctionLatencyMs,
    error: correctionError,
    instruction:
      "Preserve Plan C's aesthetic ambition and complete-room composition; correct only objective conflicts; do not regress to a sparse workstation-only solution or invent infrastructure.",
    remainingEligibleCatalogProductIds: finalEligibleCandidates.flatMap(
      (candidate) => candidate.id ? [candidate.id] : [],
    ),
  },
  correctedDesignDirectorPlan: correctedPlan,
  correctedCatalogSelections: correctedPlan?.catalogSelections ?? null,
  correctedSupportingDesign: correctedPlan?.supportingDesign ?? null,
  correctedWholeRoomAssessment: correctedPlan?.wholeRoomAssessment ?? null,
  finalRevalidationResult: correctedEvaluation
    ? validationSummary(correctedEvaluation)
    : null,
  correctedObjectiveConflicts: correctedConflicts,
  finalStatus,
  terminalFailure,
  finalValidatedDesignDirectorPlan:
    finalStatus === "valid" ? finalPlan : null,
  finalSelectedCatalogProducts:
    finalStatus === "valid"
      ? selectedProducts(finalPlan, finalEligibleCandidates)
      : [],
  aestheticJudgmentBoundary: {
    confirmed:
      "No aesthetic or compositional judgment was used as a deterministic rejection criterion.",
    notEvaluated: [
      "richness",
      "softness",
      "residential character",
      "layering",
      "art",
      "greenery",
      "styling",
      "asymmetry",
      "material taste",
      "negative-space quality",
      "transformation ambition",
    ],
    objectiveCriteriaOnly: [
      "catalog identity and reference availability",
      "dimensions and physical fit evidence",
      "openings and locked architecture",
      "circulation and required workstation function",
      "exact-existing-object claims",
      "installation and buildability",
      "authorized fixed-finish changes",
    ],
  },
  controlProof: {
    designDirectorRerunBeforeValidation: false,
    initialValidationInvocationCount: 1,
    correctionCallCount: correctionInvoked ? 1 : 0,
    finalRevalidationInvocationCount: correctedEvaluation ? 1 : 0,
    secondCorrectionCallAuthorized: false,
    rendererCompilerInvoked: false,
    rendererInvoked: false,
    imageGenerationInvoked: false,
    productionJobRowModified: false,
  },
  stoppedBeforeRendererCompilation: true,
  stoppedBeforeRendering: true,
  imageGenerationInvoked: false,
  events,
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolveWorkspacePath(reportPath), serialized, { flag: "wx" });
await fs.chmod(resolveWorkspacePath(reportPath), 0o444);
await fs.chmod(lockPath, 0o444);
console.log(JSON.stringify({
  event: "design_director_v2_cross_room_validation_complete",
  reportPath,
  reportSha256: sha256(serialized),
  initialConflictCodes: initialConflicts.map((conflict) => conflict.code),
  correctionInvoked,
  correctionLatencyMs,
  finalStatus,
  correctedSelectedCatalogProductIds:
    correctedPlan?.catalogSelections.map((selection) => selection.productId) ?? [],
  guestZoneAssessmentStatus,
  rendererCompilerInvoked: false,
  imageGenerationInvoked: false,
}));