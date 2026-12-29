import { Router, type IRouter, type Request, type Response } from "express";
import multer from "multer";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import sharp from "sharp";
import { shopTokenFor, isValidShopToken, isShopTokenForKey, generateTokenFor, isValidGenerateToken, statusTokenFor, isValidStatusToken } from "../lib/shopToken.js";
import { canAccessObject, ObjectPermission } from "../lib/objectAcl.js";
import { verifyToken } from "../lib/auth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { ProcessImageBody } from "@workspace/api-zod";
import {
  buildRestylePrompt,
  describeDimensions,
  parseRoomDimensions,
  parseMoodId,
  EARTHY_MODERN_STYLE_ID,
  DEFAULT_MOOD_ID,
  LEGACY_STYLE_IDS,
  normalizeNewStyleId,
  loadRoomRulesGuidance,
  ROOM_LABELS,
  buildFurnishingCandidateSnapshot,
  type CatalogPromptItem,
} from "../lib/interiorRestyle.js";
import { editWithGptImage, OpenAiImageError, OPENAI_IMAGE_MODEL } from "../lib/openaiImage.js";
import { matchCatalogItems, CatalogUnavailableError } from "../lib/catalogMatch.js";
import { db, homeImageVariantsTable, renderReviewsTable, restyleJobsTable, REVIEW_STATUSES, type ReviewStatus } from "@workspace/db";
import { and, desc, eq, isNull } from "drizzle-orm";
import { requireAdmin } from "../lib/adminAccess.js";
import { getShopTheLookItems } from "../lib/generatedImageProducts.js";
import { createRateLimiter, createRateLimitMiddleware, sendRateLimited } from "../lib/rateLimit.js";
import { startRestyleJob } from "../lib/restyleJobs.js";
import { startDesignDirectorV2Job } from "../lib/designDirectorV2.js";
import { configuredRedesignPipelineVersion, isV2PipelineVersion } from "../lib/redesignPipelineVersion.js";
import { publicCatalogWarnings } from "../lib/catalogWarnings.js";
import { applyRedesignWatermark } from "../lib/redesignWatermark.js";
import { ImageQualityError, validateGeneratedImage } from "../lib/imageQuality.js";
import { analyzeSourceRoom } from "../lib/roomAnalysis.js";
import { generateRoomProgram, type RoomProgram } from "../lib/roomProgram.js";
import { enrichCatalogCandidatesForProgram } from "../lib/catalogCasting.js";
import { userFacingRestyleFailureReason } from "../lib/userFacingRestyleFailure.js";

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

async function normalizeUploadedRoomPhoto(bytes: Buffer, mime: string): Promise<{ bytes: Buffer; contentType: string }> {
  try {
    const image = sharp(bytes, { failOn: "none", limitInputPixels: 40_000_000 }).rotate();
    const meta = await sharp(bytes, { failOn: "none" }).metadata();
    const heic = /heic|heif/i.test(mime) || meta.format === "heif";
    if (heic || (meta.orientation && meta.orientation !== 1)) {
      return { bytes: await image.jpeg({ quality: 90 }).toBuffer(), contentType: "image/jpeg" };
    }
    return { bytes, contentType: mime || "image/jpeg" };
  } catch {
    throw new Error("This photo could not be read. Please choose a JPEG or PNG from the camera roll.");
  }
}

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

function tokensMatch(expected: string, received: string): boolean {
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** Safe, guest-facing fit status; never expose planner/provider diagnostics. */
function publicLayoutStatus(value: unknown): {
  label: "VERIFIED LAYOUT" | "ESTIMATED LAYOUT";
  verifiedFit: boolean;
  planningStatus?: "unavailable";
} | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const layout = value as Record<string, unknown>;
  if (layout.version === 2 && layout.label === "VERIFIED LAYOUT" && layout.verifiedFit === true) {
    return { label: "VERIFIED LAYOUT", verifiedFit: true };
  }
  if (layout.label === "ESTIMATED LAYOUT" && layout.verifiedFit === false) {
    return {
      label: "ESTIMATED LAYOUT",
      verifiedFit: false,
      ...(layout.kind === "planning-failed" ? { planningStatus: "unavailable" as const } : {}),
    };
  }
  return undefined;
}

function sendExistingRestyleJob(
  res: Response,
  job: { id: string; accessToken: string; status: string; progress: string },
): void {
  res.status(202).json({
    jobId: job.id,
    jobToken: job.accessToken,
    status: job.status,
    progress: job.progress,
  });
}

/** Best-effort bearer-token check — returns the user id or null (no 401). */
function getAuthenticatedUserId(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  try {
    return verifyToken(header.slice(7)).sub ?? null;
  } catch {
    return null;
  }
}


