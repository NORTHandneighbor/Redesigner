import { randomBytes, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { db, pool, restyleJobsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { startDesignDirectorV2Job } from "../lib/designDirectorV2.js";
import { bootstrapDesignDirectorV2Exemplars } from "../lib/designDirectorV2ExemplarBootstrap.js";
import { isSingleAttemptJob } from "../lib/singleAttemptPolicy.js";

const args = process.argv.slice(2);
function argument(name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
const sourceId = argument("--source-job-id");
const requestId = argument("--request-id");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!sourceId || !uuid.test(sourceId)) throw new Error("A specific --source-job-id UUID is required.");

const [source] = await db.select().from(restyleJobsTable).where(eq(restyleJobsTable.id, sourceId));
if (!source || !source.roomAnalysis || !source.libraryToken) {
  throw new Error("The exact source job must have source-room analysis and existing library ownership.");
}
const sourceIdentity = createHash("sha256").update(source.sourceStorageKey).digest("hex");
const storage = new ObjectStorageService();

if (args.includes("--inspect-source")) {
  const sourceUrl = await storage.getSignedDownloadUrl(source.sourceStorageKey);
  const response = await fetch(sourceUrl);
  if (!response.ok) throw new Error(`Source photo unavailable: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile("/tmp/current-upload-source.png", bytes);
  const metadata = await sharp(bytes).metadata();
  console.log(JSON.stringify({ sourceId, sourceIdentity, roomType: source.roomType,
    dimensions: source.roomDimensions, width: metadata.width, height: metadata.height,
    imageHash: createHash("sha256").update(bytes).digest("hex") }));
  await pool.end();
} else {
  if (!args.includes("--run") || !requestId || !uuid.test(requestId)) {
    throw new Error("--run and a fixed --request-id UUID are required; no implicit execution.");
  }
  if (process.env.REDESIGN_PREVIEW_DIAGNOSTICS_ONLY === "true") {
    throw new Error("Generation is still paused; no new job created.");
  }
  const [existing] = await db.select().from(restyleJobsTable)
    .where(eq(restyleJobsTable.requestKey, requestId));
  if (existing) {
    console.log(JSON.stringify({ jobId: existing.id, status: existing.status,
      reusedIdentity: true, startedAgain: false }));
    await pool.end();
  } else {
    const readiness = await bootstrapDesignDirectorV2Exemplars();
    const baseline = await pool.query(
      "SELECT count(*)::int AS count, md5(COALESCE(string_agg(md5(row_to_json(j)::text), '' ORDER BY id),'')) AS hash FROM restyle_jobs j",
    );
    const catalogBaseline = await pool.query(
      "SELECT count(*)::int AS count, md5(COALESCE(string_agg(md5(row_to_json(c)::text), '' ORDER BY id),'')) AS hash FROM catalog_items c",
    );
    const [job] = await db.insert(restyleJobsTable).values({
      pipelineVersion: "v2-fresh",
      requestKey: requestId,
      accessToken: randomBytes(32).toString("base64url"),
      libraryToken: source.libraryToken,
      status: "queued",
      progress: "Preparing one catalog-only concept; estimated fit, not physically verified",
      sourceStorageKey: source.sourceStorageKey,
      prompt: "One fresh catalog-only concept. Preserve architecture/camera. Estimated fit only.",
      products: [],
      candidateSnapshot: {
        executionPolicy: { mode: "single-attempt", automaticRetries: false, sourceJobId: source.id },
        sourceIdentity,
      },
      roomAnalysis: source.roomAnalysis,
      roomProgram: null,
      roomDimensions: source.roomDimensions,
      styleId: source.styleId ?? "earthy-modern",
      moodId: source.moodId ?? "warm-collected",
      roomType: source.roomType,
    }).returning();
    console.log(JSON.stringify({ event: "ONE_JOB_CREATED", jobId: job.id, sourceJobId: source.id,
      sourceIdentity, singleAttempt: isSingleAttemptJob(job), approvedExamples: readiness.count }));
    startDesignDirectorV2Job(job.id, {
      info: (value, message) => {
        const fields = value && typeof value === "object" ? value as Record<string, unknown> : {};
        console.log(JSON.stringify({ event: "PIPELINE", message, jobId: job.id,
          stage: fields.stage, code: fields.code, status: fields.status }));
      },
    });
    const deadline = Date.now() + 30 * 60_000;
    let lastProgress = "";
    while (Date.now() < deadline) {
      const [current] = await db.select().from(restyleJobsTable)
        .where(eq(restyleJobsTable.id, job.id));
      if (!current) throw new Error("The new job disappeared; do not retry.");
      if (current.progress !== lastProgress) {
        console.log(JSON.stringify({ event: "PROGRESS", jobId: job.id,
          status: current.status, progress: current.progress }));
        lastProgress = current.progress;
      }
      if (current.status === "completed" || current.status === "failed") {
        const previous = await pool.query(
          "SELECT count(*)::int AS count, md5(COALESCE(string_agg(md5(row_to_json(j)::text), '' ORDER BY id),'')) AS hash FROM restyle_jobs j WHERE id <> $1",
          [job.id],
        );
        const catalogAfter = await pool.query(
          "SELECT count(*)::int AS count, md5(COALESCE(string_agg(md5(row_to_json(c)::text), '' ORDER BY id),'')) AS hash FROM catalog_items c",
        );
        const report = { jobId: job.id, sourceJobId: source.id, sourceIdentity,
          status: current.status, singleAttempt: isSingleAttemptJob(current),
          stage: current.terminalFailureStage, code: current.terminalFailureCode,
          error: current.errorMessage, conflicts: current.designDirectorConflicts,
          correctionUsed: current.designDirectorCorrectionUsed,
          stageReceipts: current.stageReceipts,
          outputStorageKey: current.outputStorageKey,
          previousJobsUnchanged: JSON.stringify(previous.rows[0]) === JSON.stringify(baseline.rows[0]),
          catalogUnchanged: JSON.stringify(catalogAfter.rows[0]) === JSON.stringify(catalogBaseline.rows[0]),
        };
        await writeFile(`/tmp/single-catalog-concept-${job.id}.json`, JSON.stringify(report, null, 2));
        console.log(JSON.stringify({ event: "TERMINAL", ...report }));
        await pool.end();
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    // Losing a response does not authorize a new attempt.
    if (Date.now() >= deadline) throw new Error("Single attempt did not finish by observation deadline; no retry started.");
  }
}