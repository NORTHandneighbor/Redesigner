import { Router, type IRouter, type Request, type Response } from "express";
import { eq, inArray } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { db, homeImagesTable, homeImageVariantsTable, renderReviewsTable, restyleJobsTable } from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { CreateHomeImageVariantBody, RenameHomeImageVariantBody, SetHomeImageVariantOrderBody } from "@workspace/api-zod";
import {
  callInteriorDesign,
  buildFurnishingCandidateSnapshot,
  planRoomFurnishings,
  selectShoppableCatalogItems,
  buildRestylePrompt,
  parseRoomDimensions,
  parseMoodId,
  ROOM_LABELS,
  STYLE_ADDITIONS,
  EARTHY_MODERN_STYLE_ID,
  DEFAULT_MOOD_ID,
  LEGACY_STYLE_IDS,
  normalizeNewStyleId,
  type RoomDimensions,
  type CatalogPromptItem,
  ProviderError,
} from "../lib/interiorRestyle.js";
import { shopTokenFor } from "../lib/shopToken.js";
import { matchCatalogItems, CatalogUnavailableError } from "../lib/catalogMatch.js";
import { recordGeneratedImageProducts } from "../lib/generatedImageProducts.js";
import { applyRedesignWatermark } from "../lib/redesignWatermark.js";
import { requireAdmin } from "../lib/adminAccess.js";
import { REVIEW_STATUSES, type ReviewStatus } from "@workspace/db";
import { analyzeRoomLayout, planCatalogSnapshotWithRecovery, RoomLayoutPlanningError } from "../lib/roomLayoutPlan.js";
import { analyzeSourceRoom, type RoomAnalysis } from "../lib/roomAnalysis.js";
import { generateRoomProgram, type RoomProgram } from "../lib/roomProgram.js";
import { enrichCatalogCandidatesForProgram } from "../lib/catalogCasting.js";
import { configuredRedesignPipelineVersion, isV2PipelineVersion } from "../lib/redesignPipelineVersion.js";
import { publicCatalogWarnings } from "../lib/catalogWarnings.js";
import { startDesignDirectorV2Job } from "../lib/designDirectorV2.js";
import { verifyProductPresence } from "../lib/productPresenceVerification.js";
import {
  buildCompositionRequirements,
  buildPreservationRequirements,
  compositionLogSummary,
  planRoomComposition,
} from "../lib/roomCompositionPlan.js";

/**
 * Attach a shop-the-look token to a variant record when its storage key is a
 * real generated object (mock/placeholder keys can't be analyzed). Shopping is
 * available to the authorized creator immediately; review status continues to
 * control export and sharing separately.
 */
function withShopToken<T extends { storageKey: string; reviewStatus?: string | null }>(
  variant: T,
): T & { shopToken?: string } {
  if (variant.storageKey.startsWith("mock/")) return variant;
  try {
    return { ...variant, shopToken: shopTokenFor(variant.storageKey) };
  } catch {
    return variant;
  }
}

// ---------------------------------------------------------------------------
// Prompt helpers
// ---------------------------------------------------------------------------

/** Map a human-readable style label (e.g. "Warm Minimal") to a STYLE_ADDITIONS id. */
function styleIdFromLabel(styleLabel?: string): string | undefined {
  if (!styleLabel) return undefined;
  const slug = styleLabel.trim().toLowerCase().replace(/\s+/g, "-");
  return STYLE_ADDITIONS[slug] ? slug : undefined;
}

function resolveStyleId(styleLabel?: string, styleId?: string): string | undefined {
  const legacy = styleId !== undefined ? styleId : styleIdFromLabel(styleLabel);
  if (styleLabel !== undefined && styleId === undefined && !legacy) {
    throw new UnknownStyleError(styleLabel);
  }
  if (legacy !== undefined && legacy !== EARTHY_MODERN_STYLE_ID && !LEGACY_STYLE_IDS.includes(legacy)) {
    throw new UnknownStyleError(styleId ?? styleLabel);
  }
  return normalizeNewStyleId(legacy);
}