// Rate limits for the public endpoints, keyed by authenticated user id when
// present, otherwise client IP. Guards against anonymous callers running up
// storage (upload) and GPT Image 2 (restyle/process) costs.
const rateLimitKey = (req: Request) => getAuthenticatedUserId(req) ?? req.ip ?? "anonymous";

const uploadRateLimit = createRateLimitMiddleware({
  scope: "upload",
  limit: 10,
  windowMs: 10 * 60_000,
  message: "Upload limit reached — you can upload up to 10 images every 10 minutes. Please try again shortly.",
  keyFor: rateLimitKey,
});

// Generation limiting is checked *inside* the handlers, after validation and
// token authorization, so malformed or unauthorized requests cannot burn a
// victim NAT/IP's quota.
const generationLimiter = createRateLimiter({ scope: "generation", limit: 5, windowMs: 10 * 60_000 });
const GENERATION_LIMIT_MESSAGE =
  "Generation limit reached — you can create up to 5 AI designs every 10 minutes. Please try again shortly.";

/** Returns true when allowed; otherwise sends the 429 and returns false. */
async function checkGenerationLimit(req: Request, res: Response): Promise<boolean> {
  const result = await generationLimiter.check(rateLimitKey(req));
  if (!result.ok) {
    sendRateLimited(res, GENERATION_LIMIT_MESSAGE, result.retryAfterSec);
    return false;
  }
  return true;
}

// multer — keep files in memory, limit to 20 MB
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif", "image/heic-sequence"];
    const name = file.originalname.toLowerCase();
    cb(null, allowed.includes(file.mimetype) || /\.(heic|heif|jpe?g|png|webp)$/.test(name));
  },
});

/**
 * POST /image-gen/restyle
 * Redesign a room photo in one of the six supported interior design styles.
 * Uses a GPT Image 2 instruction-based photo edit so that walls,
 * floors, and windows are pixel-identical to the source.
 */
