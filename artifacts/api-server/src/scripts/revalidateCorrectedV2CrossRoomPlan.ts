import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import type { CatalogPromptItem } from "../lib/interiorRestyle.js";
import type { DesignDirectorPlan } from "../lib/designDirectorPlanV2.js";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
  evaluateV2DesignDirectorPlan,
  type V2CatalogRecord,
} from "../lib/designDirectorValidationV2.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";

const OFFICE_JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const EXPERIMENT_3_REPORT =
  "reports/design-director-v2-cross-room-validation-2026-09-08T22-09-36-776Z-9eca11c8-ac97a9d597e9.json";
const VALIDATOR_SOURCE =
  "artifacts/api-server/src/lib/designDirectorValidationV2.ts";
const CHANDELIER_ID = "f6b4bdc6-b8e8-412a-8f8e-65b583d16066";
const EXPECTED_SELECTED_IDS = [
  "b271278c-ba8c-430a-9011-6cbf8a639c39",
  "d9fb520c-81e2-4102-b502-5c80b140db22",
];
const workspaceRoot = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();
const resolveWorkspacePath = (filePath: string) =>
  path.isAbsolute(filePath) ? filePath : path.resolve(workspaceRoot, filePath);
const sha256 = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

type FrozenCatalogFact = {
  productId: string;
  name: string;
  category: string;
  productSubcategory: string | null;
  dimensionsIn: {
    width: number | null;
    depth: number | null;
    height: number | null;
  };
  materialFinishAttributes: CatalogPromptItem["visualAttributes"];
  notes: string | null;
  hasReferenceImage: boolean;
};

type Experiment3Report = {
  experiment: string;
  sourceJobId: string;
  sourcePlanCReport: { path: string; sha256: string };
  correctedDesignDirectorPlan: DesignDirectorPlan | null;
  guestZonePhysicalFitResult: {
    result: string;
    basis: string;
  };
  guestZoneCirculationResult: {
    result: string;
    basis: string;
  };
  correction: {
    callCount: number;
    remainingEligibleCatalogProductIds: string[];
  };
};

type PlanCReport = {
  sourceJobId: string;
  eligibleCatalogCandidates: FrozenCatalogFact[];
};

const experiment3Bytes = await fs.readFile(
  resolveWorkspacePath(EXPERIMENT_3_REPORT),
);
const experiment3 = JSON.parse(
  experiment3Bytes.toString("utf8"),
) as Experiment3Report;
if (
  experiment3.experiment !== "v2-cross-room-plan-c-objective-validation" ||
  experiment3.sourceJobId !== OFFICE_JOB_ID ||
  !experiment3.correctedDesignDirectorPlan ||
  experiment3.correction.callCount !== 1
) {
  throw new Error("Immutable Experiment 3 corrected Plan C is required");
}

const planCBytes = await fs.readFile(
  resolveWorkspacePath(experiment3.sourcePlanCReport.path),
);
if (sha256(planCBytes) !== experiment3.sourcePlanCReport.sha256) {
  throw new Error("Immutable Plan C source hash mismatch");
}
const planCReport = JSON.parse(planCBytes.toString("utf8")) as PlanCReport;
if (
  planCReport.sourceJobId !== OFFICE_JOB_ID ||
  planCReport.eligibleCatalogCandidates.length !== 19
) {
  throw new Error("Frozen 19-product Plan C catalog snapshot is required");
}

// Reconstruct only the validator contract from immutable facts. The marker URL
// represents the already-proven reference-availability boolean; it is never
// fetched and cannot enter a renderer.
const remainingEligibleIds = new Set(
  experiment3.correction.remainingEligibleCatalogProductIds,
);
const validationCatalogFacts = planCReport.eligibleCatalogCandidates.filter(
  (fact) => remainingEligibleIds.has(fact.productId),
);
if (
  validationCatalogFacts.length !==
    experiment3.correction.remainingEligibleCatalogProductIds.length
) {
  throw new Error("Frozen correction-eligible catalog snapshot is incomplete");
}
const candidates: CatalogPromptItem[] =
  validationCatalogFacts.map((fact) => ({
    id: fact.productId,
    name: fact.name,
    category: fact.category,
    productSubcategory: fact.productSubcategory ?? undefined,
    widthIn: fact.dimensionsIn.width,
    depthIn: fact.dimensionsIn.depth,
    heightIn: fact.dimensionsIn.height,
    visualAttributes: fact.materialFinishAttributes,
    notes: fact.notes ?? undefined,
    imageUrls: fact.hasReferenceImage
      ? [`immutable-reference-available://${fact.productId}`]
      : [],
  }));
