import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import type { PipelineLogger } from "../lib/interiorRestyle.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";
import {
  configuredDesignDirectorV2Provider,
  designDirectorCatalogFacts,
} from "../lib/designDirectorProviderV2.js";

const jobId = process.argv.slice(2).find((argument) => argument !== "--");
if (!jobId) throw new Error("Pass the persisted office job ID");
const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, jobId))
  .limit(1);
if (!job || job.roomType !== "home-office" || !job.roomAnalysis) {
  throw new Error("Persisted office job with room analysis is required");
}
const events: Array<{ message: string; fields: unknown }> = [];
const log: PipelineLogger = {
  info(fields, message) {
    events.push({ message, fields });
    console.log(JSON.stringify({ message, fields }));
  },
};
const storage = new ObjectStorageService();
const sourceImageUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);
const candidates = await matchCatalogItems(
  job.roomType,
  job.styleId ?? "earthy-modern",
  500,
  log,
);
const result = await configuredDesignDirectorV2Provider().createPlan({
  sourceImageUrl,
  roomAnalysis: job.roomAnalysis as RoomAnalysis,
  roomType: job.roomType,
  customerRequest: "Create the strongest finished North + Neighbor home office.",
  moodId: job.moodId,
  eligibleCatalogCandidates: candidates,
}, log);
const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${jobId.slice(0, 8)}`;
const reportPath = `reports/design-director-v2-office-${runId}.json`;
await fs.mkdir("reports", { recursive: true });
await fs.writeFile(reportPath, `${JSON.stringify({
  pipelineVersion: "v2",
  sourceJobId: jobId,
  stoppedBeforeRendering: true,
  imageGenerationInvoked: false,
  provider: result.provider,
  latencyMs: result.latencyMs,
  eligibleCatalogCandidateCount: candidates.length,
  eligibleCatalogCandidates: candidates.map(designDirectorCatalogFacts),
  designDirectorPlan: result.plan,
}, null, 2)}\n`);
console.log(JSON.stringify({
  event: "design_director_v2_office_complete",
  reportPath,
  provider: result.provider,
  latencyMs: result.latencyMs,
  plan: result.plan,
}));