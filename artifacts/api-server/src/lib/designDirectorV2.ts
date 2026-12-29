import { and, eq, inArray, sql } from "drizzle-orm";
import { identifyRequirements, placementExpectations } from "./gradingRequirements.js";
import {
  catalogItems,
  db,
  restyleJobsTable,
  type RestyleJob,
} from "@workspace/db";
import type { FurnishingCandidateSnapshot, PipelineLogger } from "./interiorRestyle.js";
import type { CatalogPromptItem } from "./interiorRestyle.js";
import { ObjectStorageService } from "./objectStorage.js";
import {
  analyzeSourceRoom,
  getRoomAnalysisFailure,
  RoomAnalysisUnavailableError,
  type RoomAnalysis,
} from "./roomAnalysis.js";
import { generateRoomProgram, type RoomProgram } from "./roomProgram.js";
import {
  architectureOnlyRoomAnalysis,
  buildFreshCatalogRoomProgram,
  buildFreshFitAssessment,
} from "./freshRoomPlanning.js";
import { enrichCatalogCandidatesForProgram } from "./catalogCasting.js";
import { buildFurnishingCandidateSnapshot } from "./interiorRestyle.js";
import { matchCatalogItems } from "./catalogMatch.js";
import {
  hydrateAndVerifyCatalogReferences,
  type CatalogReferenceWarning,
} from "./catalogReferenceVerification.js";
import { isV2PipelineVersion, V2_PIPELINE_VERSIONS } from "./redesignPipelineVersion.js";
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
  evaluateFreshCatalogCompliance,
  type FreshCatalogComplianceDiagnostic,
} from "./designImageQuality.js";
import {
  V2CorrectionFailedError,
  V2InitialValidationFailedError,
  validateAndCorrectV2Plan,
} from "./designDirectorGuardrailV2.js";
import { isSingleAttemptJob } from "./singleAttemptPolicy.js";
import { hasSavedPlanExecution, assertSavedPlanExecution } from "./savedPlanExecution.js";
import { savedFreshValidationInput } from "./freshValidatorReplay.js";
import { evaluateV2DesignDirectorPlan } from "./designDirectorValidationV2.js";
import { writeFile } from "node:fs/promises";
import {
  runV2Stage,
  runV2CorrectionStage,
  sanitizeV2Failure,
  persistV2StageReceipt,
  type V2ReceiptStage,
} from "./v2StageReceipts.js";
import {
  validateDesignDirectorPlan,
  type DesignDirectorPlan,
} from "./designDirectorPlanV2.js";

const activeV2JobIds = new Set<string>();
const activeV2Stages = new Map<string, V2ReceiptStage>();
const objectStorageService = new ObjectStorageService();

export function candidatesForCatalogSnapshot(
  snapshot: Pick<FurnishingCandidateSnapshot, "initialProductIds" | "requirements">,
  includeAllRoleAlternatives: boolean,
): CatalogPromptItem[] {
  const alternatives = snapshot.requirements.flatMap((requirement) => requirement.alternatives);
  if (!includeAllRoleAlternatives) {
    return snapshot.initialProductIds.flatMap((id) =>
      alternatives.find((item) => item.id === id) ?? [],
    );
  }
  const seenIds = new Set<string>();
  return alternatives.filter((item) => {
    if (!item.id || seenIds.has(item.id)) return false;
    seenIds.add(item.id);
    return true;
  });
}

class FreshCatalogQualityError extends Error {
  constructor(
    readonly diagnostic: FreshCatalogComplianceDiagnostic,
    readonly report: Awaited<ReturnType<typeof gradePostRenderQuality>>,
  ) {
    super("Fresh-catalog image quality checks did not pass.");
    this.name = "FreshCatalogQualityError";
  }
}

async function gradeStoredV2Output(
  job: RestyleJob,
  buffer: Buffer,
  log: PipelineLogger,
): Promise<Awaited<ReturnType<typeof gradePostRenderQuality>>> {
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
    identifyRequirements([
      ...placementExpectations(plan.catalogSelections, selectedProducts),
      ...plan.designMoves.map(move => ({ expectedDescription: move.instruction })),
    ]),
    log,
    manifest.map((entry) => ({
      productId: entry.productId, productName: entry.productName,
      requiredRole: entry.requiredRole, url: entry.referenceUrl, prominent: true,
    })),
    job.pipelineVersion === "v2-fresh",
  );
  if (job.pipelineVersion === "v2-fresh") {
    const diagnostic = evaluateFreshCatalogCompliance(report, manifest.map((entry) => ({
      productId: entry.productId,
      productName: entry.productName,
      requiredRole: entry.requiredRole,
      url: entry.referenceUrl,
      prominent: true,
    })));
    if (diagnostic.outcome !== "pass") throw new FreshCatalogQualityError(diagnostic, report);
  }
  return report;
}

