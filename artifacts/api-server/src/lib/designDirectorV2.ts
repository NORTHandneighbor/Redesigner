import { and, eq, inArray } from "drizzle-orm";
import {
  catalogItems,
  db,
  restyleJobsTable,
  type RestyleJob,
} from "@workspace/db";
import type { PipelineLogger } from "./interiorRestyle.js";
import type { CatalogPromptItem } from "./interiorRestyle.js";
import { ObjectStorageService } from "./objectStorage.js";
import { analyzeSourceRoom, type RoomAnalysis } from "./roomAnalysis.js";
import { configuredDesignDirectorV2Provider } from "./designDirectorProviderV2.js";
import { configuredDesignDirectorV2Corrector } from "./designDirectorCorrectionV2.js";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
  type V2CatalogRecord,
} from "./designDirectorValidationV2.js";
import {
  V2CorrectionFailedError,
  validateAndCorrectV2Plan,
} from "./designDirectorGuardrailV2.js";

const activeV2JobIds = new Set<string>();
const objectStorageService = new ObjectStorageService();

function hasCatalogReference(row: typeof catalogItems.$inferSelect): boolean {
  if (row.imageStorageKey || row.externalImageUrl) return true;
  try {
    if ((JSON.parse(row.extraImageKeys) as unknown[]).length > 0) return true;
  } catch {
    // Malformed optional metadata does not create a usable reference.
  }
  try {
    return (JSON.parse(row.externalImageUrls) as unknown[]).length > 0;
  } catch {
    return false;
  }
}

export async function loadCurrentCatalogRecords(
  candidates: CatalogPromptItem[],
): Promise<V2CatalogRecord[]> {
  const ids = candidates.flatMap((candidate) => candidate.id ? [candidate.id] : []);
  if (ids.length === 0) return [];
  const rows = await db.select().from(catalogItems)
    .where(inArray(catalogItems.id, ids));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    category: row.category,
    widthIn: row.widthIn,
    depthIn: row.depthIn,
    heightIn: row.heightIn,
    referenceImageAvailable: hasCatalogReference(row),
    available: true,
  }));
}

async function claimQueuedV2Job(jobId: string): Promise<RestyleJob | undefined> {
  const [job] = await db
    .update(restyleJobsTable)
    .set({
      status: "running",
      progress: "Starting Design Director V2",
      updatedAt: new Date(),
    })
    .where(and(
      eq(restyleJobsTable.id, jobId),
      eq(restyleJobsTable.status, "queued"),
      eq(restyleJobsTable.pipelineVersion, "v2"),
    ))
    .returning();
  return job;
}