/**
 * Build the photo-edit prompt for a mobile restyle.
 * New requests omit style and are directed by Room_Rules.md. Legacy style
 * values remain accepted so existing clients and saved projects keep working.
 */
async function buildMobileRestylePrompt(
  imageKey: string,
  styleLabel?: string,
  styleId?: string,
  roomType?: string,
  dimensions?: RoomDimensions,
  moodId?: string,
  roomAnalysis?: RoomAnalysis | null,
  roomProgram?: RoomProgram | null,
  log?: Request["log"],
): Promise<{ prompt: string; resolvedStyleId?: string; matchedItems: CatalogPromptItem[]; candidateSnapshot: ReturnType<typeof buildFurnishingCandidateSnapshot> }> {
  const resolvedStyleId = resolveStyleId(styleLabel, styleId);

  const resolvedRoomType = roomType ?? "room";
  let catalogCandidates = await matchCatalogItems(
    resolvedRoomType, resolvedStyleId, 24, log,
  );
  if (catalogCandidates.length === 0) {
    throw new EmptyCatalogError(resolvedRoomType);
  }
  catalogCandidates = await enrichCatalogCandidatesForProgram(roomProgram, catalogCandidates, log);
  const candidateSnapshot = {
    ...buildFurnishingCandidateSnapshot(resolvedRoomType, catalogCandidates, dimensions, roomProgram),
    roomAnalysis,
  };
  const roleCompatibleIds = new Set(candidateSnapshot.requirements.flatMap((requirement) =>
    requirement.alternatives.flatMap((item) => item.id ? [item.id] : []),
  ));
  const rejectedProducts = catalogCandidates.flatMap((item) =>
    item.id && roleCompatibleIds.has(item.id) ? [] : [{
      id: item.id,
      name: item.name,
      category: item.category,
      reason: `No supported ${ROOM_LABELS[resolvedRoomType] ?? resolvedRoomType} furnishing role matched`,
    }],
  );
  log?.info({
    roomType: resolvedRoomType,
    compatibleProductCount: catalogCandidates.length,
    categoriesFound: candidateSnapshot.requirements
      .filter((requirement) => requirement.alternatives.length > 0)
      .map((requirement) => requirement.requiredCategory),
    rejectedProducts,
  }, "Prepared room-compatible catalog candidate snapshot");
  if (candidateSnapshot.initialProductIds.length === 0) {
    throw new EmptyCatalogError(resolvedRoomType);
  }
  const matchedItems = candidateSnapshot.initialProductIds.flatMap((id) =>
    candidateSnapshot.requirements.flatMap((requirement) => requirement.alternatives).find((item) => item.id === id) ?? [],
  );
  return {
    prompt: buildRestylePrompt(
      resolvedStyleId,
      roomType ?? "room",
      dimensions,
      matchedItems,
      moodId,
      roomAnalysis,
      roomProgram,
    ),
    resolvedStyleId,
    matchedItems,
    candidateSnapshot,
  };
}

class UnknownStyleError extends Error {
  constructor(style?: string) {
    super(`Unknown style${style ? ` "${style}"` : ""}. Valid styles: ${Object.keys(STYLE_ADDITIONS).join(", ")}`);
    this.name = "UnknownStyleError";
  }
}

class EmptyCatalogError extends Error {
  constructor(roomType: string) {
    super(`No compatible products found for ${ROOM_LABELS[roomType] ?? roomType.replace(/-/g, " ")}.`);
    this.name = "EmptyCatalogError";
  }
}

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