router.post(
  "/image-gen/restyle",
  async (req: Request, res: Response) => {
    const { storageKey, styleId, roomType, dimensions, sourceToken, moodId, requestId, libraryToken } = req.body as {
      storageKey?: string;
      styleId?: string;
      roomType?: string;
      dimensions?: { widthFt?: number; lengthFt?: number; ceilingHeightFt?: number };
      sourceToken?: string;
      moodId?: unknown;
      requestId?: string;
      libraryToken?: string;
    };

    if (!storageKey || !roomType) {
      res.status(400).json({ error: "storageKey and roomType are required" });
      return;
    }
    if (!requestId || !isUuid(requestId)) {
      res.status(400).json({ error: "requestId must be a UUID" });
      return;
    }
    if (libraryToken !== undefined && (typeof libraryToken !== "string" || !isUuid(libraryToken))) {
      res.status(400).json({ error: "libraryToken must be a UUID" });
      return;
    }

    // A client writes requestId to localStorage before its first POST. If the
    // response is lost, the retry returns this original capability instead of
    // buying another provider chain. Check before source-token expiry and rate
    // limiting, because this path never starts a generation.
    const [existingJob] = await db
      .select({
        id: restyleJobsTable.id,
        pipelineVersion: restyleJobsTable.pipelineVersion,
        accessToken: restyleJobsTable.accessToken,
        status: restyleJobsTable.status,
        progress: restyleJobsTable.progress,
      })
      .from(restyleJobsTable)
      .where(eq(restyleJobsTable.requestKey, requestId))
      .limit(1);
    if (existingJob) {
      sendExistingRestyleJob(res, existingJob);
      if (existingJob.status === "queued") {
        if (isV2PipelineVersion(existingJob.pipelineVersion)) startDesignDirectorV2Job(existingJob.id, req.log);
        else startRestyleJob(existingJob.id, req.log);
      }
      return;
    }

    // Authorization: paid generation requires the expiry-enforced generation
    // token issued by the upload endpoint for this exact uploaded object.
    // /rehydrate can never mint these, so a persisted or leaked token cannot
    // invoke paid generation indefinitely, and arbitrary /objects/ keys
    // (e.g. from presigned account uploads) are rejected outright.
    if (!storageKey.startsWith("/objects/uploads/") || !sourceToken || !isValidGenerateToken(storageKey, sourceToken)) {
      res.status(403).json({ error: "A valid, unexpired sourceToken from the upload endpoint is required. Please re-upload your photo." });
      return;
    }

    if (styleId !== undefined && styleId !== EARTHY_MODERN_STYLE_ID && !LEGACY_STYLE_IDS.includes(styleId)) {
      res.status(400).json({ error: `Unknown styleId "${styleId}". Valid values: ${[EARTHY_MODERN_STYLE_ID, ...LEGACY_STYLE_IDS].join(", ")}` });
      return;
    }
    const normalizedStyleId = normalizeNewStyleId(styleId);

    if (!ROOM_LABELS[roomType]) {
      res.status(400).json({ error: `Unknown roomType "${roomType}". Valid values: ${Object.keys(ROOM_LABELS).join(", ")}` });
      return;
    }

    // Validate optional dimensions with the shared parser so the mobile and
    // web restyle routes enforce identical bounds.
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

    // Rate-limit only valid, authorized requests so invalid ones can't
    // exhaust a shared IP's quota.
    if (!(await checkGenerationLimit(req, res))) return;

    // Queue before any Scout planning. The durable worker owns analysis,
    // program, layout, and composition so this request never waits on a
    // long-running Replicate prediction.
    const pipelineVersion = configuredRedesignPipelineVersion();
    let matchedItems: CatalogPromptItem[] = [];
    try {
      if (pipelineVersion !== "v2-fresh") matchedItems = await matchCatalogItems(
        roomType,
        normalizedStyleId,
        24,
        req.log,
      );
    } catch (err) {
      if (err instanceof CatalogUnavailableError) {
        res.status(503).json({ error: "The product catalog is temporarily unavailable. Please try again in a moment." });
        return;
      }
      throw err;
    }
    if (pipelineVersion !== "v2-fresh" && matchedItems.length === 0) {
      res.status(409).json({ error: `No compatible products found for ${ROOM_LABELS[roomType]}.` });
      return;
    }
    // This prompt is only a non-null queue placeholder. The worker replaces it
    // after all persisted planning checkpoints have completed.
    const prompt = pipelineVersion === "v2-fresh" ? "V2_PENDING" : `${buildRestylePrompt(
      normalizedStyleId,
      roomType,
      parsedDims.dims,
      matchedItems,
      parsedMood.moodId,
    )} ${describeDimensions(parsedDims.dims)}`.trim();
    req.log.info({
      roomType,
      compatibleProductCount: matchedItems.length,
    }, "Prepared catalog pool for asynchronous redesign planning");

    try {
      // Persist the final prompt and catalog snapshot before any provider
      // work begins. The response is deliberately quick so a proxy/browser
      // timeout cannot make the client retry and pay for a second redesign.
      const accessToken = randomBytes(32).toString("base64url");
      const [job] = await db
        .insert(restyleJobsTable)
        .values({
          requestKey: requestId,
          accessToken,
           pipelineVersion,
          ...(libraryToken ? { libraryToken } : {}),
          status: "queued",
          progress: "Preparing your redesign",
          sourceStorageKey: storageKey,
          prompt,
          products: matchedItems,
          styleId: normalizedStyleId,
          moodId: parsedMood.moodId ?? DEFAULT_MOOD_ID,
          roomType,
          ...(parsedDims.dims ? { roomDimensions: parsedDims.dims } : {}),
        })
        .onConflictDoNothing({ target: restyleJobsTable.requestKey })
        .returning({
          id: restyleJobsTable.id,
          accessToken: restyleJobsTable.accessToken,
           pipelineVersion: restyleJobsTable.pipelineVersion,
          status: restyleJobsTable.status,
          progress: restyleJobsTable.progress,
        });

      if (!job) {
        const [racingJob] = await db
          .select({
            id: restyleJobsTable.id,
            accessToken: restyleJobsTable.accessToken,
            pipelineVersion: restyleJobsTable.pipelineVersion,
            status: restyleJobsTable.status,
            progress: restyleJobsTable.progress,
          })
          .from(restyleJobsTable)
          .where(eq(restyleJobsTable.requestKey, requestId))
          .limit(1);
        if (!racingJob) throw new Error("Restyle job was not created");
        sendExistingRestyleJob(res, racingJob);
        if (racingJob.status === "queued") {
          if (isV2PipelineVersion(racingJob.pipelineVersion)) startDesignDirectorV2Job(racingJob.id, req.log);
          else startRestyleJob(racingJob.id, req.log);
        }
        return;
      }
       req.log.info({ jobId: job.id, styleId: normalizedStyleId, storageKey }, "Queued durable room redesign");
      sendExistingRestyleJob(res, job);
       if (isV2PipelineVersion(job.pipelineVersion)) startDesignDirectorV2Job(job.id, req.log);
       else startRestyleJob(job.id, req.log);
    } catch (err) {
      req.log.error({ err }, "Could not queue GPT Image 2 restyle");
      res.status(500).json({ error: "Couldn't start the redesign. Please try again." });
    }
  },
);

/**
 * POST /image-gen/restyle-status
 * Check a durable web redesign. The job capability is persisted by the studio
 * so a reload or brief connection loss simply resumes polling this same job.
 */