async function finalizeStoredV2Output(
  job: RestyleJob,
  outputKey: string,
  report: Awaited<ReturnType<typeof gradePostRenderQuality>>,
): Promise<void> {
  const plan = job.designDirectorPlan as import("./designDirectorPlanV2.js").DesignDirectorPlan;
  const products = Array.isArray(job.products) ? job.products as CatalogPromptItem[] : [];
  const selectedIds = new Set(plan.catalogSelections.map((selection) => selection.productId));
  const selectedProducts = products.filter((product) => product.id && selectedIds.has(product.id));
  const manifest = buildImageRoleManifest(selectedProducts, selectedProducts.length);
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
  }).where(and(eq(restyleJobsTable.id, job.id), inArray(
    restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS],
  )));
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

async function currentReferenceRows(candidates: CatalogPromptItem[]) {
  const ids = candidates.flatMap((candidate) => candidate.id ? [candidate.id] : []);
  if (ids.length === 0) return [];
  return db.select().from(catalogItems).where(inArray(catalogItems.id, ids));
}

function priorCatalogWarnings(job: RestyleJob): CatalogReferenceWarning[] {
  const snapshot = job.candidateSnapshot;
  const warnings = snapshot && typeof snapshot === "object"
    ? (snapshot as { catalogReferenceWarnings?: unknown }).catalogReferenceWarnings
    : undefined;
  return Array.isArray(warnings) ? warnings as CatalogReferenceWarning[] : [];
}

async function persistCatalogWarnings(
  job: RestyleJob,
  warnings: CatalogReferenceWarning[],
  candidateSnapshot?: Record<string, unknown>,
): Promise<void> {
  const uniqueWarnings = [...new Map(
    warnings.map((warning) => [
      `${warning.stage}:${warning.productId}:${warning.reason}`,
      warning,
    ]),
  ).values()];
  const currentSnapshot = candidateSnapshot ?? (
    job.candidateSnapshot && typeof job.candidateSnapshot === "object"
      ? job.candidateSnapshot as Record<string, unknown>
      : {}
  );
  const snapshot = { ...currentSnapshot, catalogReferenceWarnings: uniqueWarnings };
  job.candidateSnapshot = snapshot as RestyleJob["candidateSnapshot"];
  job.designDirectorValidation = {
    ...(job.designDirectorValidation && typeof job.designDirectorValidation === "object"
      ? job.designDirectorValidation : {}),
    catalogReferenceWarnings: uniqueWarnings,
  };
  const currentSnapshotWarnings = sql`CASE
    WHEN jsonb_typeof(${restyleJobsTable.candidateSnapshot}->'catalogReferenceWarnings') = 'array'
      THEN ${restyleJobsTable.candidateSnapshot}->'catalogReferenceWarnings'
    ELSE '[]'::jsonb
  END`;
  const snapshotWarnings = sql`(
    SELECT COALESCE(jsonb_agg(DISTINCT warning), '[]'::jsonb)
    FROM jsonb_array_elements(
      ${currentSnapshotWarnings} || ${JSON.stringify(uniqueWarnings)}::jsonb
    ) AS expanded(warning)
  )`;
  const validationWarnings = sql`(
    SELECT COALESCE(jsonb_agg(DISTINCT warning), '[]'::jsonb)
    FROM jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(${restyleJobsTable.designDirectorValidation}->'catalogReferenceWarnings') = 'array'
          THEN ${restyleJobsTable.designDirectorValidation}->'catalogReferenceWarnings'
        ELSE '[]'::jsonb
      END || ${JSON.stringify(uniqueWarnings)}::jsonb
    ) AS expanded(warning)
  )`;
  const snapshotBase = candidateSnapshot
    ? sql`COALESCE(${restyleJobsTable.candidateSnapshot}, '{}'::jsonb) || ${JSON.stringify(candidateSnapshot)}::jsonb`
    : sql`COALESCE(${restyleJobsTable.candidateSnapshot}, '{}'::jsonb)`;
  await db.update(restyleJobsTable).set({
    candidateSnapshot: sql`jsonb_set(
      ${snapshotBase},
      '{catalogReferenceWarnings}',
      ${snapshotWarnings},
      true
    )`,
    designDirectorValidation: sql`jsonb_set(
      COALESCE(${restyleJobsTable.designDirectorValidation}, '{}'::jsonb),
      '{catalogReferenceWarnings}',
      ${validationWarnings},
      true
    )`,
    updatedAt: new Date(),
  }).where(and(eq(restyleJobsTable.id, job.id), inArray(
    restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS],
  )));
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
      inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS]),
    ))
    .returning();
  return job;
}

export function isValidatedRendererRetry(job: RestyleJob): boolean {
  const validation = job.designDirectorValidation;
  return job.terminalFailureStage === "renderer_compilation" &&
    Boolean(job.designDirectorPlan && typeof job.designDirectorPlan === "object") &&
    Boolean(job.candidateSnapshot && typeof job.candidateSnapshot === "object") &&
    Boolean(validation && typeof validation === "object" &&
      (validation as { status?: unknown }).status === "valid");
}