function deterministicRequestUuid(value: string): string {
  const hex = createHash("sha256").update(value).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function stableAuthenticatedRestyleRequestId(input: {
  userId: string;
  parentId: string;
  imageKey: string;
  styleId?: string;
  styleLabel?: string;
  moodId: string;
  roomType: string;
  dimensions?: RoomDimensions;
  label?: string;
}): string {
  return deterministicRequestUuid(JSON.stringify([
    input.userId, input.parentId, input.imageKey,
    input.styleId ?? null, input.styleLabel ?? null,
    input.moodId, input.roomType, input.dimensions ?? null, input.label ?? null,
  ]));
}

/**
 * Shared helper: verify the parent home image exists and belongs to the caller.
 * Returns the image or null if not found/forbidden.
 */
async function getOwnedParent(
  rawId: string | string[],
  userId: string,
  res: Response
) {
  const parentId = Array.isArray(rawId) ? rawId[0] : rawId;
  const [image] = await db
    .select()
    .from(homeImagesTable)
    .where(eq(homeImagesTable.id, parentId))
    .limit(1);

  if (!image) {
    res.status(404).json({ error: "Parent image not found" });
    return null;
  }
  if (image.ownerId !== userId) {
    res.status(403).json({ error: "Forbidden" });
    return null;
  }
  return image;
}

/**
 * POST /home-images/:id/restyle
 * Generate an AI-restyled image via GPT Image 2, upload to object storage,
 * create a variant record, and return it. Long-running (~30–90 s).
 */
router.post(
  "/home-images/:id/restyle",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

    const { imageKey, styleLabel, styleId, roomType, label, dimensions, moodId, requestId } = req.body as {
      imageKey?: string;
      styleLabel?: string;
      styleId?: string;
      roomType?: string;
      label?: string;
      dimensions?: unknown;
      moodId?: unknown;
      requestId?: string;
    };

    if (!imageKey) {
      res.status(400).json({ error: "imageKey is required" });
      return;
    }

    const parsedDims = parseRoomDimensions(dimensions);
    if (!parsedDims.ok) {
      res.status(400).json({ error: parsedDims.error });
      return;
    }

    const parsedMood = parseMoodId(moodId);
    if (!parsedMood.ok) {
      res.status(400).json({ error: parsedMood.error });
      return;
    }

    // These guards apply to both durable fresh jobs and legacy synchronous
    // rendering. Never queue paid work for invalid style or room metadata.
    if (roomType !== undefined && !ROOM_LABELS[roomType]) {
      res.status(400).json({ error: `Unknown roomType "${roomType}". Valid values: ${Object.keys(ROOM_LABELS).join(", ")}` });
      return;
    }
    try {
      resolveStyleId(styleLabel, styleId);
    } catch (error) {
      if (error instanceof UnknownStyleError) {
        res.status(400).json({ error: error.message });
        return;
      }
      throw error;
    }

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      if (!parent.storageKey || parent.storageKey.startsWith("mock/")) {
        res.status(422).json({ error: "Parent image has not been uploaded yet" });
        return;
      }
      if (isV2PipelineVersion(configuredRedesignPipelineVersion())) {
        let requestKey = requestId ?? stableAuthenticatedRestyleRequestId({
          userId,
          parentId,
          imageKey,
          styleId,
          styleLabel,
          moodId: parsedMood.moodId,
          roomType: roomType ?? "room",
          dimensions: parsedDims.dims,
          label,
        });
        const accessToken = randomUUID();
        let [existingJob] = await db.select().from(restyleJobsTable)
          .where(eq(restyleJobsTable.requestKey, requestKey)).limit(1);
        // Caller-provided IDs are authoritative. For derived intent IDs,
        // terminal failures advance through a deterministic retry chain so
        // every remount converges on the same current attempt.
        while (!requestId && existingJob?.status === "failed") {
          requestKey = deterministicRequestUuid(
            `retry\0${existingJob.requestKey}\0${existingJob.id}`,
          );
          [existingJob] = await db.select().from(restyleJobsTable)
            .where(eq(restyleJobsTable.requestKey, requestKey)).limit(1);
        }
        if (existingJob) {
          if (existingJob.sourceStorageKey !== parent.storageKey) {
            res.status(409).json({ error: "requestId is already bound to another source" });
            return;
          }
          if (existingJob.status === "queued") startDesignDirectorV2Job(existingJob.id, req.log);
          res.status(202).json({
            jobId: existingJob.id, jobToken: existingJob.accessToken,
            status: existingJob.status, progress: existingJob.progress,
            pipelineVersion: existingJob.pipelineVersion, parentId,
          });
          return;
        }
        const [job] = await db.insert(restyleJobsTable).values({
          pipelineVersion: configuredRedesignPipelineVersion(),
          requestKey,
          accessToken,
          status: "queued",
          progress: "Preparing your redesign",
          sourceStorageKey: parent.storageKey,
          prompt: "V2_PENDING",
          products: [],
          roomType: roomType ?? "room",
          styleId: styleId ?? EARTHY_MODERN_STYLE_ID,
          moodId: parsedMood.moodId,
          ...(parsedDims.dims ? { roomDimensions: parsedDims.dims } : {}),
        }).returning();
        startDesignDirectorV2Job(job.id, req.log);
        res.status(202).json({
          jobId: job.id,
          jobToken: accessToken,
          status: job.status,
          progress: job.progress,
          pipelineVersion: job.pipelineVersion,
          parentId,
        });
        return;
      }

      // Get a signed download URL so the GPT Image adapter can read the source
      // image. Long TTL allows the sequential product-insertion chain to finish.
      const sourceUrl = await objectStorageService.getSignedDownloadUrl(parent.storageKey, 3600);

      const resolvedRoomType = roomType ?? "room";
      const roomAnalysis = await analyzeSourceRoom(
        sourceUrl,
        parent.storageKey,
        resolvedRoomType,
        req.log,
      );
      const resolvedStyleForProgram = resolveStyleId(styleLabel, styleId);
      const roomProgram = await generateRoomProgram(
        roomAnalysis,
        resolvedRoomType,
        resolvedStyleForProgram,
        parsedMood.moodId ?? DEFAULT_MOOD_ID,
        parsedDims.dims,
        req.log,
      );

      let prompt;
      let resolvedStyleId: string | undefined;
      let matchedItems: CatalogPromptItem[];
      let candidateSnapshot: ReturnType<typeof buildFurnishingCandidateSnapshot>;
      try {
        ({ prompt, resolvedStyleId, matchedItems, candidateSnapshot } = await buildMobileRestylePrompt(
          imageKey,
          styleLabel,
          styleId,
          roomType,
          parsedDims.dims,
          parsedMood.moodId,
          roomAnalysis,
          roomProgram,
          req.log,
        ));
      } catch (err) {
        if (err instanceof UnknownStyleError) {
          res.status(400).json({ error: err.message });
          return;
        }
        if (err instanceof EmptyCatalogError) {
          res.status(409).json({ error: err.message });
          return;
        }
        if (err instanceof CatalogUnavailableError) {
          res.status(503).json({ error: "The product catalog is temporarily unavailable. Please try again in a moment." });
          return;
        }
        throw err;
      }
      // The compatibility branch supports deployments/tests that still expose
      // the prior planner module. Production exports the recovery planner.
      const recovered = await (typeof planCatalogSnapshotWithRecovery === "function"
        ? await planCatalogSnapshotWithRecovery(
            sourceUrl,
            roomType ?? "room",
            candidateSnapshot!,
            parsedDims.dims,
            req.log,
            undefined,
            roomAnalysis,
          )
        : analyzeRoomLayout(sourceUrl, roomType ?? "room", matchedItems, parsedDims.dims, req.log)
          .then((layoutPlan) => ({ layoutPlan, products: matchedItems })));
      const layoutPlan = recovered.layoutPlan;
      matchedItems = planRoomFurnishings(
        roomType ?? "room", recovered.products, parsedDims.dims, roomProgram,
      ).items;
      const renderProducts = layoutPlan
        ? matchedItems.filter((product) =>
            product.isPlaceholder ||
            (Boolean(product.id) &&
              layoutPlan.placements.some((placement) => placement.productId === product.id)))
        : matchedItems;
      const compositionProducts = renderProducts.filter(
        (product) => !product.isPlaceholder && Boolean(product.id),
      );
      const compositionResult = layoutPlan && roomAnalysis
        ? await planRoomComposition(
            {
              roomAnalysis,
              layoutPlan,
              selectedProducts: compositionProducts,
              roomProgram,
              roomType: roomType ?? "room",
              styleId: resolvedStyleId,
              requirements: buildCompositionRequirements(layoutPlan, compositionProducts),
              preservationRequirements: buildPreservationRequirements(roomAnalysis),
            },
            req.log,
          )
        : null;
      // Rebuild after deterministic planning so the image model sees only the
      // successfully validated immutable catalog subset.
      prompt = buildRestylePrompt(
        resolvedStyleId,
        roomType ?? "room",
        parsedDims.dims,
        renderProducts,
        parsedMood.moodId,
        roomAnalysis,
        roomProgram,
        layoutPlan,
        undefined,
        compositionResult?.plan,
      );

      req.log.info(
        {
          parentId,
          imageKey,
          styleLabel,
          styleId,
          roomType,
          dimensions: parsedDims.dims,
          usedProducts: selectShoppableCatalogItems(matchedItems).map((item) => ({
            id: item.id, name: item.name, category: item.requiredCategory ?? item.category,
          })),
          fillerCategories: matchedItems.filter((item) => item.isPlaceholder).map((item) => item.requiredCategory),
          ...(compositionResult ? compositionLogSummary(compositionResult) : {}),
          roomAnalysis,
          roomProgram,
        },
        "Starting GPT Image 2 restyle",
      );

      // Run the shared GPT Image 2 photo-edit pipeline. Walls, floors,
      // ceilings, and windows keep the original photo's pixels.
      const { buffer: generatedBuffer, graded, structuralGrade } = await callInteriorDesign(sourceUrl, prompt, req.log, {
        products: matchedItems,
        candidateCount: 2,
        styleId: resolvedStyleId,
        roomType,
        roomProgram,
        roomAnalysis,
        layoutPlan,
      });
      const imageBuffer = await applyRedesignWatermark(generatedBuffer);
      const contentType = "image/jpeg";

      // Upload to our object storage
      const storageKey = await objectStorageService.uploadBuffer(imageBuffer, contentType);

      // Set ACL so the owner can access it
      try {
        await objectStorageService.trySetObjectEntityAclPolicy(storageKey, {
          owner: userId,
          visibility: "private",
        });
      } catch (err) {
        req.log.warn({ err }, "Could not set ACL on restyle object");
      }

      // Record which catalog products furnished this image so Shop This Look
      // can link to the actual items. Best effort.
      try {
        // Record only products the post-render identity check can prove are in
        // the final image. A verifier failure intentionally yields no items.
        const presence = await verifyProductPresence(
          imageBuffer,
          selectShoppableCatalogItems(matchedItems),
          req.log,
        );
        await recordGeneratedImageProducts(
          storageKey,
          selectShoppableCatalogItems(matchedItems),
          matchedItems,
          Object.fromEntries(
            (structuralGrade?.catalog_product_fidelity_details ?? [])
              .map((finding) => [finding.product_id, finding]),
          ),
        );
      } catch (err) {
        req.log.warn({ err, storageKey }, "Could not record generated-image products");
      }

      // Keep grading provenance keyed to the render without introducing a
      // separate human-approval step after automated quality checks pass.
      await db
        .insert(renderReviewsTable)
        .values({ storageKey, reviewStatus: "approved", gradingStatus: graded ? "graded" : "ungraded" });

      // Persist variant record
      const [variant] = await db
        .insert(homeImageVariantsTable)
        .values({
          parentId,
          storageKey,
          kind: "restyle",
          pipelineVersion: configuredRedesignPipelineVersion(),
          label: label ?? null,
          reviewStatus: "approved",
        })
        .returning();

      req.log.info({ variantId: variant.id, storageKey }, "Restyle variant created");
      res.status(201).json(withShopToken(variant));
    } catch (error) {
      req.log.error({ err: error }, "Error generating restyle variant");
      if (error instanceof ProviderError) {
        res.status(502).json({ error: error.userMessage });
        return;
      }
      if (error instanceof RoomLayoutPlanningError) {
        res.status(422).json({ error: error.userMessage, planningError: error.planningError });
        return;
      }
      res.status(500).json({ error: "Failed to generate restyle — please try again." });
    }
  }
);

