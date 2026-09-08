import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import type { PipelineLogger } from "../lib/interiorRestyle.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";
import { validateDesignDirectorPlan } from "../lib/designDirectorPlanV2.js";
import {
  configuredDesignDirectorV2Corrector,
} from "../lib/designDirectorCorrectionV2.js";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
  evaluateV2DesignDirectorPlan,
} from "../lib/designDirectorValidationV2.js";
import {
  V2CorrectionFailedError,
  validateAndCorrectV2Plan,
} from "../lib/designDirectorGuardrailV2.js";
import {
  designDirectorCatalogFacts,
  type DesignDirectorV2Input,
} from "../lib/designDirectorProviderV2.js";
import { loadCurrentCatalogRecords } from "../lib/designDirectorV2.js";

const args = process.argv.slice(2).filter((argument) => argument !== "--");
const [jobId, originalReportPath, mode] = args;
const resumeCorrectedPlan = mode === "resume-corrected";
if (!jobId || !originalReportPath) {
  throw new Error("Pass the persisted office job ID and Step 3 report path");
}
const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, jobId))
  .limit(1);
if (!job || job.roomType !== "home-office" || !job.roomAnalysis) {
  throw new Error("Persisted office job with room analysis is required");
}
const workspaceRoot = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();
const resolvedOriginalReportPath = path.isAbsolute(originalReportPath)
  ? originalReportPath
  : path.resolve(workspaceRoot, originalReportPath);
const step3 = JSON.parse(await fs.readFile(resolvedOriginalReportPath, "utf8")) as {
  designDirectorPlan?: unknown;
  terminalFailure?: {
    correctedPlan?: unknown;
    initialConflicts?: Array<{ productId?: string }>;
  } | null;
};
const events: Array<{ message: string; fields: unknown }> = [];
const log: PipelineLogger = {
  info(fields, message) {
    events.push({ message, fields });
    console.log(JSON.stringify({ message, fields }));
  },
};
const storage = new ObjectStorageService();
const sourceImageUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);
const candidates = await matchCatalogItems(
  job.roomType,
  job.styleId ?? "earthy-modern",
  500,
  log,
);
const blockedProductIds = new Set(
  resumeCorrectedPlan
    ? step3.terminalFailure?.initialConflicts?.flatMap((conflict) =>
        conflict.productId ? [conflict.productId] : []) ?? []
    : [],
);
const validationCandidates = resumeCorrectedPlan
  ? candidates.filter((candidate) =>
      !candidate.id || !blockedProductIds.has(candidate.id))
  : candidates;
const eligibleIds = validationCandidates.flatMap((candidate) =>
  candidate.id ? [candidate.id] : []);
const sourcePlan = resumeCorrectedPlan
  ? step3.terminalFailure?.correctedPlan
  : step3.designDirectorPlan;
if (!sourcePlan) {
  throw new Error(resumeCorrectedPlan
    ? "Validation report has no corrected plan to resume"
    : "Step 3 report has no DesignDirectorPlan");
}
const originalPlan = validateDesignDirectorPlan(sourcePlan, eligibleIds);
const roomAnalysis = job.roomAnalysis as RoomAnalysis;
const catalogRecords = await loadCurrentCatalogRecords(validationCandidates);
const dimensions = job.roomDimensions && typeof job.roomDimensions === "object"
  ? job.roomDimensions as {
      widthFt?: number;
      lengthFt?: number;
      ceilingHeightFt?: number;
    }
  : undefined;
const validationInput = {
  plan: originalPlan,
  roomAnalysis,
  eligibleCatalogCandidates: validationCandidates,
  catalogRecords,
  roomDimensions: dimensions,
  permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
};
const initial = evaluateV2DesignDirectorPlan(validationInput);
const providerInput: DesignDirectorV2Input = {
  sourceImageUrl,
  roomAnalysis,
  roomType: job.roomType,
  customerRequest: "Create the strongest finished North + Neighbor home office.",
  moodId: job.moodId,
  eligibleCatalogCandidates: candidates,
};

let outcome;
let terminalFailure: {
  code: string;
  initialConflicts: unknown[];
  correctedConflicts: unknown[];
  correctedPlan: unknown;
} | null = null;
try {
  outcome = resumeCorrectedPlan && initial.result.status === "valid"
    ? {
        finalPlan: originalPlan,
        correctedPlan: originalPlan,
        correctionUsed: true,
        diagnostics: initial.diagnostics,
      }
    : resumeCorrectedPlan
      ? null
      : await validateAndCorrectV2Plan(
          validationInput,
          providerInput,
          configuredDesignDirectorV2Corrector(),
          log,
        );
  if (resumeCorrectedPlan && initial.result.status === "objective_conflict") {
    terminalFailure = {
      code: "V2_CORRECTION_FAILED",
      initialConflicts: initial.result.conflicts,
      correctedConflicts: initial.result.conflicts,
      correctedPlan: originalPlan,
    };
  }
} catch (error) {
  if (!(error instanceof V2CorrectionFailedError)) throw error;
  terminalFailure = {
    code: error.code,
    initialConflicts: error.initialConflicts,
    correctedConflicts: error.correctedConflicts,
    correctedPlan: error.correctedPlan,
  };
}