async function compileRenderAndPersistV2Plan(
  job: RestyleJob,
  plan: DesignDirectorPlan,
  candidates: CatalogPromptItem[],
  sourceImageUrl: string,
  log: PipelineLogger,
): Promise<void> {
  const freshCatalogFurnishing = job.pipelineVersion === "v2-fresh";
  let renderCandidates = candidates;
  if (freshCatalogFurnishing) {
    const rows = await currentReferenceRows(candidates);
    const verification = await hydrateAndVerifyCatalogReferences(
      candidates,
      rows,
      undefined,
      "rendering",
    );
    const warnings = [...priorCatalogWarnings(job), ...verification.warnings];
    await persistCatalogWarnings(job, warnings);
    const verifiedById = new Map(verification.candidates.flatMap((candidate) =>
      candidate.id ? [[candidate.id, candidate] as const] : []));
    const missing = plan.catalogSelections.filter((selection) =>
      !verifiedById.has(selection.productId));
    if (missing.length > 0) {
      job.products = verification.candidates;
      await db.update(restyleJobsTable).set({
        products: verification.candidates,
        prompt: "Fresh-catalog render aborted because a selected product reference became unusable.",
        updatedAt: new Date(),
      }).where(and(eq(restyleJobsTable.id, job.id), inArray(
        restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS],
      )));
      throw new Error(
        `Fresh-catalog product references became unusable before rendering: ${
          missing.map((selection) => selection.productId).join(", ")
        }`,
      );
    }
    renderCandidates = plan.catalogSelections.map((selection) =>
      verifiedById.get(selection.productId)!);
  }
  const candidateById = new Map(renderCandidates.flatMap((candidate) =>
    candidate.id ? [[candidate.id, candidate] as const] : []));
  const selectedProducts = plan.catalogSelections.map((selection) => {
    const candidate = candidateById.get(selection.productId);
    if (!candidate) {
      throw new Error(`Validated V2 plan selected unavailable product ${selection.productId}`);
    }
    return candidate;
  });
  activeV2Stages.set(job.id, "renderer_compilation");
  const compilation = await runV2Stage(job.id, "renderer_compilation", async () =>
    compileV2RendererInput({
      plan,
      originalRoomImage: sourceImageUrl,
      eligibleCatalogCandidates: selectedProducts,
      freshCatalogFurnishing,
      ...(freshCatalogFurnishing ? { freshPromptPolicy: "north-neighbor-v2" as const } : {}),
    }));
  const imageRoleManifest = buildImageRoleManifest(selectedProducts, selectedProducts.length)
    .filter((entry) => compilation.references.some((reference) =>
      reference.kind === "selected-catalog-product" &&
      reference.productId === entry.productId &&
      reference.source === entry.referenceUrl));
  await db.update(restyleJobsTable).set({
    prompt: compilation.prompt,
    products: selectedProducts,
    progress: "Rendering your validated V2 design",
    terminalFailureStage: null,
    terminalFailureCode: null,
    errorMessage: null,
    updatedAt: new Date(),
  }).where(and(eq(restyleJobsTable.id, job.id), inArray(
    restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS],
  )));

  activeV2Stages.set(job.id, "image_generation");
  const rendered = await runV2Stage(job.id, "image_generation", () => callInteriorDesign(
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
        }).where(and(
          eq(restyleJobsTable.id, job.id),
          inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS]),
        ));
      },
    },
  ));
  if (hasSavedPlanExecution(job)) {
    // Preserve the one provider result even if technical or semantic QC fails.
    await writeFile(`/tmp/saved-plan-image-${job.id}.png`, rendered.buffer);
  }
  activeV2Stages.set(job.id, "qc");
  await runV2Stage(job.id, "qc", () => validateGeneratedImage(rendered.buffer), {
    attempt: 1,
  });
  const outputId = `v2-${job.id}`;
  const thumbnailId = `v2-${job.id}-thumbnail`;
  const outputKey = `/objects/uploads/${outputId}`;
  const thumbnailKey = `/objects/uploads/${thumbnailId}`;
  activeV2Stages.set(job.id, "persistence");
  await runV2Stage(job.id, "persistence", async () => {
    await objectStorageService.uploadBuffer(rendered.buffer, "image/png", outputId);
    const thumbnail = await sharp(rendered.buffer)
      .resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 }).toBuffer();
    await objectStorageService.uploadBuffer(thumbnail, "image/webp", thumbnailId);
    await db.update(restyleJobsTable).set({
      ...(job.pipelineVersion === "v2-fresh" ? {} : {
        outputStorageKey: outputKey,
        outputThumbnailStorageKey: thumbnailKey,
      }),
      gradingStatus: rendered.graded ? "graded" : "ungraded",
      graderOutcome: rendered.graded ? "graded" : "ungraded",
      structuralGrade: rendered.structuralGrade,
      updatedAt: new Date(),
    }).where(and(eq(restyleJobsTable.id, job.id), inArray(
      restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS],
    )));
  }, { attempt: 1 });

  job.designDirectorPlan = plan;
  job.products = selectedProducts;
  job.gradingStatus = rendered.graded ? "graded" : "ungraded";
  activeV2Stages.set(job.id, "qc");
  const report = await runV2Stage(
    job.id,
    "qc",
    () => gradeStoredV2Output(job, rendered.buffer, log),
    { attempt: 2 },
  );
  activeV2Stages.set(job.id, "persistence");
  await runV2Stage(
    job.id,
    "persistence",
    () => finalizeStoredV2Output(job, outputKey, report),
    { attempt: 2 },
  );
}