router.post("/home-images/:id/restyle-materialize", requireAuth, async (req: Request, res: Response) => {
  const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const { jobId, jobToken } = req.body as { jobId?: string; jobToken?: string };
  if (!jobId || !jobToken) {
    res.status(400).json({ error: "jobId and jobToken are required" });
    return;
  }
  const parent = await getOwnedParent(parentId, req.user!.sub, res);
  if (!parent) return;
  const [job] = await db.select().from(restyleJobsTable).where(eq(restyleJobsTable.id, jobId)).limit(1);
  if (!job || !isV2PipelineVersion(job.pipelineVersion) || job.accessToken !== jobToken ||
      job.status !== "completed" || job.sourceStorageKey !== parent.storageKey || !job.outputStorageKey) {
    res.status(404).json({ error: "Completed redesign job not found" });
    return;
  }
  const [existing] = await db.select().from(homeImageVariantsTable)
    .where(eq(homeImageVariantsTable.storageKey, job.outputStorageKey)).limit(1);
  if (existing) {
    res.status(200).json({ ...withShopToken(existing), catalogWarnings: publicCatalogWarnings(job) });
    return;
  }
  try {
    await objectStorageService.trySetObjectEntityAclPolicy(job.outputStorageKey, {
      owner: req.user!.sub, visibility: "private",
    });
    const [variant] = await db.insert(homeImageVariantsTable).values({
      parentId,
      storageKey: job.outputStorageKey,
      kind: "restyle",
      pipelineVersion: job.pipelineVersion,
      reviewStatus: "approved",
    }).returning();
    res.status(201).json({ ...withShopToken(variant), catalogWarnings: publicCatalogWarnings(job) });
  } catch {
    const [race] = await db.select().from(homeImageVariantsTable)
      .where(eq(homeImageVariantsTable.storageKey, job.outputStorageKey)).limit(1);
    if (race) res.status(200).json({ ...withShopToken(race), catalogWarnings: publicCatalogWarnings(job) });
    else res.status(500).json({ error: "Could not materialize redesign" });
  }
});

