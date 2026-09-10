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
import {
  analyzeSourceRoom,
  getRoomAnalysisFailure,
  RoomAnalysisUnavailableError,
  type RoomAnalysis,
} from "./roomAnalysis.js";
import { generateRoomProgram, type RoomProgram } from "./roomProgram.js";
import { enrichCatalogCandidatesForProgram } from "./catalogCasting.js";
import { buildFurnishingCandidateSnapshot } from "./interiorRestyle.js";
import { matchCatalogItems } from "./catalogMatch.js";
import { configuredDesignDirectorV2Provider } from "./designDirectorProviderV2.js";
import { configuredDesignDirectorV2Corrector } from "./designDirectorCorrectionV2.js";
import {
  compileV2RendererInput,
  V2RendererPromptBudgetError,
} from "./designDirectorRendererV2.js";
import {
  buildImageRoleManifest,
  callInteriorDesign,
  gradePostRenderQuality,
  selectShoppableCatalogItems,
} from "./interiorRestyle.js";
import { recordGeneratedImageProducts } from "./generatedImageProducts.js";
import { validateGeneratedImage } from "./technicalImageQuality.js";
import sharp from "sharp";
import { ensureReviewRecord } from "./restyleJobs.js";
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

async function finalizeStoredV2Output(
  job: RestyleJob,
  outputKey: string,
  buffer: Buffer,
  log: PipelineLogger,
): Promise<void> {
  const plan = job.designDirectorPlan as import("./designDirectorPlanV2.js").DesignDirectorPlan;
  const products = Array.isArray(job.products) ? job.products as CatalogPromptItem[] : [];
  const selectedIds = new Set(plan.catalogSelections.map((selection) => selection.productId));
  const selectedProducts = products.filter((product) => product.id && selectedIds.has(product.id));
  const manifest = buildImageRoleManifest(selectedProducts, selectedProducts.length);
  const sourceUrl = await objectStorageService.getSignedDownloadUrl(job.sourceStorageKey, 3600);
  const report = await gradePostRenderQuality(
    sourceUrl,
    `data:image/png;base64,${buffer.toString("base64")}`,
    job.styleId ?? "earthy-modern",
    plan.designMoves.map((move) => ({ expectedDescription: move.instruction })),
    log,
    manifest.map((entry) => ({
      productId: entry.productId, productName: entry.productName,
      requiredRole: entry.requiredRole, url: entry.referenceUrl, prominent: true,
    })),
  );
  await recordGeneratedImageProducts(
    outputKey,
    selectShoppableCatalogItems(selectedProducts),
    selectedProducts,
    Object.fromEntries((report?.catalogFidelity ?? []).map((finding) => [finding.product_id, finding])),
    manifest,
  );
  await ensureReviewRecord(outputKey, job.gradingStatus ?? "ungraded");
  await db.update(restyleJobsTable).set({
    outputStorageKey: outputKey,
    outputThumbnailStorageKey: job.outputThumbnailStorageKey ??
      `/objects/uploads/v2-${job.id}-thumbnail`,
    status: "completed",
    progress: "Redesign complete",
    designDirectorValidation: {
      ...(job.designDirectorValidation && typeof job.designDirectorValidation === "object"
        ? job.designDirectorValidation : {}),
      qc: { report },
    },
    updatedAt: new Date(),
  }).where(and(eq(restyleJobsTable.id, job.id), eq(restyleJobsTable.pipelineVersion, "v2")));
}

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
  if (!roomAnalysis) {
    throw new RoomAnalysisUnavailableError(
      getRoomAnalysisFailure(job.sourceStorageKey) ?? {
        stage: "room_analysis",
        provider: "unknown",
        httpStatus: null,
        providerErrorCode: null,
        providerErrorType: "analysis_unavailable",
        providerMessage: "Structured room analysis was unavailable.",
      },
    );
  }
  if (!job.roomAnalysis) {
    await db.update(restyleJobsTable)
      .set({ roomAnalysis, updatedAt: new Date() })
      .where(and(
        eq(restyleJobsTable.id, jobId),
        eq(restyleJobsTable.pipelineVersion, "v2"),
      ));
  }
  let candidates = Array.isArray(job.products)
    ? job.products.filter((item): item is CatalogPromptItem =>
        Boolean(item) && typeof item === "object" &&
        typeof (item as CatalogPromptItem).id === "string" &&
        typeof (item as CatalogPromptItem).name === "string")
    : [];
  // Public V2 jobs intentionally enqueue before paid planning. Perform the
  // same durable preparation stages as V1 at the worker boundary.
  let roomProgram = job.roomProgram && typeof job.roomProgram === "object"
    ? job.roomProgram as RoomProgram
    : null;
  if (!roomProgram) {
    roomProgram = await generateRoomProgram(
      roomAnalysis, job.roomType, job.styleId ?? "earthy-modern", job.moodId ?? "warm-collected",
      job.roomDimensions as never, log,
    );
    await db.update(restyleJobsTable).set({ roomProgram, updatedAt: new Date() })
      .where(and(eq(restyleJobsTable.id, jobId), eq(restyleJobsTable.pipelineVersion, "v2")));
  }
  if (!job.candidateSnapshot) {
    if (candidates.length === 0) {
      candidates = await matchCatalogItems(job.roomType, job.styleId ?? "earthy-modern", 24, log);
    }
    candidates = await enrichCatalogCandidatesForProgram(roomProgram, candidates, log);
    const candidateSnapshot = {
      ...buildFurnishingCandidateSnapshot(job.roomType, candidates, job.roomDimensions as never, roomProgram),
      roomAnalysis,
      roomProgram,
    };
    candidates = candidateSnapshot.initialProductIds.flatMap((id) =>
      candidateSnapshot.requirements.flatMap((requirement) => requirement.alternatives)
        .find((item) => item.id === id) ?? [],
    );
    await db.update(restyleJobsTable).set({
      products: candidates, candidateSnapshot, updatedAt: new Date(),
    }).where(and(eq(restyleJobsTable.id, jobId), eq(restyleJobsTable.pipelineVersion, "v2")));
  }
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
       status: "running",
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

  // The validated plan is the sole source for renderer compilation. Exemplar
  // and planner artifacts are intentionally not part of this reference set.
  const candidateById = new Map(candidates.flatMap((candidate) =>
    candidate.id ? [[candidate.id, candidate] as const] : []));
  const selectedProducts = guardrail.finalPlan.catalogSelections.map((selection) => {
    const candidate = candidateById.get(selection.productId);
    if (!candidate) {
      throw new Error(`Validated V2 plan selected unavailable product ${selection.productId}`);
    }
    return candidate;
  });
  const compilation = compileV2RendererInput({
    plan: guardrail.finalPlan,
    originalRoomImage: sourceImageUrl,
    eligibleCatalogCandidates: selectedProducts,
  });
  const imageRoleManifest = buildImageRoleManifest(selectedProducts, selectedProducts.length)
    .filter((entry) => compilation.references.some((reference) =>
      reference.kind === "selected-catalog-product" &&
      reference.productId === entry.productId &&
      reference.source === entry.referenceUrl));
  await db.update(restyleJobsTable).set({
    prompt: compilation.prompt,
    products: selectedProducts,
    progress: "Rendering your validated V2 design",
    updatedAt: new Date(),
  }).where(and(eq(restyleJobsTable.id, jobId), eq(restyleJobsTable.pipelineVersion, "v2")));

  const rendered = await callInteriorDesign(
    sourceImageUrl,
    compilation.prompt,
    log,
    {
      products: selectedProducts,
      imageRoleManifest,
      candidateCount: 1,
      allowRenderRetry: false,
      onProgress: async () => {
        await db.update(restyleJobsTable).set({
          progress: "Rendering your validated V2 design",
          updatedAt: new Date(),
        })
          .where(and(eq(restyleJobsTable.id, jobId), eq(restyleJobsTable.pipelineVersion, "v2")));
      },
    },
  );
  await validateGeneratedImage(rendered.buffer);
  // Deterministic per-job keys let restart recovery discover an upload that
  // completed immediately before the metadata checkpoint was published.
  const outputId = `v2-${jobId}`;
  const thumbnailId = `v2-${jobId}-thumbnail`;
  const outputKey = `/objects/uploads/${outputId}`;
  const thumbnailKey = `/objects/uploads/${thumbnailId}`;
  await objectStorageService.uploadBuffer(rendered.buffer, "image/png", outputId);
  const thumbnail = await sharp(rendered.buffer)
    .resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82, effort: 4 }).toBuffer();
  await objectStorageService.uploadBuffer(thumbnail, "image/webp", thumbnailId);
  await db.update(restyleJobsTable).set({
    outputStorageKey: outputKey,
    outputThumbnailStorageKey: thumbnailKey,
    gradingStatus: rendered.graded ? "graded" : "ungraded",
    graderOutcome: rendered.graded ? "graded" : "ungraded",
    structuralGrade: rendered.structuralGrade,
    updatedAt: new Date(),
  }).where(and(eq(restyleJobsTable.id, jobId), eq(restyleJobsTable.pipelineVersion, "v2")));

  job.designDirectorPlan = guardrail.finalPlan;
  job.products = selectedProducts;
  job.gradingStatus = rendered.graded ? "graded" : "ungraded";
  await finalizeStoredV2Output(job, outputKey, rendered.buffer, log);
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
      const rendererCompilationFailed = err instanceof V2RendererPromptBudgetError;
      const roomAnalysisFailed = err instanceof RoomAnalysisUnavailableError;
      log.info(
        { pipelineVersion: "v2", jobId, err },
        rendererCompilationFailed
          ? "Design Director V2 renderer compilation failed"
          : "Design Director V2 orchestration failed",
      );
      await db
        .update(restyleJobsTable)
        .set({
          status: "failed",
          progress: rendererCompilationFailed
            ? "Couldn’t prepare the validated design for rendering"
            : roomAnalysisFailed
              ? "Couldn’t start Design Director V2"
              : "Couldn’t complete Design Director V2",
          ...(err instanceof RoomAnalysisUnavailableError
            ? {
                designDirectorValidation: {
                  status: "failed",
                  internalFailure: err.diagnostic,
                },
              }
            : {}),
          errorMessage: rendererCompilationFailed
            ? "The validated design could not be prepared for rendering."
            : roomAnalysisFailed
              ? "Design Director V2 scaffold failed."
              : "Design Director V2 orchestration failed.",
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
    const runningJobs = await db
      .select()
      .from(restyleJobsTable)
      .where(and(
        eq(restyleJobsTable.status, "running"),
        eq(restyleJobsTable.pipelineVersion, "v2"),
      ));
    for (const runningJob of runningJobs) {
      // Once rendering has begun, a restart cannot distinguish an interrupted
      // request from a completed provider call. Never spend another provider
      // call on that ambiguous checkpoint; fail closed for explicit retry.
      const renderStarted = Boolean(
        runningJob.outputStorageKey ||
        /render|saving|finalizing/i.test(runningJob.progress ?? ""),
      );
      if (renderStarted) {
        const recoveredOutputKey = runningJob.outputStorageKey ?? `/objects/uploads/v2-${runningJob.id}`;
        const recoveredThumbnailKey = runningJob.outputThumbnailStorageKey ??
          `/objects/uploads/v2-${runningJob.id}-thumbnail`;
        let outputExists = false;
        let thumbnailExists = false;
        try {
          const outputFile = await objectStorageService.getObjectEntityFile(recoveredOutputKey);
          const thumbnailFile = await objectStorageService.getObjectEntityFile(recoveredThumbnailKey);
          [outputExists] = await outputFile.exists();
          [thumbnailExists] = await thumbnailFile.exists();
        } catch {
          outputExists = false;
          thumbnailExists = false;
        }
        if (outputExists && !thumbnailExists) {
          try {
            const outputFile = await objectStorageService.getObjectEntityFile(recoveredOutputKey);
            const [outputBuffer] = await outputFile.download();
            const recoveredThumbnail = await sharp(outputBuffer)
              .resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
              .webp({ quality: 82, effort: 4 }).toBuffer();
            await objectStorageService.uploadBuffer(
              recoveredThumbnail,
              "image/webp",
              `v2-${runningJob.id}-thumbnail`,
            );
            thumbnailExists = true;
          } catch {
            thumbnailExists = false;
          }
        }
        if (outputExists && thumbnailExists) {
          try {
            const outputFile = await objectStorageService.getObjectEntityFile(recoveredOutputKey);
            const [outputBuffer] = await outputFile.download();
            runningJob.outputStorageKey = recoveredOutputKey;
            runningJob.outputThumbnailStorageKey = recoveredThumbnailKey;
            await finalizeStoredV2Output(runningJob, recoveredOutputKey, outputBuffer, log);
          } catch (error) {
            log.info({ error, jobId: runningJob.id }, "Stored V2 output could not be finalized");
            await db.update(restyleJobsTable).set({
              status: "failed",
              progress: "V2 output finalization failed",
              errorMessage: "Stored output was found but could not be finalized safely.",
              updatedAt: new Date(),
            }).where(and(eq(restyleJobsTable.id, runningJob.id), eq(restyleJobsTable.pipelineVersion, "v2")));
          }
          continue;
        }
        await db.update(restyleJobsTable).set({
          status: "failed",
          progress: "V2 render interrupted; retry required",
          errorMessage: "The V2 render may have completed before restart. No duplicate render was issued.",
          updatedAt: new Date(),
        }).where(and(
          eq(restyleJobsTable.id, runningJob.id),
          eq(restyleJobsTable.pipelineVersion, "v2"),
        ));
      } else {
        await db.update(restyleJobsTable).set({
          status: "queued",
          progress: "Resuming Design Director V2",
          updatedAt: new Date(),
        }).where(and(
          eq(restyleJobsTable.id, runningJob.id),
          eq(restyleJobsTable.pipelineVersion, "v2"),
        ));
      }
    }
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