async function runDesignDirectorV2Job(
  jobId: string,
  log: PipelineLogger,
): Promise<void> {
  let activeStage: V2ReceiptStage = "room_analysis";
  activeV2Stages.set(jobId, activeStage);
  const job = await claimQueuedV2Job(jobId);
  if (!job) {
    log.info({ pipelineVersion: "v2", jobId }, "V2 durable job was not claimable");
    return;
  }
  if (!isV2PipelineVersion(job.pipelineVersion)) {
    throw new Error(`Unsupported pipeline version ${job.pipelineVersion} reached the V2 worker`);
  }
  const freshCatalogFurnishing = job.pipelineVersion === "v2-fresh";
  // Seed only missing skipped stages. Existing attempts survive restart.
  const existingReceipts = job.stageReceipts && typeof job.stageReceipts === "object"
    ? job.stageReceipts as Record<string, unknown>
    : {};
  await Promise.all(([
    "room_analysis", "room_program", "catalog_snapshot", "design_director",
    "initial_validation", "correction", "corrected_validation",
    "renderer_compilation", "image_generation", "qc", "persistence",
  ] as V2ReceiptStage[])
    .filter((stage) => !Object.keys(existingReceipts)
      .some((key) => key.startsWith(`${stage}:`)))
    .map((stage) => persistV2StageReceipt(jobId, {
    stage, provider: null, startedAt: new Date().toISOString(),
    completedAt: new Date().toISOString(), status: "success", latencyMs: 0,
    attempt: 0, skipped: true,
    })));
  log.info({ pipelineVersion: "v2", jobId }, "Started durable Design Director V2 job");
  const sourceImageUrl = await objectStorageService.getSignedDownloadUrl(
    job.sourceStorageKey,
    3600,
  );
  const roomAnalysis = await runV2Stage(jobId, "room_analysis", async () => {
    const analysis = job.roomAnalysis && typeof job.roomAnalysis === "object"
      ? job.roomAnalysis as RoomAnalysis
      : await analyzeSourceRoom(sourceImageUrl, job.sourceStorageKey, job.roomType, log);
    if (analysis) return analysis;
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
  }, { skipped: Boolean(job.roomAnalysis) });
  if (!job.roomAnalysis) {
    await db.update(restyleJobsTable)
      .set({ roomAnalysis, updatedAt: new Date() })
      .where(and(
        eq(restyleJobsTable.id, jobId),
        inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS]),
      ));
  }
  let candidates = Array.isArray(job.products)
    ? job.products.filter((item): item is CatalogPromptItem =>
        Boolean(item) && typeof item === "object" &&
        typeof (item as CatalogPromptItem).id === "string" &&
        typeof (item as CatalogPromptItem).name === "string")
    : [];
  if (hasSavedPlanExecution(job)) {
    assertSavedPlanExecution(job);
    if (!freshCatalogFurnishing) throw new Error("Saved-plan execution requires the fresh catalog-only policy.");
    activeV2Stages.set(jobId, "initial_validation");
    await runV2Stage(jobId, "initial_validation", async () => {
      const records = await loadCurrentCatalogRecords(candidates);
      const evaluation = evaluateV2DesignDirectorPlan(savedFreshValidationInput(job, records));
      if (evaluation.result.status !== "valid") {
        await db.update(restyleJobsTable).set({
          designDirectorValidation: evaluation.result,
          designDirectorConflicts: evaluation.result.conflicts,
          updatedAt: new Date(),
        }).where(eq(restyleJobsTable.id, jobId));
        throw new V2InitialValidationFailedError(evaluation.result.conflicts);
      }
    }, { attempt: 1 });
    const plan = validateDesignDirectorPlan(job.designDirectorPlan,
      candidates.flatMap(candidate => candidate.id ? [candidate.id] : []));
    log.info({ jobId, stage: "renderer_compilation" },
      "Executing immutable saved plan without planning or correction");
    await compileRenderAndPersistV2Plan(job, plan, candidates, sourceImageUrl, log);
    return;
  }
  if (isValidatedRendererRetry(job)) {
    const retryPlan = validateDesignDirectorPlan(
      job.designDirectorPlan,
      candidates.flatMap((candidate) => candidate.id ? [candidate.id] : []),
    );
    log.info({
      pipelineVersion: job.pipelineVersion,
      jobId,
      retryBoundary: "renderer_compilation",
    }, "Resuming Design Director V2 from persisted validated plan");
    await compileRenderAndPersistV2Plan(job, retryPlan, candidates, sourceImageUrl, log);
    return;
  }
  if (freshCatalogFurnishing) {
    activeStage = "catalog_snapshot";
    activeV2Stages.set(jobId, activeStage);
    const matchedCandidates = await runV2Stage(jobId, "catalog_snapshot", () =>
      matchCatalogItems(
        job.roomType,
        job.styleId ?? "earthy-modern",
        24,
        log,
        freshCatalogFurnishing ? { includeMissingReferenceMetadata: true } : undefined,
      ));
    const rows = await currentReferenceRows(matchedCandidates);
    const verification = await hydrateAndVerifyCatalogReferences(
      matchedCandidates,
      rows,
      undefined,
      "planning",
    );
    candidates = verification.candidates;
    const warnings = [...priorCatalogWarnings(job), ...verification.warnings];
    const warningSnapshot = {
      ...(job.candidateSnapshot && typeof job.candidateSnapshot === "object"
        ? job.candidateSnapshot as Record<string, unknown> : {}),
      catalogReferenceWarnings: warnings,
    };
    await persistCatalogWarnings(job, warnings, warningSnapshot);
    if (candidates.length === 0) {
      throw new Error(
        `No catalog products with usable reference-image bytes are available for ${job.roomType}.`,
      );
    }
  }
  // Public V2 jobs intentionally enqueue before paid planning. Perform the
  // same durable preparation stages as V1 at the worker boundary.
  const planningRoomAnalysis = freshCatalogFurnishing
    ? architectureOnlyRoomAnalysis(roomAnalysis)
    : roomAnalysis;
  let roomProgram = !freshCatalogFurnishing && job.roomProgram && typeof job.roomProgram === "object"
    ? job.roomProgram as RoomProgram
    : null;
  if (!roomProgram) {
    activeStage = "room_program";
    activeV2Stages.set(jobId, activeStage);
    roomProgram = await runV2Stage(jobId, "room_program", async () =>
      freshCatalogFurnishing && job.roomType === "living-room"
        ? buildFreshCatalogRoomProgram(
            planningRoomAnalysis, candidates, job.roomType,
            job.styleId ?? "earthy-modern", job.moodId ?? "warm-collected",
            job.roomDimensions as never,
          )
        : generateRoomProgram(
            planningRoomAnalysis, job.roomType, job.styleId ?? "earthy-modern",
            job.moodId ?? "warm-collected", job.roomDimensions as never, log,
            undefined, freshCatalogFurnishing,
          ));
    await db.update(restyleJobsTable).set({ roomProgram, updatedAt: new Date() })
      .where(and(eq(restyleJobsTable.id, jobId), inArray(
        restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS],
      )));
  }
  if (!job.candidateSnapshot || freshCatalogFurnishing) {
    activeStage = "catalog_snapshot";
    activeV2Stages.set(jobId, activeStage);
    const snapshot = await runV2Stage(jobId, "catalog_snapshot", async () => {
      if (candidates.length === 0 && !freshCatalogFurnishing) {
        candidates = await matchCatalogItems(job.roomType, job.styleId ?? "earthy-modern", 24, log);
      }
      // Fresh candidates already have byte-verified catalog references. Do not
      // infer replacement products or mutate catalog attributes during planning.
      if (!freshCatalogFurnishing) {
        candidates = await enrichCatalogCandidatesForProgram(roomProgram!, candidates, log);
      }
      const candidateSnapshot = {
        ...(isSingleAttemptJob(job) ? {
          executionPolicy: (job.candidateSnapshot as Record<string, unknown>).executionPolicy,
        } : {}),
        ...buildFurnishingCandidateSnapshot(
          job.roomType,
          candidates,
          job.roomDimensions as never,
          roomProgram!,
          {
            preserveProgramRoles: freshCatalogFurnishing,
            freshCatalogFurnishing,
          },
        ),
        roomAnalysis: planningRoomAnalysis, roomProgram,
        ...(freshCatalogFurnishing
          ? {
              catalogReferenceWarnings: priorCatalogWarnings(job),
              fitAssessment: buildFreshFitAssessment(candidates, job.roomDimensions as never),
            }
          : {}),
      };
      if (candidateSnapshot.initialProductIds.length === 0) {
        if (freshCatalogFurnishing) await persistCatalogWarnings(
          job,
          priorCatalogWarnings(job),
          candidateSnapshot,
        );
        throw new Error(
          `No role-compatible catalog products were selected for ${job.roomType}; ` +
          "V2 will not render a catalog-free redesign.",
        );
      }
      candidates = candidatesForCatalogSnapshot(candidateSnapshot, freshCatalogFurnishing);
      return candidateSnapshot;
    });
    const candidateSnapshot = snapshot;
    job.candidateSnapshot = candidateSnapshot as RestyleJob["candidateSnapshot"];
    job.products = candidates;
    await db.update(restyleJobsTable).set({
      products: candidates, candidateSnapshot, updatedAt: new Date(),
    }).where(and(eq(restyleJobsTable.id, jobId), inArray(
      restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS],
    )));
  }
  const providerInput = {
    sourceImageUrl,
    roomAnalysis: planningRoomAnalysis,
    roomType: job.roomType,
    moodId: job.moodId,
    eligibleCatalogCandidates: candidates,
    freshCatalogFurnishing,
    ...(freshCatalogFurnishing ? {
      furnishingBrief: roomProgram!,
      fitAssessment: buildFreshFitAssessment(candidates, job.roomDimensions as never),
    } : {}),
  };
  activeStage = "design_director";
  activeV2Stages.set(jobId, activeStage);
  const result = await runV2Stage(jobId, "design_director", () =>
    configuredDesignDirectorV2Provider().createPlan(providerInput, log));
  await persistV2StageReceipt(jobId, {
    stage: "design_director",
    provider: result.provider,
    startedAt: new Date(Date.now() - result.latencyMs).toISOString(),
    completedAt: new Date().toISOString(),
    status: "success",
    latencyMs: result.latencyMs,
    attempt: 1,
    skipped: false,
  });
  activeStage = "catalog_snapshot";
  activeV2Stages.set(jobId, activeStage);
  const catalogRecords = await runV2Stage(jobId, "catalog_snapshot", () =>
    loadCurrentCatalogRecords(candidates));
  let guardrail;
  const correctionProvider = configuredDesignDirectorV2Corrector();
  const timedCorrectionProvider = {
    id: correctionProvider.id,
    correctPlan: (request: Parameters<typeof correctionProvider.correctPlan>[0], correctionLog: PipelineLogger) =>
      runV2CorrectionStage(
        jobId,
        correctionProvider,
        request,
        correctionLog,
        persistV2StageReceipt,
      ),
  };
  try {
    activeStage = "initial_validation";
    activeV2Stages.set(jobId, activeStage);
    guardrail = await validateAndCorrectV2Plan({
      plan: result.plan,
      roomAnalysis: planningRoomAnalysis,
      eligibleCatalogCandidates: candidates,
      catalogRecords,
      roomDimensions: job.roomDimensions && typeof job.roomDimensions === "object"
        ? job.roomDimensions as {
            widthFt?: number;
            lengthFt?: number;
            ceilingHeightFt?: number;
          }
        : undefined,
      permissions: freshCatalogFurnishing
        ? {
            ...DEFAULT_V2_REDESIGN_PERMISSIONS,
            editableFixedFinishes: {
              wallPaint: false,
              panelFinish: false,
              trimFinish: false,
              woodFinish: false,
            },
          }
        : DEFAULT_V2_REDESIGN_PERMISSIONS,
      freshCatalogFurnishing,
    }, providerInput, timedCorrectionProvider, log, {
      allowCorrection: !isSingleAttemptJob(job),
    });
    await persistV2StageReceipt(jobId, {
      stage: "initial_validation", provider: null, startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(), status: "success", latencyMs: 0,
      attempt: 1, skipped: false,
    });
    if (guardrail.correctionUsed) {
      await persistV2StageReceipt(jobId, {
        stage: "corrected_validation", provider: null, startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(), status: "success", latencyMs: 0,
        attempt: 1, skipped: false,
      });
    } else {
      await persistV2StageReceipt(jobId, {
        stage: "correction", provider: correctionProvider.id, startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(), status: "success", latencyMs: 0,
        attempt: 0, skipped: true,
      });
      await persistV2StageReceipt(jobId, {
        stage: "corrected_validation", provider: null, startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(), status: "success", latencyMs: 0,
        attempt: 0, skipped: true,
      });
    }
  } catch (error) {
    if (error instanceof V2InitialValidationFailedError) {
      await persistV2StageReceipt(jobId, {
        stage: "initial_validation", provider: null, startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(), status: "failure", latencyMs: 0,
        attempt: 1, skipped: false,
        failure: sanitizeV2Failure(error, error.code),
      });
      await db.update(restyleJobsTable).set({
        status: "failed",
        progress: "Single-attempt objective validation failed; no automatic correction",
        terminalFailureStage: "initial_validation",
        terminalFailureCode: error.code,
        designDirectorOriginalPlan: result.plan,
        designDirectorPlan: result.plan,
        designDirectorConflicts: error.initialConflicts,
        designDirectorCorrectionUsed: false,
        designDirectorValidation: {
          status: "objective_conflict",
          code: error.code,
          initialConflicts: error.initialConflicts,
          correctionUsed: false,
          catalogReferenceWarnings: priorCatalogWarnings(job),
        },
        errorMessage: error.message,
        updatedAt: new Date(),
      }).where(and(eq(restyleJobsTable.id, jobId),
        inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS])));
      return;
    }
    if (error instanceof V2CorrectionFailedError) {
      await persistV2StageReceipt(jobId, {
        stage: "initial_validation", provider: null, startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(), status: "success", latencyMs: 0,
        attempt: 1, skipped: false,
      });
      await persistV2StageReceipt(jobId, {
        stage: "corrected_validation", provider: null, startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        status: error.correctedPlan ? "failure" : "success", latencyMs: 0,
        attempt: error.correctedPlan ? 1 : 0, skipped: !error.correctedPlan,
        ...(error.correctedPlan
          ? { failure: sanitizeV2Failure(error, "V2_CORRECTED_VALIDATION_FAILED") }
          : {}),
      });
      await db.update(restyleJobsTable)
        .set({
          status: "failed",
          progress: "Design Director V2 objective validation failed",
          terminalFailureStage: error.correctedPlan
            ? "corrected_validation"
            : "correction",
          terminalFailureCode: error.correctedPlan
            ? "V2_CORRECTED_VALIDATION_FAILED"
            : "V2_CORRECTION_FAILED",
          designDirectorOriginalPlan: result.plan,
          designDirectorPlan: error.correctedPlan ?? result.plan,
          designDirectorConflicts: [
            ...error.initialConflicts,
            ...error.correctedConflicts,
          ],
          designDirectorCorrectionUsed: true,
           designDirectorValidation: {
             ...(job.designDirectorValidation && typeof job.designDirectorValidation === "object"
               ? job.designDirectorValidation : {}),
            status: "objective_conflict",
            code: error.code,
            initialConflicts: error.initialConflicts,
            correctedConflicts: error.correctedConflicts,
             ...(freshCatalogFurnishing
               ? { catalogReferenceWarnings: priorCatalogWarnings(job) }
               : {}),
          },
          errorMessage: error.code,
          updatedAt: new Date(),
        })
        .where(and(
          eq(restyleJobsTable.id, jobId),
          inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS]),
        ));
      return;
    }
    throw error;
  }
  const validationRecord = {
    status: "valid" as const,
    diagnostics: guardrail.diagnostics,
    correctedPlan: guardrail.correctedPlan,
    selectedCatalogProductIds:
      guardrail.finalPlan.catalogSelections.map((selection) => selection.productId),
    rejectedCatalogProductIds:
      guardrail.finalPlan.catalogDecisions
        .filter((decision) => decision.decision === "rejected")
        .map((decision) => decision.productId),
    finalEligibleCatalogProductIds: guardrail.finalEligibleCatalogProductIds,
    ...(freshCatalogFurnishing
      ? { catalogReferenceWarnings: priorCatalogWarnings(job) }
      : {}),
  };
  await db
    .update(restyleJobsTable)
    .set({
       status: "running",
       progress: "Design Director V2 objective validation complete",
      designDirectorOriginalPlan: guardrail.originalPlan,
      designDirectorPlan: guardrail.finalPlan,
      designDirectorConflicts: guardrail.initialConflicts,
      designDirectorCorrectionUsed: guardrail.correctionUsed,
      designDirectorValidation: validationRecord,
      designDirectorProvider: result.provider,
      designDirectorLatencyMs: result.latencyMs,
      errorMessage: null,
      updatedAt: new Date(),
    })
    .where(and(
      eq(restyleJobsTable.id, jobId),
      inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS]),
    ));
  job.designDirectorValidation = validationRecord;
  job.designDirectorPlan = guardrail.finalPlan;
  job.products = candidates;
  log.info({
    pipelineVersion: job.pipelineVersion,
    jobId,
    provider: result.provider,
    selectedCatalogIds:
      guardrail.finalPlan.catalogSelections.map((selection) => selection.productId),
    correctionUsed: guardrail.correctionUsed,
    objectiveConflictCount: guardrail.initialConflicts.length,
    validationDiagnostics: guardrail.diagnostics,
  }, "Completed Design Director V2 job at the deterministic validation boundary");

  await compileRenderAndPersistV2Plan(
    job,
    guardrail.finalPlan,
    candidates,
    sourceImageUrl,
    log,
  );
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
      const freshCatalogQualityFailed = err instanceof FreshCatalogQualityError;
      const failureStage = rendererCompilationFailed
        ? "renderer_compilation"
        : roomAnalysisFailed ? "room_analysis" : (activeV2Stages.get(jobId) ?? "design_director");
      const terminalCode = freshCatalogQualityFailed
        ? "FRESH_CATALOG_QC_FAILED"
        : roomAnalysisFailed
        ? "ROOM_ANALYSIS_FAILED"
        : rendererCompilationFailed
          ? "RENDERER_COMPILATION_FAILED"
          : `${failureStage.toUpperCase()}_FAILED`;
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
          terminalFailureStage: failureStage,
          terminalFailureCode: terminalCode,
          ...(freshCatalogQualityFailed ? {
            outputStorageKey: null,
            outputThumbnailStorageKey: null,
          } : {}),
          progress: rendererCompilationFailed
            ? "Couldn’t prepare the validated design for rendering"
            : freshCatalogQualityFailed
              ? "Fresh-catalog quality checks did not pass"
              : roomAnalysisFailed
              ? "Couldn’t start Design Director V2"
              : "Couldn’t complete Design Director V2",
          ...(freshCatalogQualityFailed ? {
            designDirectorValidation: sql`jsonb_set(
              COALESCE(${restyleJobsTable.designDirectorValidation}, '{}'::jsonb),
              '{qc}',
              ${JSON.stringify({
                status: "failed",
                freshCatalogCompliance: err.diagnostic,
                report: err.report,
              })}::jsonb,
              true
            )`,
          } : {}),
          ...(err instanceof RoomAnalysisUnavailableError
            ? {
                designDirectorValidation: {
                  status: "failed",
                  internalFailure: {
                    ...err.diagnostic,
                    terminalStage: "room_analysis",
                    terminalCode,
                  },
                },
              }
            : {}),
          errorMessage: freshCatalogQualityFailed
            ? "The fresh-catalog image did not pass required quality checks."
            : rendererCompilationFailed
            ? "The validated design could not be prepared for rendering."
            : roomAnalysisFailed
              ? "Design Director V2 scaffold failed."
              : "Design Director V2 orchestration failed.",
          updatedAt: new Date(),
        })
        .where(and(
          eq(restyleJobsTable.id, jobId),
          inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS]),
        ));
    })
    .finally(() => {
      activeV2JobIds.delete(jobId);
      activeV2Stages.delete(jobId);
    });
}

