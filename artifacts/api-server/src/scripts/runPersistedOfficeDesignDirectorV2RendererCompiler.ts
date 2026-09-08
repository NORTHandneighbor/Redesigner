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
  V2_RENDERER_SECTION_HEADINGS,
  V2_RENDERER_WORD_BUDGET,
} from "../lib/designDirectorRendererV2.js";
import { V2_OPERATIONAL_HARDWARE } from "../lib/designDirectorRendererV2Brief.js";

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
const validationReportText = await fs.readFile(resolvedValidationReportPath, "utf8");
const validationReport = JSON.parse(validationReportText) as {
  sourceJobId: string;
  finalValidatedDesignDirectorPlan: DesignDirectorPlan | null;
};
if (!validationReport.finalValidatedDesignDirectorPlan) {
  throw new Error("Step 4 report has no final validated DesignDirectorPlan");
}
const approvedPlanJson = JSON.stringify(validationReport.finalValidatedDesignDirectorPlan);
const approvedPlanSha256 = createHash("sha256").update(approvedPlanJson).digest("hex");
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
    compilation.wordCount >= V2_RENDERER_WORD_BUDGET.targetMinimum &&
    compilation.wordCount <= V2_RENDERER_WORD_BUDGET.targetMaximum,
  promptWithinHardMaximum: compilation.wordCount <= V2_RENDERER_WORD_BUDGET.hardMaximum,
  allFiveSectionsPresent: V2_RENDERER_SECTION_HEADINGS.every((heading) =>
    compilation.prompt.split("\n").filter((line) => line === heading).length === 1),
  architectureLockPreserved:
    /camera, crop, perspective, room geometry, openings, ceiling and permanent architecture exactly/.test(compilation.prompt),
  credenzaPreserved: /low closed walnut credenza/i.test(compilation.prompt),
  replacementTaskChairPreserved: /replace[^.]*white task chair[^.]*ergonomic[^.]*mushroom[^.]*camel/i.test(compilation.prompt),
  largerArtworkPreserved: /large[^.]*vertical[^.]*abstract/i.test(compilation.prompt),
  oliveTreePreserved: /tall olive tree[^.]*dark clay planter/i.test(compilation.prompt),
  ringLightRemovalPreserved: /remove[^.]*ring light/i.test(compilation.prompt),
  circulationPreserved: /clear[^.]*circulation/i.test(compilation.prompt),
  materialDirectionPreserved: /medium-to-dark walnut/i.test(compilation.prompt) &&
    /blackened bronze/i.test(compilation.prompt) && /teal/i.test(compilation.prompt),
  lightingDirectionPreserved: /daylight/i.test(compilation.prompt) &&
    /warm[^.]*ambient/i.test(compilation.prompt) && /focused[^.]*task lamp/i.test(compilation.prompt),
  catalogLampPreserved: /assemble[^.]*lamp/i.test(compilation.prompt) &&
    /lamp on the credenza/i.test(compilation.prompt),
  exactCatalogFidelityPreserved: /proportions, materials, texture, finish and construction exactly/i.test(compilation.prompt),
  operationalHardwareAbsent: !new RegExp(V2_OPERATIONAL_HARDWARE.source, "i").test(compilation.prompt),
  catalogRejectionReasoningAbsent: !/\b(?:rejected|rationale|because|catalog decisions)\b/i.test(compilation.prompt),
  approvedPlanUnchanged: approvedPlanJson === JSON.stringify(validationReport.finalValidatedDesignDirectorPlan),
  compiledWithoutDesignerOrSummarizer: true,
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
  sourceValidationReportSha256: createHash("sha256").update(validationReportText).digest("hex"),
  approvedPlanSha256,
  exactFinalRendererPrompt: compilation.prompt,
  wordCount: compilation.wordCount,
  referenceImageManifest: compilation.redactedReferenceManifest,
  includedMajorVisualTransformations: compilation.semanticSummary.includedMajorVisualTransformations,
  omittedOperationalDetails: compilation.semanticSummary.omittedOperationalDetails,
  omittedReasoningFields: [
    "catalogDecisions and rejection rationale", "designPurpose explanations",
    "wholeRoomAssessment", "validation results", "priority and transformation labels",
  ],
  semanticCompressionSteps: compilation.semanticSummary.compressionSteps,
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