router.post(
  "/image-gen/restyle-status",
  async (req: Request, res: Response) => {
    const { jobId, jobToken } = req.body as { jobId?: string; jobToken?: string };
    if (!jobId || typeof jobId !== "string" || !isUuid(jobId) || !jobToken || typeof jobToken !== "string") {
      res.status(400).json({ error: "jobId must be a UUID and jobToken is required" });
      return;
    }

    try {
      const [job] = await db
        .select()
        .from(restyleJobsTable)
        .where(eq(restyleJobsTable.id, jobId))
        .limit(1);
      if (!job || !tokensMatch(job.accessToken, jobToken)) {
        res.status(404).json({ error: "Restyle job not found" });
        return;
      }

      if (job.status === "queued") {
        if (isV2PipelineVersion(job.pipelineVersion)) startDesignDirectorV2Job(job.id, req.log);
        else startRestyleJob(job.id, req.log);
      }

      if (job.status === "completed" && job.outputStorageKey) {
        let outputUrl: string;
        try {
          outputUrl = await objectStorageService.getSignedDownloadUrl(job.outputStorageKey);
        } catch (err) {
          req.log.error({ err, jobId }, "Could not create completed restyle URL");
          res.status(500).json({ error: "Could not load the completed redesign. Please try again." });
          return;
        }
        res.json({
          jobId: job.id,
          status: "completed",
          progress: job.progress,
          catalogWarnings: publicCatalogWarnings(job),
          result: {
            catalogWarnings: publicCatalogWarnings(job),
            outputUrl,
            outputStorageKey: job.outputStorageKey,
            ...(job.styleId ? { styleId: job.styleId } : {}),
             shopToken: shopTokenFor(job.outputStorageKey),
            reviewStatus: "approved",
            statusToken: statusTokenFor(job.outputStorageKey),
            ...(publicLayoutStatus(job.layoutPlan)
              ? { layout: publicLayoutStatus(job.layoutPlan) }
              : {}),
          },
        });
        return;
      }

      const error = job.status === "failed" ? userFacingRestyleFailureReason(job) : null;
      res.json({
        jobId: job.id,
        status: job.status,
        progress: job.progress,
        catalogWarnings: publicCatalogWarnings(job),
        ...(error ? { error } : {}),
        ...(publicLayoutStatus(job.layoutPlan)
          ? { layout: publicLayoutStatus(job.layoutPlan) }
          : {}),
        ...(job.status === "failed" && job.layoutPlan && typeof job.layoutPlan === "object" &&
          !Array.isArray(job.layoutPlan) &&
          "planningError" in job.layoutPlan
          ? { planningError: (job.layoutPlan as { planningError: unknown }).planningError }
          : {}),
      });
    } catch (err) {
      req.log.error({ err, jobId }, "Error checking durable restyle status");
      res.status(500).json({ error: "Could not check the redesign status. Please try again." });
    }
  },
);

