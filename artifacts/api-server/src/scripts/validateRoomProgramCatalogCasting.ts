import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import {
  buildFurnishingCandidateSnapshot,
  DEFAULT_MOOD_ID,
  type PipelineLogger,
} from "../lib/interiorRestyle.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";
import { generateRoomProgram, parseRoomProgramResponse } from "../lib/roomProgram.js";

const jobId = process.argv.slice(2).find((argument) => argument !== "--");
if (!jobId) throw new Error("Pass the persisted office job ID");

const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, jobId))
  .limit(1);
if (!job || job.roomType !== "home-office" || !job.roomAnalysis) {
  throw new Error("Job does not contain a persisted home-office analysis");
}

const events: Array<{ message: string; fields: unknown }> = [];
const log: PipelineLogger = {
  info(fields, message) {
    events.push({ message, fields });
    console.log(JSON.stringify({ message, fields }));
  },
};
const roomAnalysis = job.roomAnalysis as RoomAnalysis;
const dimensions = job.roomDimensions && typeof job.roomDimensions === "object"
  ? job.roomDimensions as { widthFt?: number; lengthFt?: number; ceilingHeightFt?: number }
  : undefined;

// One V1 planning invocation. Provider retries remain the normal bounded parser
// recovery inside generateRoomProgram; this script never invokes layout or image generation.
const replayPath = process.env.ROOM_PROGRAM_RAW_PATH;
const roomProgram = replayPath
  ? parseRoomProgramResponse(
      await fs.readFile(replayPath, "utf8"),
      roomAnalysis,
      job.styleId ?? undefined,
      job.moodId ?? DEFAULT_MOOD_ID,
      dimensions,
    )
  : await generateRoomProgram(
      roomAnalysis,
      job.roomType,
      job.styleId ?? undefined,
      job.moodId ?? DEFAULT_MOOD_ID,
      dimensions,
      log,
    );
if (!roomProgram) {
  throw new Error("Fresh RoomProgram generation failed; catalog casting was not attempted");
}

const catalogCandidates = await matchCatalogItems(
  job.roomType,
  job.styleId ?? undefined,
  500,
  log,
);
const snapshot = buildFurnishingCandidateSnapshot(
  job.roomType,
  catalogCandidates,
  dimensions,
  roomProgram,
);
const acceptedProducts = (snapshot.initialSelections ?? []).flatMap((selection) => {
  const candidate = snapshot.requirements
    .find((requirement) => requirement.requiredCategory === selection.requiredCategory)
    ?.alternatives.find((item) => item.id === selection.productId);
  return candidate
    ? [{
        roleId: selection.requiredCategory,
        productId: candidate.id ?? null,
        productName: candidate.name,
        category: candidate.category,
        widthIn: candidate.widthIn ?? null,
        depthIn: candidate.depthIn ?? null,
        heightIn: candidate.heightIn ?? null,
      }]
    : [];
});
const perRole = (snapshot.castingDiagnostics ?? []).map((diagnostic) => ({
  ...diagnostic,
  acceptedCandidates: (diagnostic.candidates ?? []).filter((candidate) => candidate.accepted),
  rejectedCandidates: (diagnostic.candidates ?? []).filter((candidate) =>
    candidate.rejectionReasons.length > 0),
}));
const preservedFunctionRoles = roomProgram.roles
  .filter((role) => role.roleIntent === "preserve_existing_function");
const catalogOpportunityRoles = roomProgram.roles
  .filter((role) => role.roleIntent === "catalog_opportunity" ||
    role.roleIntent === "optional_catalog_upgrade");
const rolesSent = snapshot.roleSelectionDiagnostics?.rolesSentToCatalogMatching ?? [];
const preservationLeak = preservedFunctionRoles.filter((role) => rolesSent.includes(role.id));
if (preservationLeak.length > 0) {
  throw new Error(`Preserved functions leaked into catalog matching: ${preservationLeak.map((role) => role.id).join(", ")}`);
}

const acceptanceRunStartedAt = new Date().toISOString();
const acceptanceRunId = `${acceptanceRunStartedAt.replace(/[:.]/g, "-")}-${jobId.slice(0, 8)}`;
const reportPath = `reports/room-program-catalog-casting-${acceptanceRunId}.json`;
const report = {
  event: "room_program_catalog_casting_acceptance_complete",
  acceptanceRunId,
  jobId,
  stoppedBeforeImageGeneration: true,
  imageGenerationInvoked: false,
  sourceFacts: {
    roomType: roomAnalysis.observedRoomType,
    existingFurnishings: roomAnalysis.existingFurnishings,
    functionCriticalItems: roomAnalysis.functionCriticalItems ?? [],
    windows: roomAnalysis.openings.windows,
    doors: roomAnalysis.openings.doors,
    estimatedCeilingHeightFt: roomAnalysis.estimatedCeilingHeightFt,
    flooring: roomAnalysis.fixedElements.flooring,
    wallFinish: roomAnalysis.fixedElements.wallFinish,
    permanentFeatures: roomAnalysis.fixedElements.permanentFeatures,
  },
  roomProgram,
  preservedFunctionRoles,
  catalogOpportunityRoles,
  candidateCatalogOpportunities:
    snapshot.roleSelectionDiagnostics?.candidateCatalogOpportunities ?? [],
  exactRolesSentToCatalogMatching: rolesSent,
  rolesSkippedBecauseFunctionExists:
    snapshot.roleSelectionDiagnostics?.rolesSkippedBecauseFunctionExists ?? [],
  catalogCandidatesFoundPerRole: perRole.map((role) => ({
    roleId: role.roleId,
    acceptedCandidates: role.acceptedCandidates,
  })),
  rejectedCandidatesPerRole: perRole.map((role) => ({
    roleId: role.roleId,
    rejectedCandidates: role.rejectedCandidates,
  })),
  finalAcceptedProductSet: acceptedProducts,
  catalogGenuinelyHadNoAcceptedOpportunity: acceptedProducts.length === 0,
  planningEvents: events,
};
await fs.mkdir("reports", { recursive: true });
await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({
  event: report.event,
  acceptanceRunId,
  report: reportPath,
  stoppedBeforeImageGeneration: true,
  preservedFunctionRoleIds: preservedFunctionRoles.map((role) => role.id),
  catalogOpportunityRoleIds: catalogOpportunityRoles.map((role) => role.id),
  exactRolesSentToCatalogMatching: rolesSent,
  acceptedProducts,
}));
