import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import type { PipelineLogger } from "../lib/interiorRestyle.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";
import { designDirectorCatalogFacts } from "../lib/designDirectorProviderV2.js";
import {
  DESIGN_QUALITY_EXEMPLARS,
  loadDesignQualityExemplars,
  OpenAiDesignDirectorV2ExemplarExperimentProvider,
} from "../lib/designDirectorV2CrossRoomExperiment.js";

const OFFICE_JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const BASELINE_REPORT =
  "reports/design-director-v2-office-2026-09-08T03-14-17-050Z-9eca11c8.json";
const workspaceRoot = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();
const baselinePath = path.resolve(workspaceRoot, BASELINE_REPORT);
const baselineText = await fs.readFile(baselinePath, "utf8");
const baseline = JSON.parse(baselineText) as {
  sourceJobId: string;
  eligibleCatalogCandidates: unknown[];
};
if (baseline.sourceJobId !== OFFICE_JOB_ID) {
  throw new Error("Baseline report source job drift");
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
try {
  assert.deepStrictEqual(
    currentCatalogFacts,
    baseline.eligibleCatalogCandidates,
    "eligible catalog candidate facts and order must exactly match the baseline",
  );
} catch (error) {
  throw new Error(
    "Controlled experiment aborted before the planning call: eligible catalog candidate facts or order drifted from baseline",
    { cause: error },
  );
}

const exemplars = await loadDesignQualityExemplars(workspaceRoot);
const baselineSha256 = createHash("sha256").update(baselineText).digest("hex");
const lockBasis = JSON.stringify({
  baselineSha256,
  exemplarSha256: DESIGN_QUALITY_EXEMPLARS.map((item) => item.sha256),
});
const experimentKey = createHash("sha256").update(lockBasis).digest("hex");
const lockPath = path.resolve(
  workspaceRoot,
  `reports/.locks/design-director-v2-cross-room-office-${experimentKey}.lock.json`,
);
await fs.mkdir(path.dirname(lockPath), { recursive: true });
const startedAt = new Date().toISOString();
await fs.writeFile(lockPath, `${JSON.stringify({
  experiment: "v2-cross-room-visual-exemplars",
  sourceJobId: OFFICE_JOB_ID,
  baselineReport: BASELINE_REPORT,
  baselineSha256,
  exemplarSha256: DESIGN_QUALITY_EXEMPLARS.map((item) => item.sha256),
  planningCallReservedAt: startedAt,
  maximumPlanningCalls: 1,
}, null, 2)}\n`, { flag: "wx" });

const storage = new ObjectStorageService();
const sourceImageUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);
const result = await new OpenAiDesignDirectorV2ExemplarExperimentProvider(exemplars)
  .createPlan({
    sourceImageUrl,
    sourceImagePath: job.sourceStorageKey,
    roomAnalysis: job.roomAnalysis as RoomAnalysis,
    roomType: job.roomType,
    customerRequest: "Create the strongest finished North + Neighbor home office.",
    moodId: job.moodId,
    eligibleCatalogCandidates: candidates,
  }, log);

const runId = `${startedAt.replace(/[:.]/g, "-")}-${job.id.slice(0, 8)}-${experimentKey.slice(0, 12)}`;
const reportPath =
  `reports/design-director-v2-cross-room-office-${runId}.raw.json`;
const resolvedReportPath = path.resolve(workspaceRoot, reportPath);
const report = {
  experiment: "v2-cross-room-visual-exemplars",
  pipelineVersion: "v2",
  sourceJobId: OFFICE_JOB_ID,
  baselineReport: BASELINE_REPORT,
  baselineSha256,
  experimentKey,
  provider: result.provider,
  modelSettings: {
    maxCompletionTokens: 8_000,
    timeoutMs: 180_000,
  },
  designDirectorCallCount: result.callCount,
  designDirectorLatencyMs: result.latencyMs,
  imageReferenceManifest: result.referenceManifest,
  eligibleCatalogCandidateCount: currentCatalogFacts.length,
  eligibleCatalogCandidates: currentCatalogFacts,
  designDirectorPlan: result.plan,
  catalogSelections: result.plan.catalogSelections,
  supportingDesign: result.plan.supportingDesign,
  wholeRoomAssessment: result.plan.wholeRoomAssessment,
  planComparison: {
    planA: "approved non-exemplar plan that produced the credenza render",
    planB: "four-exemplar experiment including similar office Reference 01",
    planC: "three-exemplar cross-room experiment excluding Reference 01",
    dimensions: [
      "whole-room transformation", "spatial layering", "foreground interest",
      "middle-ground interest", "background treatment", "softness",
      "scale variation", "substantial vs delicate forms", "material layering",
      "organic form", "lighting layers", "styling richness", "residential character",
      "intentional negative space", "functional/circulation realism", "originality",
    ],
  },
  exemplarOverCopyingAssessment:
    "Assess whether Plan C learned transferable principles, produced an original solution, improved Plan A, avoided Plan B's sparse/workstation-centric regression, and copied any single exemplar.",
  qualitativeConclusion:
    "Cross-room exemplars are intended to improve design judgment through transferable principles rather than arrangement copying; the conclusion is reported from Plan C.",
  objectiveStages: {
    deterministicValidationInvoked: false,
    rendererCompilerInvoked: false,
    rendererInvoked: false,
    imageGenerationInvoked: false,
    correctionInvoked: false,
    correctionCallCount: 0,
  },
  stoppedBeforeDeterministicValidation: true,
  stoppedBeforeRendererCompilation: true,
  stoppedBeforeRendering: true,
  imageGenerationInvoked: false,
  events,
};
await fs.mkdir(path.dirname(resolvedReportPath), { recursive: true });
await fs.writeFile(
  resolvedReportPath,
  `${JSON.stringify(report, null, 2)}\n`,
  { flag: "wx" },
);
console.log(JSON.stringify({
  event: "design_director_v2_cross_room_experiment_complete",
  reportPath,
  callCount: result.callCount,
  latencyMs: result.latencyMs,
}));