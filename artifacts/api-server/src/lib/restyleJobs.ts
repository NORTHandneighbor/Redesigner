import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import {
  db,
  renderReviewsTable,
  restyleJobsTable,
  type RestyleJob,
} from "@workspace/db";
import {
  callInteriorDesign,
  buildRestylePrompt,
  buildImageRoleManifest,
  buildFurnishingCandidateSnapshot,
  planRoomFurnishings,
  selectShoppableCatalogItems,
  normalizedCatalogRequiredRole,
  DEFAULT_MOOD_ID,
  type CatalogPromptItem,
  type PipelineLogger,
  type StructuralGradeResult,
  ProviderError,
} from "./interiorRestyle.js";
import { ObjectStorageService } from "./objectStorage.js";
import { recordGeneratedImageProducts } from "./generatedImageProducts.js";
import { applyRedesignWatermark } from "./redesignWatermark.js";
import { ImageQualityError, validateGeneratedImage } from "./imageQuality.js";
import {
  CatalogExhaustedError,
  planCatalogSnapshotWithRecovery,
  RoomLayoutPlanningError,
  validateRoomLayoutPlan,
  type PlannerProvider,
  type PlannerProvenance,
  type PersistedLayoutOutcome,
  type RoomLayoutPlan,
} from "./roomLayoutPlan.js";
import { analyzeSourceRoom, type RoomAnalysis } from "./roomAnalysis.js";
import { generateRoomProgram, type RoomProgram } from "./roomProgram.js";
import { enrichCatalogCandidatesForProgram } from "./catalogCasting.js";
import { verifyProductPresence } from "./productPresenceVerification.js";
import {
  buildCompositionRequirements,
  buildPreservationRequirements,
  compositionLogSummary,
  planRoomComposition,
  validateRoomCompositionPlan,
  type CompositionPlannerProvider,
  type RoomCompositionPlannerResult,
} from "./roomCompositionPlan.js";
import {
  plannerPredictionSummary,
  type ScoutPredictionContext,
  type ScoutPredictionRecord,
} from "./scoutPrediction.js";

const objectStorageService = new ObjectStorageService();
const activeJobIds = new Set<string>();

export function buildRestyleJobGradingCheckpoint(
  graded: boolean,
  structuralGrade: StructuralGradeResult | null,
) {
  const graderOutcome = graded ? "graded" : "ungraded";
  return {
    gradingStatus: graderOutcome,
    graderOutcome,
    structuralGrade,
  };
}

export function buildRestyleJobPlannerCheckpoint(
  provenance: PlannerProvenance,
) {
  return {
    plannerProvider: provenance.plannerProvider,
    plannerFallbackUsed: provenance.plannerFallbackUsed,
  };
}

function asCatalogItems(value: unknown): CatalogPromptItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is CatalogPromptItem =>
    Boolean(item) && typeof item === "object" &&
    typeof (item as CatalogPromptItem).name === "string" &&
    typeof (item as CatalogPromptItem).category === "string",
  );
}

