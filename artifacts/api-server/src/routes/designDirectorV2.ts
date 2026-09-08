import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { db, restyleJobsTable } from "@workspace/db";
import { requireAdmin } from "../lib/adminAccess.js";
import { CatalogUnavailableError, matchCatalogItems } from "../lib/catalogMatch.js";
import { startDesignDirectorV2Job } from "../lib/designDirectorV2.js";
import {
  DEFAULT_MOOD_ID,
  EARTHY_MODERN_STYLE_ID,
  LEGACY_STYLE_IDS,
  ROOM_LABELS,
  normalizeNewStyleId,
  parseMoodId,
  parseRoomDimensions,
} from "../lib/interiorRestyle.js";
import type { PipelineLogger } from "../lib/interiorRestyle.js";
import { isDesignDirectorV2Enabled } from "../lib/redesignPipelineVersion.js";

const router = Router();

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

router.post(
  "/internal/design-director-v2/jobs",
  requireAdmin,
  async (req: Request, res: Response) => {
    if (!isDesignDirectorV2Enabled()) {
      res.status(404).json({ error: "Design Director V2 acceptance is disabled" });
      return;
    }
    const {
      storageKey,
      roomType,
      styleId,
      moodId,
      dimensions,
      requestId,
    } = req.body as {
      storageKey?: string;
      roomType?: string;
      styleId?: string;
      moodId?: unknown;
      dimensions?: { widthFt?: number; lengthFt?: number; ceilingHeightFt?: number };
      requestId?: string;
    };
    if (!storageKey?.startsWith("/objects/uploads/") || !roomType) {
      res.status(400).json({ error: "An uploaded storageKey and roomType are required" });
      return;
    }
    if (!requestId || !isUuid(requestId)) {
      res.status(400).json({ error: "requestId must be a UUID" });
      return;
    }
    const v2Log: PipelineLogger = {
      info(obj, message) {
        const fields = obj && typeof obj === "object" && !Array.isArray(obj)
          ? obj as Record<string, unknown>
          : { detail: obj };
        req.log.info({
          ...fields,
          pipelineVersion: "v2",
          requestId,
        }, message);
      },
    };
    if (!ROOM_LABELS[roomType]) {
      res.status(400).json({ error: `Unknown roomType "${roomType}"` });
      return;
    }
    if (styleId !== undefined &&
      styleId !== EARTHY_MODERN_STYLE_ID &&
      !LEGACY_STYLE_IDS.includes(styleId)) {
      res.status(400).json({ error: `Unknown styleId "${styleId}"` });
      return;
    }
    const parsedDimensions = parseRoomDimensions(dimensions);
    if (!parsedDimensions.ok) {
      res.status(400).json({ error: parsedDimensions.error });
      return;
    }
    const parsedMood = parseMoodId(moodId);
    if (!parsedMood.ok) {
      res.status(400).json({ error: parsedMood.error });
      return;
    }
    const [existing] = await db
      .select()
      .from(restyleJobsTable)
      .where(eq(restyleJobsTable.requestKey, requestId))
      .limit(1);
    if (existing) {
      if (existing.pipelineVersion !== "v2") {
        res.status(409).json({ error: "requestId already belongs to a V1 job" });
        return;
      }
      res.status(202).json({
        jobId: existing.id,
        jobToken: existing.accessToken,
        status: existing.status,
        progress: existing.progress,
        pipelineVersion: "v2",
      });
      if (existing.status === "queued") startDesignDirectorV2Job(existing.id, v2Log);
      return;
    }
    const normalizedStyleId = normalizeNewStyleId(styleId);
    let products;
    try {
      products = await matchCatalogItems(roomType, normalizedStyleId, 24, v2Log);
    } catch (err) {
      if (err instanceof CatalogUnavailableError) {
        res.status(503).json({ error: "The product catalog is temporarily unavailable" });
        return;
      }
      throw err;
    }
    if (products.length === 0) {
      res.status(409).json({ error: `No compatible products found for ${ROOM_LABELS[roomType]}.` });
      return;
    }
    const accessToken = randomBytes(32).toString("base64url");
    const [job] = await db
      .insert(restyleJobsTable)
      .values({
        pipelineVersion: "v2",
        requestKey: requestId,
        accessToken,
        status: "queued",
        progress: "Preparing Design Director V2",
        sourceStorageKey: storageKey,
        prompt: "DESIGN_DIRECTOR_V2_PENDING",
        products,
        styleId: normalizedStyleId,
        moodId: parsedMood.moodId ?? DEFAULT_MOOD_ID,
        roomType,
        ...(parsedDimensions.dims ? { roomDimensions: parsedDimensions.dims } : {}),
      })
      .onConflictDoNothing({ target: restyleJobsTable.requestKey })
      .returning();
    if (!job) {
      res.status(409).json({ error: "A job with this requestId already exists" });
      return;
    }
    req.log.info({
      pipelineVersion: "v2",
      jobId: job.id,
      roomType,
      compatibleProductCount: products.length,
    }, "Queued durable Design Director V2 acceptance job");
    res.status(202).json({
      jobId: job.id,
      jobToken: job.accessToken,
      status: job.status,
      progress: job.progress,
      pipelineVersion: "v2",
    });
    startDesignDirectorV2Job(job.id, v2Log);
  },
);

export default router;