router.post("/image-gen/saved-designs", async (req: Request, res: Response) => {
  const { libraryToken } = req.body as { libraryToken?: string };
  if (!libraryToken || !isUuid(libraryToken)) {
    res.status(400).json({ error: "libraryToken must be a UUID" });
    return;
  }
  try {
    const jobs = await db
      .select()
      .from(restyleJobsTable)
      .where(eq(restyleJobsTable.libraryToken, libraryToken))
      .orderBy(desc(restyleJobsTable.createdAt));
    const designs = await Promise.all(jobs.map(async (job) => {
      let sourceUrl: string | null = null;
      let outputUrl: string | null = null;
      let thumbnailUrl: string | null = null;
      try {
        sourceUrl = await objectStorageService.getSignedDownloadUrl(job.sourceStorageKey);
        if (job.status === "completed" && job.outputStorageKey) {
          outputUrl = await objectStorageService.getSignedDownloadUrl(job.outputStorageKey);
        }
        let thumbnailKey = job.outputThumbnailStorageKey;
        if (!thumbnailKey && job.outputStorageKey && job.status === "completed") {
          const thumbnailObjectId = randomUUID();
          const proposedKey = `/objects/uploads/${thumbnailObjectId}`;
          const [claimed] = await db
            .update(restyleJobsTable)
            .set({ outputThumbnailStorageKey: proposedKey, updatedAt: new Date() })
            .where(and(
              eq(restyleJobsTable.id, job.id),
              isNull(restyleJobsTable.outputThumbnailStorageKey),
            ))
            .returning({ key: restyleJobsTable.outputThumbnailStorageKey });
          if (claimed?.key) {
            try {
              const file = await objectStorageService.getObjectEntityFile(job.outputStorageKey);
              const [master] = await file.download();
              const thumbnail = await sharp(master)
                .resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
                .webp({ quality: 82, effort: 4 })
                .toBuffer();
              await objectStorageService.uploadBuffer(thumbnail, "image/webp", thumbnailObjectId);
              thumbnailKey = claimed.key;
            } catch (error) {
              await db
                .update(restyleJobsTable)
                .set({ outputThumbnailStorageKey: null, updatedAt: new Date() })
                .where(eq(restyleJobsTable.id, job.id));
              throw error;
            }
          }
        }
        if (job.status === "completed" && thumbnailKey) {
          thumbnailUrl = await objectStorageService.getSignedDownloadUrl(thumbnailKey);
        }
      } catch (err) {
        req.log.info({ err, jobId: job.id }, "Could not sign a saved redesign image");
      }
      const products = Array.isArray(job.products)
        ? job.products.filter((product): product is Record<string, unknown> => Boolean(product) && typeof product === "object")
          .filter((product) => product.isPlaceholder !== true)
          .map((product) => ({
            id: typeof product.id === "string" ? product.id : null,
            name: typeof product.name === "string" ? product.name : "Catalog product",
            link: typeof product.shopUrl === "string" ? product.shopUrl : null,
            widthIn: typeof product.widthIn === "number" ? product.widthIn : null,
            depthIn: typeof product.depthIn === "number" ? product.depthIn : null,
            heightIn: typeof product.heightIn === "number" ? product.heightIn : null,
          }))
        : [];
      return {
        id: job.id,
        catalogWarnings: publicCatalogWarnings(job),
        status: job.status,
        progress: job.progress,
        error: userFacingRestyleFailureReason(job),
        roomType: job.roomType,
        styleId: job.styleId,
        roomDimensions: job.roomDimensions,
        createdAt: job.createdAt.toISOString(),
        sourceUrl,
        sourceStorageKey: job.sourceStorageKey,
        outputUrl,
        thumbnailUrl,
        outputStorageKey: job.status === "completed" ? job.outputStorageKey : null,
        products,
        ...(publicLayoutStatus(job.layoutPlan)
          ? { layout: publicLayoutStatus(job.layoutPlan) }
          : {}),
      };
    }));
    res.json({ designs });
  } catch (err) {
    req.log.error({ err }, "Could not list saved redesigns");
    res.status(500).json({ error: "Could not load saved designs." });
  }
});