export function buildDurableRedesignDiagnostics(
  roomAnalysis: RoomAnalysis | null,
  roomProgram: RoomProgram | null,
  products: CatalogPromptItem[],
  candidateSnapshot: Parameters<typeof planCatalogSnapshotWithRecovery>[2],
  layoutOutcome?: PersistedLayoutOutcome,
) {
  const castProducts = selectShoppableCatalogItems(products).map((product) => {
    const roleId = product.requiredCategory ?? null;
    const diagnostic = candidateSnapshot.castingDiagnostics?.find(
      (entry) => entry.roleId === roleId,
    );
    const ranked = diagnostic
      ? [
          ...(diagnostic.selectedProductId
            ? [{
                productId: diagnostic.selectedProductId,
                productName: diagnostic.selectedProductName ?? "",
                totalScore: diagnostic.totalScore,
                coherenceScore: diagnostic.coherenceScore,
              }]
            : []),
          ...diagnostic.runnersUp,
        ]
      : (candidateSnapshot.requirements
          .find((requirement) => requirement.requiredCategory === roleId)
          ?.alternatives ?? [])
          .slice(0, 4)
          .map((candidate) => ({
            productId: candidate.id ?? null,
            productName: candidate.name,
            totalScore: null,
            coherenceScore: null,
          }));
    const selected = ranked.find((candidate) => candidate.productId === product.id);
    return {
      productId: product.id ?? null,
      productName: product.name,
      roleId,
      totalScore: selected?.totalScore ?? null,
      coherenceScore: selected?.coherenceScore ?? null,
      runnersUp: ranked
        .filter((candidate) => candidate.productId !== product.id)
        .slice(0, 3),
    };
  });
  return {
    analysis: roomAnalysis
      ? {
          confidence: roomAnalysis.confidence,
          estimatedFloorAreaSqFt: roomAnalysis.estimatedFloorAreaSqFt,
          fixedElements: {
            flooring: roomAnalysis.fixedElements.flooring,
            wallFinish: roomAnalysis.fixedElements.wallFinish,
          },
        }
      : null,
    program: roomProgram
      ? {
          maxPieces: roomProgram.maxPieces,
          paletteAnchors: roomProgram.paletteAnchors,
          roles: roomProgram.roles.map((role) => ({
            id: role.id,
            roleIntent: role.roleIntent ?? "legacy_catalog_opportunity",
          })),
          excluded: roomProgram.excluded,
        }
      : null,
    castProducts,
    catalogCasting: {
      roleSelection: candidateSnapshot.roleSelectionDiagnostics ?? null,
      perRole: candidateSnapshot.castingDiagnostics ?? [],
    },
    layout: {
      ran: Boolean(layoutOutcome),
      mode: layoutOutcome
        ? ("roomSummary" in layoutOutcome
          ? layoutOutcome.roomSummary.dimensionSource
          : layoutOutcome.dimensionSource)
        : "not-run",
      verifiedFit: layoutOutcome?.verifiedFit ?? false,
      planningFailed: layoutOutcome
        ? !("roomSummary" in layoutOutcome)
        : false,
    },
  };
}

async function setProgress(id: string, progress: string): Promise<void> {
  await db
    .update(restyleJobsTable)
    .set({ progress, updatedAt: new Date() })
    .where(eq(restyleJobsTable.id, id));
}

function asPlannerPredictions(value: unknown): ScoutPredictionRecord[] {
  return Array.isArray(value) ? value as ScoutPredictionRecord[] : [];
}

function createScoutPredictionContext(
  jobId: string,
  initial: unknown,
  log: PipelineLogger,
): ScoutPredictionContext {
  let records = asPlannerPredictions(initial);
  return {
    log,
    store: {
      jobId,
      load: async () => records.map((record) => ({ ...record })),
      save: async (next) => {
        records = next.map((record) => ({ ...record }));
        await db
          .update(restyleJobsTable)
          .set({ plannerPredictions: records, updatedAt: new Date() })
          .where(eq(restyleJobsTable.id, jobId));
      },
    },
  };
}

export async function ensureReviewRecord(
  outputStorageKey: string,
  gradingStatus: string | null,
): Promise<void> {
  await db
    .insert(renderReviewsTable)
    .values({
      storageKey: outputStorageKey,
      reviewStatus: "approved",
      gradingStatus: gradingStatus ?? "ungraded",
    })
    .onConflictDoNothing({ target: renderReviewsTable.storageKey });
}

/**
 * Start the runner without holding the HTTP request open. A process-local
 * guard complements the database claim so a polling request cannot launch
 * the same paid generation twice.
 */
export function startRestyleJob(jobId: string, log: PipelineLogger): void {
  if (activeJobIds.has(jobId)) return;
  activeJobIds.add(jobId);
  void runRestyleJob(jobId, log).finally(() => activeJobIds.delete(jobId));
}

async function claimQueuedJob(jobId: string): Promise<RestyleJob | undefined> {
  const [job] = await db
    .update(restyleJobsTable)
    .set({ status: "running", progress: "Preparing your redesign", updatedAt: new Date() })
    .where(and(
      eq(restyleJobsTable.id, jobId),
      eq(restyleJobsTable.status, "queued"),
      eq(restyleJobsTable.pipelineVersion, "v1"),
    ))
    .returning();
  return job;
}