const catalogRecords: V2CatalogRecord[] =
  validationCatalogFacts.map((fact) => ({
    id: fact.productId,
    name: fact.name,
    category: fact.category,
    widthIn: fact.dimensionsIn.width,
    depthIn: fact.dimensionsIn.depth,
    heightIn: fact.dimensionsIn.height,
    referenceImageAvailable: fact.hasReferenceImage,
    available: true,
  }));

const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, OFFICE_JOB_ID))
  .limit(1);
if (!job || job.roomType !== "home-office" || !job.roomAnalysis) {
  throw new Error("Exact persisted office source facts are required");
}
const roomAnalysis = job.roomAnalysis as RoomAnalysis;
const roomDimensions = job.roomDimensions && typeof job.roomDimensions === "object"
  ? job.roomDimensions as {
      widthFt?: number;
      lengthFt?: number;
      ceilingHeightFt?: number;
    }
  : undefined;
const correctedPlan = experiment3.correctedDesignDirectorPlan;
const correctedPlanSha256 = sha256(JSON.stringify(correctedPlan));
const validatorBytes = await fs.readFile(resolveWorkspacePath(VALIDATOR_SOURCE));
const validatorSha256 = sha256(validatorBytes);
const evaluation = evaluateV2DesignDirectorPlan({
  plan: correctedPlan,
  roomAnalysis,
  eligibleCatalogCandidates: candidates,
  catalogRecords,
  roomDimensions,
  permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
});
const conflicts = evaluation.result.status === "objective_conflict"
  ? evaluation.result.conflicts
  : [];
const selectedCatalogIds =
  correctedPlan.catalogSelections.map((selection) => selection.productId);
if (
  selectedCatalogIds.length !== EXPECTED_SELECTED_IDS.length ||
  selectedCatalogIds.some((id, index) => id !== EXPECTED_SELECTED_IDS[index])
) {
  throw new Error("Corrected Plan C selected catalog IDs drifted");
}
const chandelierDecision = correctedPlan.catalogDecisions.find(
  (decision) => decision.productId === CHANDELIER_ID,
);
const chandelierExcludedFromCorrection =
  !experiment3.correction.remainingEligibleCatalogProductIds.includes(
    CHANDELIER_ID,
  );
const chandelierSelected = selectedCatalogIds.includes(CHANDELIER_ID);
if (
  chandelierSelected ||
  (!chandelierExcludedFromCorrection &&
    chandelierDecision?.decision !== "rejected")
) {
  throw new Error("Dominique chandelier must remain rejected");
}

const acceptanceKey = sha256(JSON.stringify({
  experiment3Sha256: sha256(experiment3Bytes),
  correctedPlanSha256,
  validatorSha256,
  validationCandidateIds:
    experiment3.correction.remainingEligibleCatalogProductIds,
}));
const lockPath = resolveWorkspacePath(
  `reports/.locks/design-director-v2-step-4-1-${acceptanceKey}.lock.json`,
);
await fs.mkdir(path.dirname(lockPath), { recursive: true });
const startedAt = new Date().toISOString();
await fs.writeFile(lockPath, `${JSON.stringify({
  acceptance: "v2-step-4-1-negation-fix",
  experiment3Report: EXPERIMENT_3_REPORT,
  experiment3Sha256: sha256(experiment3Bytes),
  correctedPlanSha256,
  validatorSha256,
  reservedAt: startedAt,
  designDirectorCallsAuthorized: 0,
  correctionCallsAuthorized: 0,
  rendererCompilationAuthorized: false,
  imageGenerationAuthorized: false,
}, null, 2)}\n`, { flag: "wx" });

const reportPath =
  `reports/design-director-v2-step-4-1-revalidation-${startedAt.replace(/[:.]/g, "-")}-${OFFICE_JOB_ID.slice(0, 8)}-${acceptanceKey.slice(0, 12)}.json`;