router.post("/image-gen/saved-designs/:id/regenerate", async (req: Request, res: Response) => {
  const designId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const { libraryToken, requestId, dimensions } = req.body as {
    libraryToken?: string;
    requestId?: string;
    dimensions?: unknown;
  };
  if (!designId || !isUuid(designId) || !libraryToken || !isUuid(libraryToken) || !requestId || !isUuid(requestId)) {
    res.status(400).json({ error: "libraryToken and requestId must be UUIDs" });
    return;
  }
  const parsedDims = parseRoomDimensions(dimensions);
  if (!parsedDims.ok) {
    res.status(400).json({ error: parsedDims.error });
    return;
  }
  try {
    const [existing] = await db
      .select({
        id: restyleJobsTable.id,
        accessToken: restyleJobsTable.accessToken,
        pipelineVersion: restyleJobsTable.pipelineVersion,
        status: restyleJobsTable.status,
        progress: restyleJobsTable.progress,
      })
      .from(restyleJobsTable)
      .where(and(
        eq(restyleJobsTable.requestKey, requestId),
        eq(restyleJobsTable.libraryToken, libraryToken),
      ))
      .limit(1);
    if (existing) {
      sendExistingRestyleJob(res, existing);
      if (existing.status === "queued") {
        if (isV2PipelineVersion(existing.pipelineVersion)) startDesignDirectorV2Job(existing.id, req.log);
        else startRestyleJob(existing.id, req.log);
      }
      return;
    }

    const [sourceJob] = await db
      .select()
      .from(restyleJobsTable)
      .where(and(
        eq(restyleJobsTable.id, designId),
        eq(restyleJobsTable.libraryToken, libraryToken),
      ))
      .limit(1);
    if (!sourceJob || !["completed", "failed"].includes(sourceJob.status)) {
      res.status(404).json({ error: "Saved design was not found or is not ready to regenerate." });
      return;
    }
    if (!(await checkGenerationLimit(req, res))) return;

    // Refinement fields overlay the original request so callers can supply
    // only the newly measured dimension/opening. The source image, room type,
    // design direction, and job-time candidate snapshot remain immutable.
    const sourceDimensions = parseRoomDimensions(sourceJob.roomDimensions);
    const refinedDimensions = {
      ...(sourceDimensions.ok ? sourceDimensions.dims : {}),
      ...(parsedDims.dims ?? {}),
    };
    const roomDimensions = Object.keys(refinedDimensions).length > 0 ? refinedDimensions : undefined;
    const sourceProducts = Array.isArray(sourceJob.products)
      ? sourceJob.products.filter((item): item is CatalogPromptItem =>
        Boolean(item) && typeof item === "object" &&
        typeof (item as { name?: unknown }).name === "string" &&
        typeof (item as { category?: unknown }).category === "string",
      )
      : [];
    const validation = sourceJob.designDirectorValidation;
    const newPipelineVersion = configuredRedesignPipelineVersion();
    const retryFromValidatedRendererBoundary =
      isV2PipelineVersion(sourceJob.pipelineVersion) &&
      sourceJob.pipelineVersion === newPipelineVersion &&
      sourceJob.status === "failed" &&
      sourceJob.terminalFailureStage === "renderer_compilation" &&
      !parsedDims.dims &&
      Boolean(sourceJob.designDirectorPlan && typeof sourceJob.designDirectorPlan === "object") &&
      Boolean(sourceJob.candidateSnapshot && typeof sourceJob.candidateSnapshot === "object") &&
      Boolean(validation && typeof validation === "object" &&
        (validation as { status?: unknown }).status === "valid");
    const accessToken = randomBytes(32).toString("base64url");
    const [job] = await db
      .insert(restyleJobsTable)
      .values({
        pipelineVersion: newPipelineVersion,
        requestKey: requestId,
        accessToken,
        libraryToken,
        status: "queued",
        progress: "Preparing your regenerated design",
        sourceStorageKey: sourceJob.sourceStorageKey,
        prompt: buildRestylePrompt(
          EARTHY_MODERN_STYLE_ID,
          sourceJob.roomType,
          roomDimensions,
          sourceProducts,
          sourceJob.roomProgram && typeof sourceJob.roomProgram === "object"
            ? (sourceJob.roomProgram as RoomProgram).moodId
            : undefined,
          sourceJob.candidateSnapshot && typeof sourceJob.candidateSnapshot === "object"
            ? (sourceJob.candidateSnapshot as { roomAnalysis?: Parameters<typeof buildRestylePrompt>[5] }).roomAnalysis
            : undefined,
          sourceJob.roomProgram && typeof sourceJob.roomProgram === "object"
            ? sourceJob.roomProgram as RoomProgram
            : undefined,
        ),
        products: newPipelineVersion === "v2-fresh" && !retryFromValidatedRendererBoundary
          ? [] : sourceJob.products,
        candidateSnapshot: newPipelineVersion === "v2-fresh" && !retryFromValidatedRendererBoundary
          ? null : sourceJob.candidateSnapshot,
        roomAnalysis: sourceJob.roomAnalysis,
        roomProgram: newPipelineVersion === "v2-fresh" && !retryFromValidatedRendererBoundary
          ? null : sourceJob.roomProgram,
        attemptLog: [],
        ...(retryFromValidatedRendererBoundary ? {
          progress: "Preparing your validated design for rendering",
          terminalFailureStage: "renderer_compilation",
          designDirectorPlan: sourceJob.designDirectorPlan,
          designDirectorOriginalPlan: sourceJob.designDirectorOriginalPlan,
          designDirectorValidation: sourceJob.designDirectorValidation,
          designDirectorConflicts: sourceJob.designDirectorConflicts,
          designDirectorCorrectionUsed: sourceJob.designDirectorCorrectionUsed,
          designDirectorProvider: sourceJob.designDirectorProvider,
          designDirectorLatencyMs: sourceJob.designDirectorLatencyMs,
        } : {}),
        styleId: EARTHY_MODERN_STYLE_ID,
        roomType: sourceJob.roomType,
        ...(roomDimensions ? { roomDimensions } : {}),
      })
      .returning({
        id: restyleJobsTable.id,
        pipelineVersion: restyleJobsTable.pipelineVersion,
        accessToken: restyleJobsTable.accessToken,
        status: restyleJobsTable.status,
        progress: restyleJobsTable.progress,
      });
    sendExistingRestyleJob(res, job);
    if (isV2PipelineVersion(job.pipelineVersion)) startDesignDirectorV2Job(job.id, req.log);
    else startRestyleJob(job.id, req.log);
  } catch (err) {
    req.log.error({ err, sourceJobId: designId }, "Could not regenerate saved redesign");
    res.status(500).json({ error: "Could not regenerate this design." });
  }
});

/**
 * POST /image-gen/shop-the-look
 * Return the actual catalog products that furnished a generated room image,
 * with their real shop links. Redesigns are catalog-only, so the product list
 * is recorded at generation time — no vision analysis or guessing.
 */