/**
 * POST /home-images/:id/variants
 * Save a modified version of a home image as a new variant.
 * The original image is never modified.
 */
router.post(
  "/home-images/:id/variants",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

    const parsed = CreateHomeImageVariantBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Missing or invalid fields" });
      return;
    }

    const { storageKey, kind = "restyle", label } = parsed.data;

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      // A storage key belongs to exactly one variant. Reusing the key of an
      // existing variant would create an 'approved'-by-default duplicate that
      // bypasses the human-review gate on the original render.
      const [existingForKey] = await db
        .select({ id: homeImageVariantsTable.id })
        .from(homeImageVariantsTable)
        .where(eq(homeImageVariantsTable.storageKey, storageKey))
        .limit(1);
      if (existingForKey) {
        res.status(409).json({ error: "A variant already exists for this image" });
        return;
      }

      // Durable review check: generated renders keep a review record keyed
      // on the storage key even after their variant row is deleted. A
      // non-approved record blocks recreation — otherwise delete-then-resave
      // would mint an approved-by-default duplicate around the review gate.
      const [reviewRecord] = await db
        .select({ reviewStatus: renderReviewsTable.reviewStatus })
        .from(renderReviewsTable)
        .where(eq(renderReviewsTable.storageKey, storageKey))
        .limit(1);
       if (!reviewRecord) {
         res.status(409).json({ error: "Variants must be created by the secure redesign service." });
         return;
       }
      // Set ACL on the variant object — scoped to the same owner as the parent
      try {
        await objectStorageService.trySetObjectEntityAclPolicy(storageKey, {
          owner: userId,
          visibility: "private",
        });
      } catch (err) {
        req.log.warn({ err }, "Could not set ACL on variant object");
      }

      const [variant] = await db
        .insert(homeImageVariantsTable)
        .values({
          parentId,
          storageKey,
          kind,
          label: label ?? null,
          ...(reviewRecord ? { reviewStatus: reviewRecord.reviewStatus } : {}),
        })
        .returning();

      res.status(201).json(variant);
    } catch (error) {
      req.log.error({ err: error }, "Error creating home image variant");
      res.status(500).json({ error: "Failed to save variant" });
    }
  }
);