const finalPlan = outcome?.finalPlan ?? null;
const selectedIds = finalPlan?.catalogSelections.map((item) => item.productId) ?? [];
const candidateNames = new Map(candidates.map((item) => [item.id, item.name]));
const report = {
  pipelineVersion: "v2",
  acceptanceStage: "deterministic_truth_validation",
  sourceJobId: jobId,
  sourcePlanReportPath: originalReportPath,
  resumedCorrectedPlanValidation: resumeCorrectedPlan,
  stoppedBeforeRendering: true,
  imageGenerationInvoked: false,
  originalDesignDirectorPlan: originalPlan,
  originalSelectedCatalogProducts: originalPlan.catalogSelections.map((selection) => ({
    productId: selection.productId,
    name: candidateNames.get(selection.productId) ?? null,
    placementIntent: selection.placementIntent,
  })),
  eligibleCatalogCandidateCount: candidates.length,
  eligibleCatalogCandidates: candidates.map(designDirectorCatalogFacts),
  catalogDecisionCompletenessResult:
    initial.diagnostics.catalogDecisionCompleteness,
  architectureValidation: initial.diagnostics.architectureValidation,
  finishEditingValidation: initial.diagnostics.finishEditingValidation,
  physicalFitValidation: initial.diagnostics.physicalFitValidation,
  circulationValidation: initial.diagnostics.circulationValidation,
  installationBuildabilityValidation: initial.diagnostics.installationValidation,
  selectedChandelierHasObservedSupportedInstallationPoint:
    initial.diagnostics.selectedCeilingFixtureHasObservedInstallationPoint,
  objectiveConflicts:
    initial.result.status === "objective_conflict" ? initial.result.conflicts : [],
  correctionUsed: outcome?.correctionUsed ?? true,
  correctedDesignDirectorPlan:
    outcome?.correctedPlan ?? terminalFailure?.correctedPlan ?? null,
  correctedObjectiveConflicts: terminalFailure?.correctedConflicts ?? [],
  terminalFailure,
  finalValidatedDesignDirectorPlan: finalPlan,
  finalSelectedCatalogProducts: selectedIds.map((productId) => ({
    productId,
    name: candidateNames.get(productId) ?? null,
  })),
  supportingDesign: finalPlan?.supportingDesign ?? null,
  wholeRoomCompositionAssessment:
    finalPlan?.wholeRoomAssessment.compositionAssessment ?? null,
  shopTheLookProvenance: {
    shoppableSource: "catalogSelections",
    supportingDesignExcluded: true,
  },
  finalValidation: outcome?.diagnostics ?? null,
  events,
};
const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${jobId.slice(0, 8)}`;
const reportPath = `reports/design-director-v2-validation-office-${runId}.json`;
const resolvedReportPath = path.resolve(workspaceRoot, reportPath);
await fs.mkdir(path.dirname(resolvedReportPath), { recursive: true });
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolvedReportPath, serialized);
const sha256 = createHash("sha256").update(serialized).digest("hex");
console.log(JSON.stringify({
  event: terminalFailure
    ? "design_director_v2_validation_failed"
    : "design_director_v2_validation_complete",
  reportPath,
  sha256,
  acceptance: {
    catalogDecisionCompleteness:
      initial.diagnostics.catalogDecisionCompleteness,
    architectureValidation: initial.diagnostics.architectureValidation,
    finishEditingValidation: initial.diagnostics.finishEditingValidation,
    physicalFitValidation: initial.diagnostics.physicalFitValidation,
    circulationValidation: initial.diagnostics.circulationValidation,
    installationBuildabilityValidation:
      initial.diagnostics.installationValidation,
    selectedChandelierHasObservedSupportedInstallationPoint:
      initial.diagnostics.selectedCeilingFixtureHasObservedInstallationPoint,
    objectiveConflictCount:
      initial.result.status === "objective_conflict"
        ? initial.result.conflicts.length
        : 0,
    correctionUsed: outcome?.correctionUsed ?? true,
    finalStatus: terminalFailure ? terminalFailure.code : "valid",
    finalSelectedCatalogProducts:
      report.finalSelectedCatalogProducts,
  },
}));
if (terminalFailure) process.exitCode = 1;