router.post(
  "/image-gen/shop-the-look",
  async (req: Request, res: Response) => {
    const { storageKey, token } = req.body as {
      storageKey?: string;
      token?: string;
    };
    if (!storageKey || typeof storageKey !== "string") {
      res.status(400).json({ error: "storageKey is required" });
      return;
    }

    // Two authorization paths:
    // 1. Authenticated user (mobile app) — verify the object's ACL says this
    //    user owns the image.
    // 2. Short-lived HMAC shop token (web studio, which has no accounts) —
    //    issued only alongside images this server generated; expires so it
    //    cannot be replayed indefinitely.
    let authorized = false;
    const userId = getAuthenticatedUserId(req);
    if (userId && storageKey.startsWith("/objects/")) {
      try {
        const objectFile = await objectStorageService.getObjectEntityFile(storageKey);
        authorized = await canAccessObject({
          userId,
          objectFile,
          requestedPermission: ObjectPermission.READ,
        });
      } catch {
        authorized = false;
      }
    }
    if (!authorized) {
      if (!token || typeof token !== "string" || !isValidShopToken(storageKey, token)) {
        res.status(403).json({ error: "Invalid or expired token for this image" });
        return;
      }
      authorized = true;
    }

    try {
      const items = await getShopTheLookItems(storageKey);
      if (items === null) {
        // Generated before product tracking existed — we can't know which
        // products it used, and we won't guess.
        res.status(404).json({ error: "No product list is available for this design. Generate a new redesign to shop its products." });
        return;
      }
      req.log.info({ storageKey, count: items.length }, "Shop-the-look catalog lookup complete");
      res.json({ items });
    } catch (err) {
      req.log.error({ err }, "Error during shop-the-look lookup");
      res.status(500).json({ error: "Could not load the product list — please try again." });
    }
  },
);

/**
 * POST /image-gen/render-status
 * Let the guest web studio check the human-review status of a render it
 * generated. Authorized by the statusToken issued alongside the render. A
 * fresh shopToken is returned regardless of review status because shopping is
 * available to the creator immediately; review still controls export.
 */
router.post(
  "/image-gen/render-status",
  async (req: Request, res: Response) => {
    const { storageKey, statusToken } = req.body as { storageKey?: string; statusToken?: string };
    if (!storageKey || typeof storageKey !== "string") {
      res.status(400).json({ error: "storageKey is required" });
      return;
    }
    if (!statusToken || typeof statusToken !== "string" || !isValidStatusToken(storageKey, statusToken)) {
      res.status(403).json({ error: "Invalid or expired status token for this image" });
      return;
    }
    try {
      const [row] = await db
        .select({ reviewStatus: renderReviewsTable.reviewStatus })
        .from(renderReviewsTable)
        .where(eq(renderReviewsTable.storageKey, storageKey))
        .limit(1);
      // No row = generated before the review gate existed = approved.
      const reviewStatus = row?.reviewStatus ?? "approved";
      // Fresh signed URL so pending renders stay visible to their creator
      // across page reloads (the statusToken proves this client generated it).
      let outputUrl: string | undefined;
      try {
        outputUrl = await objectStorageService.getSignedDownloadUrl(storageKey);
      } catch {
        outputUrl = undefined;
      }
      res.json({
        reviewStatus,
        ...(outputUrl ? { outputUrl } : {}),
         shopToken: shopTokenFor(storageKey),
      });
    } catch (err) {
      req.log.error({ err, storageKey }, "Error checking render review status");
      res.status(500).json({ error: "Could not check review status — please try again." });
    }
  },
);

/**
 * PATCH /image-gen/render-reviews
 * Admin-only: approve or reject a guest web render (keyed by storage key).
 * Account renders are reviewed via PATCH /variants/:variantId/review.
 */
router.patch(
  "/image-gen/render-reviews",
  requireAdmin,
  async (req: Request, res: Response) => {
    const { storageKey, status } = req.body as { storageKey?: string; status?: string };
    if (!storageKey || typeof storageKey !== "string") {
      res.status(400).json({ error: "storageKey is required" });
      return;
    }
    if (!status || !REVIEW_STATUSES.includes(status as ReviewStatus)) {
      res.status(400).json({ error: `status must be one of: ${REVIEW_STATUSES.join(", ")}` });
      return;
    }
    try {
      const [updated] = await db
        .update(renderReviewsTable)
        .set({ reviewStatus: status })
        .where(eq(renderReviewsTable.storageKey, storageKey))
        .returning();
      if (!updated) {
        res.status(404).json({ error: "No review record exists for this render" });
        return;
      }
      req.log.info({ storageKey, status }, "Guest render review status updated");
      res.json(updated);
    } catch (err) {
      req.log.error({ err, storageKey }, "Error updating render review status");
      res.status(500).json({ error: "Could not update review status — please try again." });
    }
  },
);

/**
 * POST /image-gen/upload
 * Accept a multipart image upload, store it in App Storage, return the
 * storageKey and a short-lived signed URL for preview.
 */
