import { and, eq } from "drizzle-orm";
import { db, restyleJobsTable, type RestyleJob } from "@workspace/db";
import type { PipelineLogger } from "./interiorRestyle.js";
import type { CatalogPromptItem } from "./interiorRestyle.js";
import { ObjectStorageService } from "./objectStorage.js";
import { analyzeSourceRoom, type RoomAnalysis } from "./roomAnalysis.js";
import { configuredDesignDirectorV2Provider } from "./designDirectorProviderV2.js";

const activeV2JobIds = new Set<string>();
const objectStorageService = new ObjectStorageService();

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
  const result = await configuredDesignDirectorV2Provider().createPlan({
    sourceImageUrl,
    roomAnalysis,
    roomType: job.roomType,
    moodId: job.moodId,
    eligibleCatalogCandidates: candidates,
  }, log);
  await db
    .update(restyleJobsTable)
    .set({
      status: "completed",
      progress: "Design Director V2 plan complete",
      designDirectorPlan: result.plan,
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
    selectedCatalogIds: result.plan.catalogSelections.map((selection) => selection.productId),
  }, "Completed Design Director V2 job at the plan boundary");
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