/** Resume only V2 scaffold rows; V1 recovery has a separate version filter. */
export async function resumeDesignDirectorV2Jobs(log: PipelineLogger): Promise<void> {
  try {
    const runningJobs = await db
      .select()
      .from(restyleJobsTable)
      .where(and(
        eq(restyleJobsTable.status, "running"),
        inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS]),
      ));
    for (const runningJob of runningJobs) {
      if (isSingleAttemptJob(runningJob)) {
        await db.update(restyleJobsTable).set({
          status: "failed",
          progress: "Single attempt interrupted; automatic recovery disabled",
          terminalFailureCode: "SINGLE_ATTEMPT_INTERRUPTED",
          errorMessage: "The single attempt was interrupted. No automatic retry or recovery was requested.",
          updatedAt: new Date(),
        }).where(and(eq(restyleJobsTable.id, runningJob.id),
          inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS])));
        continue;
      }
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
          let recoveryFailureStage: V2ReceiptStage = "qc";
          try {
            const outputFile = await objectStorageService.getObjectEntityFile(recoveredOutputKey);
            const [outputBuffer] = await outputFile.download();
            runningJob.outputStorageKey = recoveredOutputKey;
            runningJob.outputThumbnailStorageKey = recoveredThumbnailKey;
            const report = await runV2Stage(
              runningJob.id,
              "qc",
              () => gradeStoredV2Output(runningJob, outputBuffer, log),
              { attempt: 2 },
            );
            recoveryFailureStage = "persistence";
            await runV2Stage(
              runningJob.id,
              "persistence",
              () => finalizeStoredV2Output(runningJob, recoveredOutputKey, report),
              { attempt: 2 },
            );
          } catch (error) {
            log.info({ error, jobId: runningJob.id }, "Stored V2 output could not be finalized");
            await db.update(restyleJobsTable).set({
              status: "failed",
              progress: error instanceof FreshCatalogQualityError
                ? "Fresh-catalog quality checks did not pass"
                : "V2 output finalization failed",
              terminalFailureStage: recoveryFailureStage,
              terminalFailureCode: error instanceof FreshCatalogQualityError
                ? "FRESH_CATALOG_QC_FAILED"
                : recoveryFailureStage === "qc"
                  ? "QC_FAILED"
                : "PERSISTENCE_FAILED",
              ...(error instanceof FreshCatalogQualityError ? {
                outputStorageKey: null,
                outputThumbnailStorageKey: null,
              } : {}),
              ...(error instanceof FreshCatalogQualityError ? {
                designDirectorValidation: sql`jsonb_set(
                  COALESCE(${restyleJobsTable.designDirectorValidation}, '{}'::jsonb),
                  '{qc}',
                  ${JSON.stringify({
                    status: "failed",
                    freshCatalogCompliance: error.diagnostic,
                    report: error.report,
                  })}::jsonb,
                  true
                )`,
              } : {}),
              errorMessage: error instanceof FreshCatalogQualityError
                ? "The stored fresh-catalog image did not pass required quality checks."
                : "Stored output was found but could not be finalized safely.",
              updatedAt: new Date(),
            }).where(and(eq(restyleJobsTable.id, runningJob.id), inArray(
              restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS],
            )));
          }
          continue;
        }
        await db.update(restyleJobsTable).set({
          status: "failed",
          progress: "V2 render interrupted; retry required",
          terminalFailureStage: "image_generation",
          terminalFailureCode: "IMAGE_GENERATION_INTERRUPTED",
          errorMessage: "The V2 render may have completed before restart. No duplicate render was issued.",
          updatedAt: new Date(),
        }).where(and(
          eq(restyleJobsTable.id, runningJob.id),
          inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS]),
        ));
      } else {
        await db.update(restyleJobsTable).set({
          status: "queued",
          progress: "Resuming Design Director V2",
          updatedAt: new Date(),
        }).where(and(
          eq(restyleJobsTable.id, runningJob.id),
          inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS]),
        ));
      }
    }
    const queuedJobs = await db
      .select({
        id: restyleJobsTable.id,
        candidateSnapshot: restyleJobsTable.candidateSnapshot,
      })
      .from(restyleJobsTable)
      .where(and(
        eq(restyleJobsTable.status, "queued"),
        inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS]),
      ));
    log.info({
      pipelineVersion: "v2",
      resumableJobCount: queuedJobs.length,
    }, "Recovered durable Design Director V2 jobs");
    for (const job of queuedJobs) {
      if (!isSingleAttemptJob(job)) startDesignDirectorV2Job(job.id, log);
    }
  } catch (err) {
    log.info({ pipelineVersion: "v2", err }, "Could not resume Design Director V2 jobs");
  }
}