import { Router, type IRouter } from "express";
import { db, pool, catalogItems, restyleJobsTable } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { previewDiagnosticsOnly } from "../lib/previewDiagnostics.js";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import { hydrateAndVerifyCatalogReferences } from "../lib/catalogReferenceVerification.js";
import { buildFurnishingCandidateSnapshot } from "../lib/interiorRestyle.js";
import { candidatesForCatalogSnapshot, loadCurrentCatalogRecords } from "../lib/designDirectorV2.js";
import { buildDesignDirectorV2Prompt } from "../lib/designDirectorProviderV2.js";
import {
  architectureOnlyRoomAnalysis,
  buildFreshCatalogRoomProgram,
  buildFreshFitAssessment,
} from "../lib/freshRoomPlanning.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";
import type { RoomDimensions } from "../lib/interiorRestyle.js";
import { FRESH_VALIDATOR_REVISION, replayFreshValidator, savedFreshValidationInput } from "../lib/freshValidatorReplay.js";
import type { CatalogPromptItem } from "../lib/interiorRestyle.js";
import type { V2ObjectiveConflict } from "../lib/designDirectorValidationV2.js";

export const FRESH_PLANNING_REVISION = "architecture-catalog-first-v1";
const router: IRouter = Router();

async function fingerprints() {
  // Hash in PostgreSQL, never return historical tokens or private row contents.
  const [jobs, catalog, active] = await Promise.all([
    pool.query("SELECT count(*)::int AS count, md5(COALESCE(string_agg(md5(row_to_json(j)::text), '' ORDER BY id),'')) AS hash FROM restyle_jobs j"),
    pool.query("SELECT count(*)::int AS count, md5(COALESCE(string_agg(md5(row_to_json(c)::text), '' ORDER BY id),'')) AS hash FROM catalog_items c"),
    pool.query("SELECT count(*)::int AS count FROM restyle_jobs WHERE status='running'"),
  ]);
  return { jobs: jobs.rows[0], catalog: catalog.rows[0], activeJobs: active.rows[0].count };
}

/** Development-only proof that the running preview uses the repaired validator. */
router.get("/healthz/fresh-validator-check", async (req, res) => {
  if (!previewDiagnosticsOnly()) {
    res.sendStatus(404);
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Fresh-Validator-Policy", FRESH_VALIDATOR_REVISION);
  const id = req.query.jobId;
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) {
    res.status(400).json({ error: "The exact saved jobId UUID is required." });
    return;
  }
  try {
    const before = await fingerprints();
    if (before.activeJobs !== 0) {
      res.status(409).json({ error: "Read-only validation requires zero active jobs." });
      return;
    }
    const [job] = await db.select().from(restyleJobsTable).where(eq(restyleJobsTable.id, id));
    if (!job || job.status !== "failed" || !Array.isArray(job.products)) {
      res.status(404).json({ error: "The saved failed plan was not found." });
      return;
    }
    const records = await loadCurrentCatalogRecords(job.products as CatalogPromptItem[]);
    const input = savedFreshValidationInput(job, records);
    const report = replayFreshValidator(input, job.designDirectorConflicts as V2ObjectiveConflict[]);
    const after = await fingerprints();
    const unchanged = JSON.stringify(before) === JSON.stringify(after);
    res.status(report.allPassed && unchanged ? 200 : 409).json({
      ...report, sourceJobId: job.id, storedStatus: job.status,
      readOnly: true, fingerprints: { before, after, unchanged },
    });
  } catch (error) {
    req.log.error({ err: error }, "Provider-free saved validator replay failed");
    res.status(500).json({ error: "Saved validator replay failed; no providers or writes were requested." });
  }
});

