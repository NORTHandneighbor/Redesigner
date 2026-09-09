import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import type { CatalogPromptItem, PipelineLogger } from "../lib/interiorRestyle.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";
import type { DesignDirectorPlan } from "../lib/designDirectorPlanV2.js";
import { designDirectorCatalogFacts } from "../lib/designDirectorProviderV2.js";
import { DESIGN_QUALITY_EXEMPLARS } from "../lib/designDirectorV2CrossRoomExperiment.js";
import {
  loadPrincipleExtractionExemplars,
} from "../lib/designDirectorV2PrincipleExtractionExperiment.js";
import {
  OpenAiDesignDirectorV2RecalibrationExperimentProvider,
} from "../lib/designDirectorV2RecalibrationExperiment.js";

const OFFICE_JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const BASELINE_REPORT =
  "reports/design-director-v2-office-2026-09-08T03-14-17-050Z-9eca11c8.json";
const PLAN_C_REPORT =
  "reports/design-director-v2-cross-room-office-2026-09-08T21-54-50-809Z-9eca11c8-032448eb5d87.raw.json";
const PLAN_C_CORRECTED_REPORT =
  "reports/design-director-v2-step-4-1-revalidation-2026-09-08T22-27-28-091Z-9eca11c8-1de65c58050e.json";
const PLAN_D_REPORT =
  "reports/design-director-v2-experiment-4-principle-extraction-2026-09-09T00-18-22-747Z-9eca11c8-4cb11f33ca06.json";

const workspaceRoot = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();
const resolveWorkspacePath = (filePath: string) =>
  path.isAbsolute(filePath) ? filePath : path.resolve(workspaceRoot, filePath);
const sha256 = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const planHash = (plan: DesignDirectorPlan) => sha256(JSON.stringify(plan));

const baselineBytes = await fs.readFile(resolveWorkspacePath(BASELINE_REPORT));
const baseline = JSON.parse(baselineBytes.toString("utf8")) as {
  sourceJobId: string;
  eligibleCatalogCandidates: unknown[];
};
if (baseline.sourceJobId !== OFFICE_JOB_ID) {
  throw new Error("Baseline report source job drift");
}

const planCBytes = await fs.readFile(resolveWorkspacePath(PLAN_C_REPORT));
const planCReport = JSON.parse(planCBytes.toString("utf8")) as {
  sourceJobId: string;
  eligibleCatalogCandidates: unknown[];
};
if (
  planCReport.sourceJobId !== OFFICE_JOB_ID ||
  planCReport.eligibleCatalogCandidates.length !== 19
) {
  throw new Error("Immutable Plan C catalog snapshot is required");
}

const correctedBytes = await fs.readFile(resolveWorkspacePath(PLAN_C_CORRECTED_REPORT));
const correctedReport = JSON.parse(correctedBytes.toString("utf8")) as {
  sourceJobId: string;
  exactCorrectedPlan?: { plan?: DesignDirectorPlan };
  completeFinalValidationResult?: { status?: string };
};
const planC = correctedReport.exactCorrectedPlan?.plan;
if (
  correctedReport.sourceJobId !== OFFICE_JOB_ID ||
  !planC ||
  correctedReport.completeFinalValidationResult?.status !== "valid"
) {
  throw new Error("Immutable valid corrected Plan C is required");
}

const planDBytes = await fs.readFile(resolveWorkspacePath(PLAN_D_REPORT));
const planDReport = JSON.parse(planDBytes.toString("utf8")) as {
  sourceJobId: string;
  planD?: DesignDirectorPlan;
};
const planD = planDReport.planD;
if (planDReport.sourceJobId !== OFFICE_JOB_ID || !planD) {
  throw new Error("Immutable Experiment 4 Plan D is required");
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
  "current eligible catalog facts and order must exactly match the baseline",
);
assert.deepStrictEqual(
  currentCatalogFacts,
  planCReport.eligibleCatalogCandidates,
  "current eligible catalog facts and order must exactly match Plan C",
);