async function runDesignDirectorV2Job(
  jobId: string,
  log: PipelineLogger,
): Promise<void> {
  const job = await claimQueuedV2Job(jobId);
  if (!job) {
    log.info({ pipelineVersion: "v2", jobId }, "V2 durable job was not claimable");
    return;
  }
  log.info({ pipelineVersion: "v2", jobId }, "Started durable Design Director V2 job");
  const sourceImageUrl = await objectStorageService.getSignedDownloadUrl(
    job.sourceStorageKey,
    3600,
  );
  const roomAnalysis = job.roomAnalysis && typeof job.roomAnalysis === "object"
    ? job.roomAnalysis as RoomAnalysis
    : await analyzeSourceRoom(
        sourceImageUrl,
        job.sourceStorageKey,
        job.roomType,
        log,
      );
  if (!roomAnalysis) throw new Error("Design Director V2 requires structured room analysis");
  if (!job.roomAnalysis) {
    await db.update(restyleJobsTable)
      .set({ roomAnalysis, updatedAt: new Date() })
      .where(and(
        eq(restyleJobsTable.id, jobId),
        eq(restyleJobsTable.pipelineVersion, "v2"),
      ));
  }
  const candidates = Array.isArray(job.products)
    ? job.products.filter((item): item is CatalogPromptItem =>
        Boolean(item) && typeof item === "object" &&
        typeof (item as CatalogPromptItem).id === "string" &&
        typeof (item as CatalogPromptItem).name === "string")
    : [];
  const providerInput = {
    sourceImageUrl,
    roomAnalysis,
    roomType: job.roomType,
    moodId: job.moodId,
    eligibleCatalogCandidates: candidates,
  };
  const result = await configuredDesignDirectorV2Provider().createPlan(
    providerInput,
    log,
  );
  const catalogRecords = await loadCurrentCatalogRecords(candidates);
  let guardrail;
  try {
    guardrail = await validateAndCorrectV2Plan({
      plan: result.plan,
      roomAnalysis,
      eligibleCatalogCandidates: candidates,
      catalogRecords,
      roomDimensions: job.roomDimensions && typeof job.roomDimensions === "object"
        ? job.roomDimensions as {
            widthFt?: number;
            lengthFt?: number;
            ceilingHeightFt?: number;
          }
        : undefined,
      permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
    }, providerInput, configuredDesignDirectorV2Corrector(), log);
  } catch (error) {
    if (error instanceof V2CorrectionFailedError) {
      await db.update(restyleJobsTable)
        .set({
          status: "failed",
          progress: "Design Director V2 objective validation failed",
          designDirectorOriginalPlan: result.plan,
          designDirectorPlan: error.correctedPlan ?? result.plan,
          designDirectorConflicts: [
            ...error.initialConflicts,
            ...error.correctedConflicts,
          ],
          designDirectorCorrectionUsed: true,
          designDirectorValidation: {
            status: "objective_conflict",
            code: error.code,
            initialConflicts: error.initialConflicts,
            correctedConflicts: error.correctedConflicts,
          },
          errorMessage: error.code,
          updatedAt: new Date(),
        })
        .where(and(
          eq(restyleJobsTable.id, jobId),
          eq(restyleJobsTable.pipelineVersion, "v2"),
        ));
      return;
    }
    throw error;
  }
  await db
    .update(restyleJobsTable)
    .set({
      status: "completed",
      progress: "Design Director V2 objective validation complete",
      designDirectorOriginalPlan: guardrail.originalPlan,
      designDirectorPlan: guardrail.finalPlan,
      designDirectorConflicts: guardrail.initialConflicts,
      designDirectorCorrectionUsed: guardrail.correctionUsed,
      designDirectorValidation: {
        status: "valid",
        diagnostics: guardrail.diagnostics,
        correctedPlan: guardrail.correctedPlan,
        selectedCatalogProductIds:
          guardrail.finalPlan.catalogSelections.map((selection) => selection.productId),
        rejectedCatalogProductIds:
          guardrail.finalPlan.catalogDecisions
            .filter((decision) => decision.decision === "rejected")
            .map((decision) => decision.productId),
        finalEligibleCatalogProductIds: guardrail.finalEligibleCatalogProductIds,
      },
      designDirectorProvider: result.provider,
      designDirectorLatencyMs: result.latencyMs,
      errorMessage: null,
      updatedAt: new Date(),
    })
    .where(and(
      eq(restyleJobsTable.id, jobId),
      eq(restyleJobsTable.pipelineVersion, "v2"),
    ));
  log.info({
    pipelineVersion: "v2",
    jobId,
    provider: result.provider,
    selectedCatalogIds:
      guardrail.finalPlan.catalogSelections.map((selection) => selection.productId),
    correctionUsed: guardrail.correctionUsed,
    objectiveConflictCount: guardrail.initialConflicts.length,
    validationDiagnostics: guardrail.diagnostics,
  }, "Completed Design Director V2 job at the deterministic validation boundary");
}

/** Starts only the isolated V2 orchestration path; it never imports or calls V1. */
export function startDesignDirectorV2Job(
  jobId: string,
  log: PipelineLogger,
): void {
  if (activeV2JobIds.has(jobId)) return;
  activeV2JobIds.add(jobId);
  log.info({ pipelineVersion: "v2", jobId }, "Queued Design Director V2 orchestration");
  void runDesignDirectorV2Job(jobId, log)
    .catch(async (err) => {
      log.info({ pipelineVersion: "v2", jobId, err }, "Design Director V2 scaffold failed");
      await db
        .update(restyleJobsTable)
        .set({
          status: "failed",
          progress: "Couldn’t start Design Director V2",
          errorMessage: "Design Director V2 scaffold failed.",
          updatedAt: new Date(),
        })
        .where(and(
          eq(restyleJobsTable.id, jobId),
          eq(restyleJobsTable.pipelineVersion, "v2"),
        ));
    })
    .finally(() => activeV2JobIds.delete(jobId));
}

/** Resume only V2 scaffold rows; V1 recovery has a separate version filter. */
export async function resumeDesignDirectorV2Jobs(log: PipelineLogger): Promise<void> {
  try {
    await db
      .update(restyleJobsTable)
      .set({
        status: "queued",
        progress: "Resuming Design Director V2",
        updatedAt: new Date(),
      })
      .where(and(
        eq(restyleJobsTable.status, "running"),
        eq(restyleJobsTable.pipelineVersion, "v2"),
      ));
    const queuedJobs = await db
      .select({ id: restyleJobsTable.id })
      .from(restyleJobsTable)
      .where(and(
        eq(restyleJobsTable.status, "queued"),
        eq(restyleJobsTable.pipelineVersion, "v2"),
      ));
    log.info({
      pipelineVersion: "v2",
      resumableJobCount: queuedJobs.length,
    }, "Recovered durable Design Director V2 jobs");
    for (const job of queuedJobs) startDesignDirectorV2Job(job.id, log);
  } catch (err) {
    log.info({ pipelineVersion: "v2", err }, "Could not resume Design Director V2 jobs");
  }
}