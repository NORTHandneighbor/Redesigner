import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import type { PipelineLogger } from "../lib/interiorRestyle.js";
import type { DesignDirectorPlan } from "../lib/designDirectorPlanV2.js";
import {
  compileV2RendererInput,
  logV2RendererReferenceManifest,
} from "../lib/designDirectorRendererV2.js";

const args = process.argv.slice(2).filter((argument) => argument !== "--");
const [validationReportPath] = args;
if (!validationReportPath) {
  throw new Error("Pass the Step 4 V2 validation report path");
}
const workspaceRoot = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();
const resolvedValidationReportPath = path.isAbsolute(validationReportPath)
  ? validationReportPath
  : path.resolve(workspaceRoot, validationReportPath);
const validationReport = JSON.parse(
  await fs.readFile(resolvedValidationReportPath, "utf8"),
) as {
  sourceJobId: string;
  finalValidatedDesignDirectorPlan: DesignDirectorPlan | null;
};
if (!validationReport.finalValidatedDesignDirectorPlan) {
  throw new Error("Step 4 report has no final validated DesignDirectorPlan");
}
const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, validationReport.sourceJobId))
  .limit(1);
if (!job || job.roomType !== "home-office") {
  throw new Error("Persisted office source job is required");
}
const log: PipelineLogger = {
  info(fields, message) {
    console.log(JSON.stringify({ message, fields }));
  },
};
const candidates = await matchCatalogItems(
  job.roomType,
  job.styleId ?? "earthy-modern",
  500,
  log,
);
const storage = new ObjectStorageService();
const sourceImageUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);
const compilation = compileV2RendererInput({
  plan: validationReport.finalValidatedDesignDirectorPlan,
  originalRoomImage: sourceImageUrl,
  eligibleCatalogCandidates: candidates,
});
logV2RendererReferenceManifest(compilation, log);

const selectedIds = new Set(
  validationReport.finalValidatedDesignDirectorPlan.catalogSelections
    .map((selection) => selection.productId),
);
const rejectedCandidates = candidates.filter((candidate) =>
  !candidate.id || !selectedIds.has(candidate.id));
const rejectedProductsPresent = rejectedCandidates.filter((candidate) =>
  compilation.prompt.toLowerCase().includes(candidate.name.toLowerCase()));
const forbiddenV1Terms = [
  "RoomProgram",
  "room program",
  "layoutPlan",
  "layout plan",
  "compositionPlan",
  "composition plan",
  "roleId",
  "requiredCategory",
  "foregroundGrounding",
  "verticalBalance",
  "compositionRichness",
  "scaleDistribution",
  "styleCounterbalance",
];
const forbiddenInternalTerms = [
  "productId",
  "normalizedX",
  "normalizedWidth",
  "coordinate",
  "evidenceId",
  "validation",
  "objective conflict",
  "schema",
];
const findTerms = (terms: string[]) => terms.filter((term) =>
  compilation.prompt.toLowerCase().includes(term.toLowerCase()));
const uuidMatches = compilation.prompt.match(
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
) ?? [];
const v1TermsPresent = findTerms(forbiddenV1Terms);
const internalTermsPresent = findTerms(forbiddenInternalTerms);
const referenceProductIds = compilation.references.flatMap((reference) =>
  reference.productId ? [reference.productId] : []);
const selectedReferenceOrderCorrect =
  referenceProductIds.length === selectedIds.size &&
  referenceProductIds.every((productId, index) =>
    productId === validationReport.finalValidatedDesignDirectorPlan!
      .catalogSelections[index]?.productId);
const acceptance = {
  promptWordCountInTargetRange:
    compilation.wordCount >= 200 && compilation.wordCount <= 325,
  rejectedProductsAbsent: rejectedProductsPresent.length === 0,
  onlySelectedProductReferences:
    referenceProductIds.every((id) => selectedIds.has(id)) &&
    referenceProductIds.length === selectedIds.size,
  supportingDesignExcludedFromProductReferences:
    compilation.references.every((reference) =>
      reference.kind !== "selected-catalog-product" ||
      Boolean(reference.productId && selectedIds.has(reference.productId))),
  selectedReferenceOrderCorrect,
  v1PlanningMetadataAbsent: v1TermsPresent.length === 0,
  internalIdsAbsent: uuidMatches.length === 0,
  coordinatesAbsent:
    !compilation.prompt.toLowerCase().includes("coordinate"),
  normalizedCoordinatesAbsent:
    !compilation.prompt.toLowerCase().includes("normalized") &&
    !compilation.prompt.toLowerCase().includes("coordinate"),
  evidenceIdsAbsent:
    !compilation.prompt.toLowerCase().includes("evidence"),
  validationTerminologyAbsent:
    !compilation.prompt.toLowerCase().includes("validation") &&
    !compilation.prompt.toLowerCase().includes("objective conflict"),
  allForbiddenInternalTermsAbsent: internalTermsPresent.length === 0,
  stoppedBeforeRendering: true,
  imageGenerationInvoked: false,
};
const report = {
  pipelineVersion: "v2",
  acceptanceStage: "renderer_compiler",
  sourceJobId: validationReport.sourceJobId,
  sourceValidationReportPath: validationReportPath,
  exactFinalRendererPrompt: compilation.prompt,
  wordCount: compilation.wordCount,
  referenceImageManifest: compilation.redactedReferenceManifest,
  supportingDesign:
    validationReport.finalValidatedDesignDirectorPlan.supportingDesign,
  wholeRoomCompositionAssessment:
    validationReport.finalValidatedDesignDirectorPlan
      .wholeRoomAssessment.compositionAssessment,
  shopTheLookProvenance: {
    shoppableSource: "catalogSelections",
    supportingDesignExcluded: true,
  },
  acceptance,
  diagnostics: {
    rejectedProductNamesPresent: rejectedProductsPresent.map((item) => item.name),
    v1TermsPresent,
    internalTermsPresent,
    uuidMatches,
  },
};
const failedChecks = Object.entries(acceptance)
  .filter(([name, passed]) =>
    name === "imageGenerationInvoked" ? passed !== false : passed !== true)
  .map(([name]) => name);
const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${job.id.slice(0, 8)}`;
const reportPath =
  `reports/design-director-v2-renderer-compiler-office-${runId}.json`;
const resolvedReportPath = path.resolve(workspaceRoot, reportPath);
await fs.mkdir(path.dirname(resolvedReportPath), { recursive: true });
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolvedReportPath, serialized);
const sha256 = createHash("sha256").update(serialized).digest("hex");
console.log(JSON.stringify({
  event: failedChecks.length === 0
    ? "design_director_v2_renderer_compiler_acceptance_complete"
    : "design_director_v2_renderer_compiler_acceptance_failed",
  reportPath,
  sha256,
  exactFinalRendererPrompt: compilation.prompt,
  wordCount: compilation.wordCount,
  referenceImageManifest: compilation.redactedReferenceManifest,
  acceptance,
  failedChecks,
}));
if (failedChecks.length > 0) process.exitCode = 1;