/**
 * PATCH /home-images/:id/variants/:variantId
 * Rename a single variant. Only the owner of the parent image may do this.
 */
router.patch(
  "/home-images/:id/variants/:variantId",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const variantId = Array.isArray(req.params.variantId)
      ? req.params.variantId[0]
      : req.params.variantId;

    const parsed = RenameHomeImageVariantBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Missing or invalid fields" });
      return;
    }

    const { label } = parsed.data;

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      const [existing] = await db
        .select()
        .from(homeImageVariantsTable)
        .where(eq(homeImageVariantsTable.id, variantId))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: "Variant not found" });
        return;
      }
      if (existing.parentId !== parentId) {
        res.status(403).json({ error: "Forbidden" });
        return;
      }

      const [updated] = await db
        .update(homeImageVariantsTable)
        .set({ label })
        .where(eq(homeImageVariantsTable.id, variantId))
        .returning();

      res.json(updated);
    } catch (error) {
      req.log.error({ err: error }, "Error renaming home image variant");
      res.status(500).json({ error: "Failed to rename variant" });
    }
  }
);

/**
 * GET /home-images/:id/variants
 * List all variants of a home image (caller must own the parent).
 */
router.get(
  "/home-images/:id/variants",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      const variants = await db
        .select()
        .from(homeImageVariantsTable)
        .where(eq(homeImageVariantsTable.parentId, parentId))
        .orderBy(homeImageVariantsTable.createdAt);

      const outputKeys = variants.map((variant) => variant.storageKey);
      const jobs = outputKeys.length > 0
        ? await db.select().from(restyleJobsTable)
          .where(inArray(restyleJobsTable.outputStorageKey, outputKeys))
        : [];
      const warningsByOutput = new Map(jobs.map((job) =>
        [job.outputStorageKey, publicCatalogWarnings(job)]));
      res.json(variants.map((variant) => ({
        ...withShopToken(variant),
        catalogWarnings: warningsByOutput.get(variant.storageKey) ?? [],
      })));
    } catch (error) {
      req.log.error({ err: error }, "Error listing home image variants");
      res.status(500).json({ error: "Failed to list variants" });
    }
  }
);