router.post(
  "/image-gen/upload",
  uploadRateLimit,
  upload.single("file"),
  async (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: "No image file provided (field name must be 'file')" });
      return;
    }

    try {
      const photo = await normalizeUploadedRoomPhoto(req.file.buffer, req.file.mimetype);
      const storageKey = await objectStorageService.uploadBuffer(photo.bytes, photo.contentType);
      const previewUrl = await objectStorageService.getSignedDownloadUrl(storageKey);
      // `token` lets the web studio (no accounts) persist this upload in local
      // history and later re-request a fresh signed URL via /rehydrate.
      // `generateToken` is the separate, expiry-enforced capability required
      // for paid generation (restyle/process); /rehydrate never re-issues it.
      res.json({
        storageKey,
        previewUrl,
        token: shopTokenFor(storageKey),
        generateToken: generateTokenFor(storageKey),
      });
    } catch (err) {
      req.log.error({ err }, "Error uploading source image");
      const message = err instanceof Error && /could not be read/.test(err.message)
        ? err.message : "Failed to upload image";
      res.status(message === "Failed to upload image" ? 500 : 400).json({ error: message });
    }
  },
);

/**
 * POST /image-gen/rehydrate
 * Re-issue fresh signed download URLs and shop tokens for storage keys the
 * web studio persisted in localStorage. Signed URLs and shop tokens are
 * short-lived, so a page refresh would otherwise strand past designs.
 * Authorization: each key must come with a token whose HMAC signature (expiry
 * ignored) proves this server issued it for that exact key — arbitrary keys
 * are rejected.
 */
router.post(
  "/image-gen/rehydrate",
  async (req: Request, res: Response) => {
    const { entries } = req.body as { entries?: { storageKey?: string; token?: string }[] };
    if (!Array.isArray(entries) || entries.length === 0 || entries.length > 100) {
      res.status(400).json({ error: "entries must be a non-empty array (max 100)" });
      return;
    }

    const results: Record<string, { url: string; token: string }> = {};
    for (const entry of entries) {
      const { storageKey, token } = entry ?? {};
      if (
        typeof storageKey !== "string" ||
        typeof token !== "string" ||
        !isShopTokenForKey(storageKey, token)
      ) {
        continue; // silently drop invalid/tampered entries
      }
      try {
        const url = await objectStorageService.getSignedDownloadUrl(storageKey);
        results[storageKey] = { url, token: shopTokenFor(storageKey) };
      } catch (err) {
        req.log.warn({ err, storageKey }, "Failed to rehydrate storage key");
      }
    }

    res.json({ results });
  },
);

/**
 * POST /image-gen/process
 * Run AI image-to-image generation through the same GPT Image 2 adapter used
 * by room redesigns. The request never accepts a caller-selectable model.
 */
router.post(
  "/image-gen/process",
  async (req: Request, res: Response) => {
    const parsed = ProcessImageBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request body", details: parsed.error.flatten() });
      return;
    }

    // Authorization: same rule as /restyle — an unexpired, upload-issued
    // generation token bound to this exact uploaded object.
    if (
      !parsed.data.storageKey.startsWith("/objects/uploads/") ||
      !isValidGenerateToken(parsed.data.storageKey, parsed.data.sourceToken)
    ) {
      res.status(403).json({ error: "A valid, unexpired sourceToken from the upload endpoint is required. Please re-upload your photo." });
      return;
    }

    // Rate-limit only valid, authorized requests (see restyle above).
    if (!(await checkGenerationLimit(req, res))) return;

    const { storageKey, prompt } = parsed.data;

    try {
      const sourceUrl = await objectStorageService.getSignedDownloadUrl(storageKey);

      req.log.info({ model: OPENAI_IMAGE_MODEL, storageKey }, "Starting GPT Image 2 generation");
       const image = await editWithGptImage([sourceUrl], prompt);
       await validateGeneratedImage(image.buffer);
       const watermarkedImage = await applyRedesignWatermark(image.buffer);
       await validateGeneratedImage(watermarkedImage);
       const outputStorageKey = await objectStorageService.uploadBuffer(watermarkedImage, "image/png");
       await db
         .insert(renderReviewsTable)
         .values({ storageKey: outputStorageKey, reviewStatus: "approved", gradingStatus: "ungraded" });

      req.log.info({ outputStorageKey, model: OPENAI_IMAGE_MODEL }, "GPT Image 2 generation complete");
      res.status(202).json({
        outputStorageKey,
        model: OPENAI_IMAGE_MODEL,
        prompt,
         shopToken: shopTokenFor(outputStorageKey),
        reviewStatus: "approved",
        statusToken: statusTokenFor(outputStorageKey),
      });
    } catch (err) {
      req.log.error({ err }, "Error during GPT Image 2 generation");
      res.status(500).json({
        error: err instanceof OpenAiImageError || err instanceof ImageQualityError ? err.userMessage : "Generation failed",
      });
    }
  },
);

export default router;
