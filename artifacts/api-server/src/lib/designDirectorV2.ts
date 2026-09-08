import { and, eq } from "drizzle-orm";
import { db, restyleJobsTable, type RestyleJob } from "@workspace/db";
import type { PipelineLogger } from "./interiorRestyle.js";

export const DESIGN_DIRECTOR_V2_NOT_IMPLEMENTED =
  "Design Director V2 is not implemented yet.";

const activeV2JobIds = new Set<string>();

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
  await db
    .update(restyleJobsTable)
    .set({
      status: "failed",
      progress: "Design Director V2 scaffold ready",
      errorMessage: DESIGN_DIRECTOR_V2_NOT_IMPLEMENTED,
      updatedAt: new Date(),
    })
    .where(and(
      eq(restyleJobsTable.id, jobId),
      eq(restyleJobsTable.pipelineVersion, "v2"),
    ));
  log.info({
    pipelineVersion: "v2",
    jobId,
    reason: "design_director_not_implemented",
  }, "Stopped Design Director V2 job at the Step 1 boundary");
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