async function runRestyleJob(jobId: string, log: PipelineLogger): Promise<void> {
  let job: RestyleJob | undefined;
  try {
    job = await claimQueuedJob(jobId);
    if (!job) return;

    const sourceUrl = await objectStorageService.getSignedDownloadUrl(job.sourceStorageKey, 3600);
    const predictionContext = createScoutPredictionContext(jobId, job.plannerPredictions, log);
    let products = asCatalogItems(job.products);
    const roomDimensions = job.roomDimensions && typeof job.roomDimensions === "object" && !Array.isArray(job.roomDimensions)
      ? job.roomDimensions as Parameters<typeof planCatalogSnapshotWithRecovery>[3]
      : undefined;
    const storedPlan = job.layoutPlan && typeof job.layoutPlan === "object" && !Array.isArray(job.layoutPlan)
      ? job.layoutPlan as Record<string, unknown>
      : null;
    const storedSnapshot = job.candidateSnapshot && typeof job.candidateSnapshot === "object"
      ? job.candidateSnapshot as Parameters<typeof planCatalogSnapshotWithRecovery>[2] & {
          roomAnalysis?: RoomAnalysis | null;
          roomProgram?: RoomProgram | null;
        }
      : null;
    let roomAnalysis = job.roomAnalysis && typeof job.roomAnalysis === "object" && !Array.isArray(job.roomAnalysis)
      ? job.roomAnalysis as RoomAnalysis
      : storedSnapshot?.roomAnalysis ?? null;
    let roomProgram = job.roomProgram && typeof job.roomProgram === "object" && !Array.isArray(job.roomProgram)
      ? job.roomProgram as RoomProgram
      : storedSnapshot?.roomProgram ?? null;

    await setProgress(jobId, "Reading your room");
    if (!roomAnalysis) {
      roomAnalysis = await analyzeSourceRoom(
        sourceUrl,
        job.sourceStorageKey,
        job.roomType,
        log,
        predictionContext,
      );
      await db.update(restyleJobsTable).set({
        roomAnalysis,
        updatedAt: new Date(),
      }).where(eq(restyleJobsTable.id, jobId));
    }

    await setProgress(jobId, "Planning the design");
    if (!roomProgram && roomAnalysis) {
      roomProgram = await generateRoomProgram(
        roomAnalysis,
        job.roomType,
        job.styleId ?? undefined,
        job.moodId ?? DEFAULT_MOOD_ID,
        roomDimensions,
        log,
        predictionContext,
      );
      await db.update(restyleJobsTable).set({
        roomProgram,
        updatedAt: new Date(),
      }).where(eq(restyleJobsTable.id, jobId));
    }

    let candidateSnapshot = storedSnapshot;
    if (!candidateSnapshot) {
      products = await enrichCatalogCandidatesForProgram(roomProgram, products, log);
      candidateSnapshot = {
        ...buildFurnishingCandidateSnapshot(job.roomType, products, roomDimensions, roomProgram),
        roomAnalysis,
        roomProgram,
      };
      log.info({
        candidateCatalogOpportunities:
          candidateSnapshot.roleSelectionDiagnostics?.candidateCatalogOpportunities ?? [],
        rolesSentToCatalogMatching:
          candidateSnapshot.roleSelectionDiagnostics?.rolesSentToCatalogMatching ?? [],
        rolesSkippedBecauseFunctionExists:
          candidateSnapshot.roleSelectionDiagnostics?.rolesSkippedBecauseFunctionExists ?? [],
        catalogCandidatesByRole: candidateSnapshot.castingDiagnostics ?? [],
      }, "Completed catalog opportunity casting diagnostics");
      products = candidateSnapshot.initialProductIds.flatMap((id) =>
        candidateSnapshot!.requirements
          .flatMap((requirement) => requirement.alternatives)
          .find((item) => item.id === id) ?? [],
      );
      await db.update(restyleJobsTable).set({
        products,
        candidateSnapshot,
        roomAnalysis,
        roomProgram,
        updatedAt: new Date(),
      }).where(eq(restyleJobsTable.id, jobId));
    }

    await setProgress(jobId, "Planning furniture layout");
    const hasCompleteMeasurements = Boolean(
      roomDimensions?.widthFt && roomDimensions.lengthFt && roomDimensions.ceilingHeightFt,
    );
    const recovered = hasCompleteMeasurements && storedPlan?.version === 2
      ? (() => {
          const layoutPlan = validateRoomLayoutPlan(job.layoutPlan, products, roomDimensions);
          return {
            layoutPlan,
            layoutOutcome: layoutPlan,
            products,
            attempts: Array.isArray(job.attemptLog) ? job.attemptLog : [],
            plannerProvider: (
              job.plannerProvider === "scout" || job.plannerProvider === "managed"
                ? job.plannerProvider
                : "none"
            ) as PlannerProvider,
            plannerFallbackUsed: Boolean(job.plannerFallbackUsed),
          };
        })()
      : await planCatalogSnapshotWithRecovery(
          sourceUrl, job.roomType, candidateSnapshot, roomDimensions, log,
          async (attemptLog) => {
            await db.update(restyleJobsTable).set({ attemptLog, updatedAt: new Date() }).where(eq(restyleJobsTable.id, jobId));
          },
        roomAnalysis,
        predictionContext,
        );
    const layoutPlan = recovered.layoutPlan;
    const layoutOutcome = recovered.layoutOutcome;
    products = planRoomFurnishings(job.roomType, recovered.products, roomDimensions, roomProgram ?? undefined).items;
    const placedProductIds = layoutPlan
      ? new Set(layoutPlan.placements.map((placement) => placement.productId))
      : null;
    const finalRenderProducts = placedProductIds
      ? products.filter((product) =>
          product.isPlaceholder || (Boolean(product.id) && placedProductIds.has(product.id!)))
      : products;
    let compositionResult: RoomCompositionPlannerResult | null = null;
    if (layoutPlan && roomAnalysis) {
      const compositionProducts = finalRenderProducts.filter(
        (product) => !product.isPlaceholder && Boolean(product.id),
      );
      const requirements = buildCompositionRequirements(layoutPlan, compositionProducts);
      const preservationRequirements = buildPreservationRequirements(roomAnalysis);
      const compositionInput = {
        roomAnalysis,
        layoutPlan,
        selectedProducts: compositionProducts,
        roomProgram,
        roomType: job.roomType,
        styleId: job.styleId ?? undefined,
        requirements,
        preservationRequirements,
      };
      await setProgress(jobId, "Planning room composition");
      if (job.compositionPlan && typeof job.compositionPlan === "object") {
        compositionResult = {
          plan: validateRoomCompositionPlan(job.compositionPlan, compositionInput),
          plannerProvider:
            (job.compositionPlannerProvider === "scout" ||
              job.compositionPlannerProvider === "managed"
              ? job.compositionPlannerProvider
              : "managed") as CompositionPlannerProvider,
          plannerFallbackUsed: Boolean(job.compositionPlannerFallbackUsed),
        };
      } else {
        compositionResult = await planRoomComposition(compositionInput, log, predictionContext);
      }
    }
    const imageRoleManifest = buildImageRoleManifest(finalRenderProducts);
    const prompt = buildRestylePrompt(
      job.styleId ?? undefined,
      job.roomType,
      roomDimensions,
      products,
      roomProgram?.moodId ?? job.moodId ?? DEFAULT_MOOD_ID,
      roomAnalysis,
      roomProgram,
      layoutPlan,
      imageRoleManifest,
      compositionResult?.plan,
    );
    await db
      .update(restyleJobsTable)
      .set({
        ...(layoutOutcome ? { layoutPlan: layoutOutcome } : {}),
        products,
        candidateSnapshot,
        roomAnalysis,
        roomProgram,
        attemptLog: recovered.attempts,
        ...buildRestyleJobPlannerCheckpoint(recovered),
        ...(compositionResult
          ? {
              compositionPlan: compositionResult.plan,
              compositionPlannerProvider: compositionResult.plannerProvider,
              compositionPlannerFallbackUsed: compositionResult.plannerFallbackUsed,
            }
          : {}),
        prompt,
        progress: "Layout validated",
        updatedAt: new Date(),
      })
      .where(eq(restyleJobsTable.id, jobId));
    const diagnostics = buildDurableRedesignDiagnostics(
      roomAnalysis,
      roomProgram,
      products,
      candidateSnapshot,
      layoutOutcome,
    );
    log.info({
      jobId,
      plannerProvider: recovered.plannerProvider,
      plannerFallbackUsed: recovered.plannerFallbackUsed,
      ...(compositionResult ? compositionLogSummary(compositionResult) : {}),
      usedProducts: selectShoppableCatalogItems(products).map((item) => ({
        id: item.id, name: item.name, category: normalizedCatalogRequiredRole(item),
      })),
      imageRoleManifest: imageRoleManifest.map((entry) => ({
        imageNumber: entry.imageNumber,
        productId: entry.productId,
        productName: entry.productName,
        requiredRole: entry.requiredRole,
        referencePurpose: entry.referencePurpose,
        referenceAngle: entry.referenceAngle,
        catalogImageIndex: entry.catalogImageIndex,
      })),
      fillerCategories: products.filter((item) => item.isPlaceholder).map((item) => item.requiredCategory),
      roomAnalysis,
      roomProgram,
      ...diagnostics,
    }, "Starting durable room redesign");
    const plannerPredictions = await predictionContext.store!.load();
    log.info({
      jobId,
      totalScoutPredictions: plannerPredictions.length,
      predictions: plannerPredictionSummary(plannerPredictions),
    }, "Scout planner prediction summary");

    const { buffer: generatedBuffer, graded, structuralGrade } = await callInteriorDesign(sourceUrl, prompt, log, {
      products,
      candidateCount: 2,
      imageRoleManifest,
      styleId: job.styleId ?? undefined,
      roomType: job.roomType,
      roomProgram,
      roomAnalysis,
      ...(layoutPlan ? { layoutPlan: layoutPlan as RoomLayoutPlan } : {}),
      onProgress: (progress) => setProgress(jobId, progress),
    });
    const quality = await validateGeneratedImage(generatedBuffer);
    log.info({ jobId, quality }, "Generated redesign passed deterministic image-quality checks");
    const buffer = await applyRedesignWatermark(generatedBuffer);

    await setProgress(jobId, "Saving your redesign");
    // Reserve the output key before upload. If the process stops after the
    // object write, startup recovery can find this checkpoint, verify the
    // object, and complete the review gate without repeating a paid edit.
    const outputObjectId = randomUUID();
    const outputStorageKey = `/objects/uploads/${outputObjectId}`;
    const thumbnailObjectId = randomUUID();
    const outputThumbnailStorageKey = `/objects/uploads/${thumbnailObjectId}`;
    const gradingCheckpoint = buildRestyleJobGradingCheckpoint(graded, structuralGrade);
    const gradingStatus = gradingCheckpoint.gradingStatus;
    await db
      .update(restyleJobsTable)
      .set({
        progress: "Saving your redesign",
        outputStorageKey,
        outputThumbnailStorageKey,
        ...gradingCheckpoint,
        updatedAt: new Date(),
      })
      .where(eq(restyleJobsTable.id, jobId));
    await objectStorageService.uploadBuffer(buffer, "image/png", outputObjectId);
    const thumbnail = await sharp(buffer)
      .resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toBuffer();
    await objectStorageService.uploadBuffer(thumbnail, "image/webp", thumbnailObjectId);

    const presence = await verifyProductPresence(
      buffer,
      selectShoppableCatalogItems(products),
      log,
    );
    // Preserve layout-planning attempts and persist only compact, URL-free
    // presence verdicts for durable guest-job diagnostics.
    await db.update(restyleJobsTable).set({
      attemptLog: [...recovered.attempts, {
        type: "product-presence-verification",
        outcome: presence.outcome,
        results: presence.findings.map(({ productId, present, confidence }) => ({
          productId, present, confidence,
        })),
      }],
      updatedAt: new Date(),
    }).where(eq(restyleJobsTable.id, jobId));
    try {
      await recordGeneratedImageProducts(
        outputStorageKey,
        selectShoppableCatalogItems(products),
        products,
        Object.fromEntries(
          (structuralGrade?.catalog_product_fidelity_details ?? [])
            .map((finding) => [finding.product_id, finding]),
        ),
        imageRoleManifest,
      );
    } catch (err) {
      log.info({ err, outputStorageKey }, "Could not record generated-image products");
    }

    await setProgress(jobId, "Finalizing redesign");
    await ensureReviewRecord(outputStorageKey, gradingStatus);

    await db
      .update(restyleJobsTable)
      .set({
        status: "completed",
        progress: "Redesign complete",
        outputStorageKey,
        ...gradingCheckpoint,
        updatedAt: new Date(),
      })
      .where(eq(restyleJobsTable.id, jobId));
    log.info({ jobId, outputStorageKey }, "Durable room redesign complete");
  } catch (err) {
    const errorMessage = err instanceof ProviderError || err instanceof ImageQualityError || err instanceof RoomLayoutPlanningError
      ? err.userMessage
      : "Restyle failed — please try again.";
    log.info({ err, jobId }, "Durable room redesign failed");
    try {
      await db
        .update(restyleJobsTable)
        .set({
          status: "failed",
          progress: "Couldn’t complete redesign",
          errorMessage,
          ...(err instanceof RoomLayoutPlanningError
            ? {
                layoutPlan: { planningError: err.planningError },
                ...(err instanceof CatalogExhaustedError ? { attemptLog: err.attempts } : {}),
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(restyleJobsTable.id, jobId));
    } catch (updateError) {
      log.info({ err: updateError, jobId }, "Could not record durable redesign failure");
    }
  }
}

/** Resume rows that were accepted just before a server restart. */
export async function resumeRestyleJobs(log: PipelineLogger): Promise<void> {
  try {
    // Planning predictions are durable and can resume by prediction ID. Image
    // generation is not yet resumable, so only pre-composition jobs are requeued.
    const runningJobs = await db
      .select()
      .from(restyleJobsTable)
      .where(and(
        eq(restyleJobsTable.status, "running"),
        eq(restyleJobsTable.pipelineVersion, "v1"),
      ));
    for (const job of runningJobs) {
      const resumablePlanningJob =
        !job.outputStorageKey &&
        !job.compositionPlan &&
        asPlannerPredictions(job.plannerPredictions).some((prediction) =>
          prediction.status === "starting" || prediction.status === "processing",
        );
      if (resumablePlanningJob) {
        await db
          .update(restyleJobsTable)
          .set({ status: "queued", progress: "Resuming planning", updatedAt: new Date() })
          .where(eq(restyleJobsTable.id, job.id));
        startRestyleJob(job.id, log);
        continue;
      }
      let completed = false;
      if (job.outputStorageKey) {
        try {
          // A storage object is the durable checkpoint. The metadata insert is
          // idempotent, so recovery safely repairs a crash between upload and
          // record creation without ever starting the provider again.
          const file = await objectStorageService.getObjectEntityFile(job.outputStorageKey);
          const [buffer] = await file.download();
          await validateGeneratedImage(buffer);
          if (!job.outputThumbnailStorageKey) {
            const thumbnailObjectId = randomUUID();
            const thumbnail = await sharp(buffer)
              .resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
              .webp({ quality: 82, effort: 4 })
              .toBuffer();
            await objectStorageService.uploadBuffer(thumbnail, "image/webp", thumbnailObjectId);
            await db
              .update(restyleJobsTable)
              .set({
                outputThumbnailStorageKey: `/objects/uploads/${thumbnailObjectId}`,
                updatedAt: new Date(),
              })
              .where(eq(restyleJobsTable.id, job.id));
          }
          await ensureReviewRecord(job.outputStorageKey, job.gradingStatus);
          completed = true;
        } catch (err) {
          log.info({ err, jobId: job.id, outputStorageKey: job.outputStorageKey },
            "Could not recover durable redesign output checkpoint");
        }
      }
      await db
        .update(restyleJobsTable)
        .set(completed
          ? { status: "completed", progress: "Redesign complete", updatedAt: new Date() }
          : {
              status: "failed",
              progress: "Couldn’t complete redesign",
              errorMessage: "The redesign was interrupted while the server restarted. Please try again.",
              updatedAt: new Date(),
            })
        .where(eq(restyleJobsTable.id, job.id));
    }

    const jobs = await db
      .select({ id: restyleJobsTable.id })
      .from(restyleJobsTable)
      .where(and(
        eq(restyleJobsTable.status, "queued"),
        eq(restyleJobsTable.pipelineVersion, "v1"),
      ));
    for (const job of jobs) startRestyleJob(job.id, log);
  } catch (err) {
    log.info({ err }, "Could not resume queued room redesigns");
  }
}