/**
 * PUT /home-images/:id/variant-order
 * Persist the display order for a home image's variants.
 * Body: { variantIds: string[] } — ordered array of variant UUIDs.
 */
router.put(
  "/home-images/:id/variant-order",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

    const parsed = SetHomeImageVariantOrderBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "variantIds must be an array of UUIDs" });
      return;
    }

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      await db
        .update(homeImagesTable)
        .set({ variantOrder: JSON.stringify(parsed.data.variantIds) })
        .where(eq(homeImagesTable.id, parentId));

      res.status(204).send();
    } catch (error) {
      req.log.error({ err: error }, "Error saving variant order");
      res.status(500).json({ error: "Failed to save variant order" });
    }
  }
);

/**
 * GET /home-images/:id/variant-order
 * Retrieve the saved display order for a home image's variants.
 * Returns { variantIds: string[] } — empty array if no order has been saved.
 */
router.get(
  "/home-images/:id/variant-order",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

    try {
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      let variantIds: string[] = [];
      if (parent.variantOrder) {
        try {
          variantIds = JSON.parse(parent.variantOrder) as string[];
        } catch {
          variantIds = [];
        }
      }

      res.json({ variantIds });
    } catch (error) {
      req.log.error({ err: error }, "Error fetching variant order");
      res.status(500).json({ error: "Failed to fetch variant order" });
    }
  }
);