const exemplars = await loadPrincipleExtractionExemplars(workspaceRoot);
const lockBasis = JSON.stringify({
  experiment: "v2-principle-first-recalibration-before-deletion",
  sourceJobId: OFFICE_JOB_ID,
  baselineSha256: sha256(baselineBytes),
  planCSha256: sha256(planCBytes),
  correctedPlanSha256: planHash(planC),
  planDSha256: planHash(planD),
  planDReportSha256: sha256(planDBytes),
  exemplarSha256: DESIGN_QUALITY_EXEMPLARS.map((item) => item.sha256),
});
const experimentKey = sha256(lockBasis);
const lockPath = resolveWorkspacePath(
  `reports/.locks/design-director-v2-experiment-5-${experimentKey}.lock.json`,
);
await fs.mkdir(path.dirname(lockPath), { recursive: true });
const startedAt = new Date().toISOString();
await fs.writeFile(lockPath, `${JSON.stringify({
  experiment: "v2-principle-first-recalibration-before-deletion",
  sourceJobId: OFFICE_JOB_ID,
  baselineReport: BASELINE_REPORT,
  planCReport: PLAN_C_REPORT,
  correctedPlanReport: PLAN_C_CORRECTED_REPORT,
  planDReport: PLAN_D_REPORT,
  baselineSha256: sha256(baselineBytes),
  planCSha256: sha256(planCBytes),
  correctedPlanSha256: planHash(planC),
  planDSha256: planHash(planD),
  planDReportSha256: sha256(planDBytes),
  exemplarSha256: DESIGN_QUALITY_EXEMPLARS.map((item) => item.sha256),
  planningCallReservedAt: startedAt,
  maximumPlanningCalls: 1,
  deterministicValidationAuthorized: false,
  rendererCompilationAuthorized: false,
  imageGenerationAuthorized: false,
}, null, 2)}\n`, { flag: "wx" });

const storage = new (await import("../lib/objectStorage.js")).ObjectStorageService();
const sourceImageUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);
const result = await new OpenAiDesignDirectorV2RecalibrationExperimentProvider(exemplars)
  .createPlan({
    sourceImageUrl,
    sourceImagePath: job.sourceStorageKey,
    roomAnalysis: job.roomAnalysis as RoomAnalysis,
    roomType: job.roomType,
    customerRequest: "Create the strongest finished North + Neighbor home office.",
    moodId: job.moodId,
    eligibleCatalogCandidates: candidates as CatalogPromptItem[],
    planCBaseline: planC,
    planDBaseline: planD,
  }, log);

const runId = `${startedAt.replace(/[:.]/g, "-")}-${OFFICE_JOB_ID.slice(0, 8)}-${experimentKey.slice(0, 12)}`;
const reportPath =
  `reports/design-director-v2-experiment-5-recalibration-${runId}.json`;
const report = {
  experiment: "v2-principle-first-recalibration-before-deletion",
  pipelineVersion: "v2",
  sourceJobId: OFFICE_JOB_ID,
  sourceInputs: {
    baselineReport: BASELINE_REPORT,
    baselineSha256: sha256(baselineBytes),
    planCReport: PLAN_C_REPORT,
    planCSha256: sha256(planCBytes),
    correctedPlanReport: PLAN_C_CORRECTED_REPORT,
    correctedPlanSha256: planHash(planC),
    planDReport: PLAN_D_REPORT,
    planDSha256: planHash(planD),
    planDReportSha256: sha256(planDBytes),
    catalogCandidateCount: currentCatalogFacts.length,
    catalogSnapshotRegenerated: false,
    roomAnalysisReloadedFromExactJob: true,
  },
  provider: result.provider,
  modelSettings: { maxCompletionTokens: 8_000, timeoutMs: 180_000 },
  designDirectorCallCount: result.callCount,
  designDirectorLatencyMs: result.latencyMs,
  exactMultimodalReferenceManifest: result.referenceManifest,
  extractedTransferablePrinciples: result.extractedPrinciples,
  planE: result.plan,
  catalogDecisions: result.plan.catalogDecisions,
  catalogSelections: result.plan.catalogSelections,
  supportingDesign: result.plan.supportingDesign,
  wholeRoomAssessment: result.plan.wholeRoomAssessment,
  majorMoveDesignFunctionAnalysis: result.majorMoveAnalysis,
  planCdeComparison: result.comparison,
  explicitAnswers: result.explicitAnswers,
  controls: {
    designDirectorCallCount: 1,
    correctionCallCount: 0,
    deterministicValidationCallCount: 0,
    rendererCompilerCallCount: 0,
    rendererCallCount: 0,
    imageCallCount: 0,
    stoppedBeforeDeterministicValidation: true,
    stoppedBeforeRendererCompilation: true,
    stoppedBeforeRendering: true,
  },
  events,
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolveWorkspacePath(reportPath), serialized, { flag: "wx" });
await fs.chmod(resolveWorkspacePath(reportPath), 0o444);
await fs.chmod(lockPath, 0o444);
console.log(JSON.stringify({
  event: "design_director_v2_experiment_5_complete",
  reportPath,
  reportSha256: sha256(serialized),
  callCount: result.callCount,
  latencyMs: result.latencyMs,
  validationInvoked: false,
  rendererInvoked: false,
  imageGenerationInvoked: false,
}));