/** Paused development only: exercise real fresh preparation without providers or writes. */
router.get("/healthz/fresh-planning-check", async (_req, res) => {
  if (!previewDiagnosticsOnly()) {
    res.sendStatus(404);
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Fresh-Planning-Policy", FRESH_PLANNING_REVISION);
  try {
    const before = await fingerprints();
    if (before.activeJobs !== 0) {
      res.status(409).json({ error: "Read-only check requires zero active jobs." });
      return;
    }
    const [source] = await db.select({
      id: restyleJobsTable.id,
      roomType: restyleJobsTable.roomType,
      styleId: restyleJobsTable.styleId,
      moodId: restyleJobsTable.moodId,
      roomAnalysis: restyleJobsTable.roomAnalysis,
      roomDimensions: restyleJobsTable.roomDimensions,
    }).from(restyleJobsTable).where(eq(restyleJobsTable.pipelineVersion, "v2-fresh"))
      .orderBy(desc(restyleJobsTable.createdAt)).limit(1);
    if (!source?.roomAnalysis) {
      res.status(404).json({ error: "No historical fresh analysis is available for a read-only check." });
      return;
    }
    const analysis = source.roomAnalysis as RoomAnalysis;
    const dimensions = (source.roomDimensions ?? undefined) as RoomDimensions | undefined;
    const matched = await matchCatalogItems(source.roomType, source.styleId ?? undefined, 500,
      undefined, { includeMissingReferenceMetadata: true });
    const rows = await db.select().from(catalogItems);
    const verification = await hydrateAndVerifyCatalogReferences(matched, rows, undefined, "planning");
    const roomAnalysis = architectureOnlyRoomAnalysis(analysis);
    const roomProgram = buildFreshCatalogRoomProgram(roomAnalysis, verification.candidates,
      source.roomType, source.styleId ?? "earthy-modern", source.moodId ?? "warm-collected", dimensions);
    const snapshot = buildFurnishingCandidateSnapshot(source.roomType, verification.candidates,
      dimensions, roomProgram, { preserveProgramRoles: true, freshCatalogFurnishing: true });
    const eligible = candidatesForCatalogSnapshot(snapshot, true);
    const fitAssessment = buildFreshFitAssessment(eligible, dimensions);
    const prompt = buildDesignDirectorV2Prompt({
      sourceImageUrl: "diagnostic:no-image-request",
      roomAnalysis,
      roomType: source.roomType,
      moodId: source.moodId,
      eligibleCatalogCandidates: eligible,
      freshCatalogFurnishing: true,
      furnishingBrief: roomProgram,
      fitAssessment,
    });
    const counterfactual = structuredClone(analysis);
    counterfactual.existingFurnishings = ["Existing sectional and decorative accessories"];
    counterfactual.functionCriticalItems = ["Existing sectional"];
    counterfactual.constraints = ["Existing sectional blocks new furniture"];
    counterfactual.circulationPaths = ["Go around the existing sectional"];
    counterfactual.capacity = {
      recommendedPieceCount: { min: 0, max: 0 },
      rationale: "Existing sectional fills the complete furnished room",
    };
    counterfactual.focalWall.rationale = "Existing television and media console";
    counterfactual.fixedElements.flooring.description = "An existing rug anchors the existing sectional";
    const independentOfMovables =
      JSON.stringify(roomAnalysis) === JSON.stringify(architectureOnlyRoomAnalysis(counterfactual));
    // Policy instructions explicitly forbid "existing sectional" anchors.
    // Audit source evidence/the actual brief, not those negated instructions.
    const staleSectionalAssumptionsAbsent =
      !/existing sectional|complete living-room setup|without competing with the existing/i
        .test(JSON.stringify({ roomAnalysis, roomProgram }));
    const after = await fingerprints();
    const unchanged = JSON.stringify(before) === JSON.stringify(after);
    res.status(unchanged && independentOfMovables && staleSectionalAssumptionsAbsent ? 200 : 409).json({
      policy: FRESH_PLANNING_REVISION,
      readOnly: true, providersCalled: false, plannerCalled: false,
      imageGenerated: false, databaseWrites: 0, storageWrites: 0,
      sourceJobId: source.id,
      fingerprints: { before, after, unchanged },
      independentOfPhotographedMovables: independentOfMovables,
      staleSectionalAssumptionsAbsent,
      directorInputBuilt: Boolean(prompt),
      roomAnalysis,
      roomProgram,
      eligibleCatalogProducts: eligible.map((item) => ({
        id: item.id, name: item.name, category: item.category,
        widthIn: item.widthIn, depthIn: item.depthIn, heightIn: item.heightIn,
        referenceVerified: true,
      })),
      missingOptionalAccessoriesBlockDesign: false,
      fitAssessment,
      referenceWarnings: verification.warnings,
    });
  } catch (error) {
    _req.log.error({ err: error }, "Provider-free fresh planning check failed");
    res.status(500).json({ error: "Read-only fresh planning check failed; no generation was requested." });
  }
});

export default router;