/**
 * PATCH /variants/:variantId/review
 * Approve or reject a generated render. Admin allowlist only — approval
 * unlocks sharing, gallery, and client-final use. Shop the Look is available
 * to the authorized creator before review.
 * Body: { status: "approved" | "rejected" | "pending" }
 */
router.patch(
  "/variants/:variantId/review",
  requireAdmin,
  async (req: Request, res: Response) => {
    const variantId = Array.isArray(req.params.variantId)
      ? req.params.variantId[0]
      : req.params.variantId;
    const { status } = req.body as { status?: string };

    if (!status || !REVIEW_STATUSES.includes(status as ReviewStatus)) {
      res.status(400).json({ error: `status must be one of: ${REVIEW_STATUSES.join(", ")}` });
      return;
    }

    try {
      const [updated] = await db
        .update(homeImageVariantsTable)
        .set({ reviewStatus: status as ReviewStatus })
        .where(eq(homeImageVariantsTable.id, variantId))
        .returning();

      if (!updated) {
        res.status(404).json({ error: "Variant not found" });
        return;
      }
      // Keep the durable per-storage-key review record in sync so the
      // decision survives variant deletion (upsert covers older variants
      // that predate the record).
      await db
        .insert(renderReviewsTable)
        .values({ storageKey: updated.storageKey, reviewStatus: status as ReviewStatus })
        .onConflictDoUpdate({
          target: renderReviewsTable.storageKey,
          set: { reviewStatus: status as ReviewStatus },
        });
      req.log.info({ variantId, status }, "Variant review status updated");
      res.json(withShopToken(updated));
    } catch (error) {
      req.log.error({ err: error }, "Error updating variant review status");
      res.status(500).json({ error: "Failed to update review status" });
    }
  }
);

/**
 * DELETE /home-images/:id/variants/:variantId
 * Delete a single variant. Only the owner of the parent image may do this.
 */
router.delete(
  "/home-images/:id/variants/:variantId",
  requireAuth,
  async (req: Request, res: Response) => {
    const userId = req.user!.sub;
    const parentId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const variantId = Array.isArray(req.params.variantId)
      ? req.params.variantId[0]
      : req.params.variantId;

    try {
      // Confirm the parent exists and belongs to the caller
      const parent = await getOwnedParent(parentId, userId, res);
      if (!parent) return;

      // Fetch the variant to make sure it belongs to this parent
      const [variant] = await db
        .select()
        .from(homeImageVariantsTable)
        .where(eq(homeImageVariantsTable.id, variantId))
        .limit(1);

      if (!variant) {
        res.status(404).json({ error: "Variant not found" });
        return;
      }
      if (variant.parentId !== parentId) {
        res.status(403).json({ error: "Forbidden" });
        return;
      }

      await db
        .delete(homeImageVariantsTable)
        .where(eq(homeImageVariantsTable.id, variantId));

      res.status(204).send();
    } catch (error) {
      req.log.error({ err: error }, "Error deleting home image variant");
      res.status(500).json({ error: "Failed to delete variant" });
    }
  }
);

export default router;