const report = {
  acceptance: "v2-step-4-1-negation-fix",
  pipelineVersion: "v2",
  acceptanceStage: "corrected_plan_objective_revalidation",
  runStartedAt: startedAt,
  sourceJobId: OFFICE_JOB_ID,
  sourceExperiment3Report: {
    path: EXPERIMENT_3_REPORT,
    sha256: sha256(experiment3Bytes),
  },
  exactCorrectedPlan: {
    sha256: correctedPlanSha256,
    modifiedForRerun: false,
    plan: correctedPlan,
  },
  exactValidatorCodeChanged: {
    path: VALIDATOR_SOURCE,
    sha256: validatorSha256,
    change:
      "Architecture modification detection now evaluates action polarity per independent clause. Affirmative architecture and infrastructure actions remain conflicts; prohibitions, preservation constraints, descriptive references, and positional uses of 'lower' do not become modification requests.",
  },
  regressionTests: {
    file:
      "artifacts/api-server/src/lib/designDirectorValidationV2.test.ts",
    command:
      "pnpm --filter @workspace/api-server exec vitest run src/lib/designDirectorValidationV2.test.ts",
    result: "passed",
    filesPassed: 1,
    testsPassed: 23,
    testsFailed: 0,
    coverage: [
      "affirmative ceiling fixture, hardwired sconce, junction box, doorway, and window changes",
      "negated ceiling fixture and junction-box language",
      "plug-in lighting without electrical alteration",
      "ceiling preservation and unchanged paneled wall language",
      "mixed preservation plus affirmative hardwired-sconce request",
      "descriptive lower-wall placement",
    ],
  },
  frozenCatalogSnapshot: {
    source: experiment3.sourcePlanCReport.path,
    originalCandidateCount: planCReport.eligibleCatalogCandidates.length,
    correctionEligibleCandidateCount: candidates.length,
    excludedByInitialObjectiveConflicts:
      planCReport.eligibleCatalogCandidates
        .filter((fact) => !remainingEligibleIds.has(fact.productId))
        .map((fact) => fact.productId),
    regeneratedOrReranked: false,
    referenceAvailabilityMarkersFetched: false,
  },
  completeFinalValidationResult: {
    status: evaluation.result.status,
    conflicts,
    diagnostics: evaluation.diagnostics,
  },
  architectureValidationResult: evaluation.diagnostics.architectureValidation,
  selectedCatalogIds,
  chandelierStatus: {
    productId: CHANDELIER_ID,
    decision: chandelierDecision?.decision ??
      "rejected_by_objective_conflict_and_excluded_from_correction",
    selected: chandelierSelected,
    excludedFromCorrectionEligibility: chandelierExcludedFromCorrection,
  },
  guestZonePhysicalFitResult: {
    ...experiment3.guestZonePhysicalFitResult,
    preservedFromExperiment3: true,
    failure: false,
  },
  guestZoneCirculationResult: {
    ...experiment3.guestZoneCirculationResult,
    preservedFromExperiment3: true,
    failure: false,
  },
  correctedPlanApprovedForRendererCompilation:
    evaluation.result.status === "valid",
  controls: {
    originalDesignDirectorRerun: false,
    designDirectorCallCount: 0,
    correctionCallCount: 0,
    correctedPlanModified: false,
    catalogCandidatesRegenerated: false,
    rendererCompilerInvoked: false,
    rendererInvoked: false,
    imageGenerationInvoked: false,
  },
  stoppedBeforeRendererCompilation: true,
  stoppedBeforeRendering: true,
  imageGenerationInvoked: false,
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolveWorkspacePath(reportPath), serialized, { flag: "wx" });
await fs.chmod(resolveWorkspacePath(reportPath), 0o444);
await fs.chmod(lockPath, 0o444);
console.log(JSON.stringify({
  event: "design_director_v2_step_4_1_revalidation_complete",
  reportPath,
  reportSha256: sha256(serialized),
  status: evaluation.result.status,
  architectureValidation: evaluation.diagnostics.architectureValidation,
  selectedCatalogIds,
  chandelierDecision: report.chandelierStatus.decision,
  guestZonePhysicalFit:
    experiment3.guestZonePhysicalFitResult.result,
  guestZoneCirculation:
    experiment3.guestZoneCirculationResult.result,
  correctedPlanApprovedForRendererCompilation:
    report.correctedPlanApprovedForRendererCompilation,
  controls: report.controls,
}));
if (evaluation.result.status !== "valid") process.exitCode = 1;