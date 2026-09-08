import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import type {
  CatalogGradeReference,
  PipelineLogger,
  RequiredVisibleInterventionExpectation,
} from "../lib/interiorRestyle.js";
import { gradePostRenderQuality } from "../lib/interiorRestyle.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { editRoomWithReferences } from "../lib/openaiImage.js";
import type { DesignDirectorPlan } from "../lib/designDirectorPlanV2.js";
import { compileV2RendererInput } from "../lib/designDirectorRendererV2.js";

const ORIGINAL_RETENTION_WORDING =
  "Keep exactly the Substantial dark-wood desk, White ergonomic task chair, monitor, and black monitor arm.";
const APPROVED_RETENTION_WORDING =
  "Retain the existing substantial dark-wood desk, white ergonomic task chair, monitor, and black monitor arm.";

const args = process.argv.slice(2).filter((argument) => argument !== "--");
const [validationReportPath, compilerReportPath] = args;
if (!validationReportPath || !compilerReportPath) {
  throw new Error("Pass the Step 4 validation report and approved Step 5 compiler report paths");
}
const workspaceRoot = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();
const resolveWorkspacePath = (filePath: string) =>
  path.isAbsolute(filePath) ? filePath : path.resolve(workspaceRoot, filePath);
const readImmutableJson = async <T>(filePath: string): Promise<{
  parsed: T;
  sha256: string;
}> => {
  const bytes = await fs.readFile(resolveWorkspacePath(filePath));
  return {
    parsed: JSON.parse(bytes.toString("utf8")) as T,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
};

type ValidationReport = {
  sourceJobId: string;
  sourcePlanReportPath: string;
  correctionUsed: boolean;
  finalValidatedDesignDirectorPlan: DesignDirectorPlan | null;
  events?: Array<{ message?: string; fields?: Record<string, unknown> }>;
};
type CompilerReport = {
  exactFinalRendererPrompt: string;
  wordCount: number;
  acceptance?: Record<string, boolean>;
};
type InitialPlanReport = {
  latencyMs?: number;
  provider?: string;
};

const validationArtifact = await readImmutableJson<ValidationReport>(validationReportPath);
const compilerArtifact = await readImmutableJson<CompilerReport>(compilerReportPath);
const validation = validationArtifact.parsed;
const compiler = compilerArtifact.parsed;
if (!validation.finalValidatedDesignDirectorPlan) {
  throw new Error("Step 4 report has no final validated V2 DesignDirectorPlan");
}
if (!compiler.acceptance || Object.values(compiler.acceptance).some((value) => value !== true) &&
  compiler.acceptance.imageGenerationInvoked !== false) {
  throw new Error("Step 5 compiler report did not pass acceptance");
}
const initialPlanArtifact = await readImmutableJson<InitialPlanReport>(
  validation.sourcePlanReportPath,
);
const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, validation.sourceJobId))
  .limit(1);
if (!job || job.roomType !== "home-office") {
  throw new Error("Persisted office source job is required");
}

const events: Array<{ message: string; fields: unknown }> = [];
const log: PipelineLogger = {
  info(fields, message) {
    events.push({ message, fields });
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
  plan: validation.finalValidatedDesignDirectorPlan,
  originalRoomImage: sourceImageUrl,
  eligibleCatalogCandidates: candidates,
});
if (compilation.prompt !== compiler.exactFinalRendererPrompt) {
  throw new Error("Approved Step 5 prompt does not match the final validated plan compilation");
}
const retentionOccurrences = compilation.prompt.split(ORIGINAL_RETENTION_WORDING).length - 1;
if (retentionOccurrences !== 1) {
  throw new Error(`Expected exactly one approved retention sentence; found ${retentionOccurrences}`);
}
const rendererPrompt = compilation.prompt.replace(
  ORIGINAL_RETENTION_WORDING,
  APPROVED_RETENTION_WORDING,
);
if (rendererPrompt === compilation.prompt) {
  throw new Error("Required Step 6 retention wording adjustment was not applied");
}
const rendererPromptWordCount = rendererPrompt.trim().split(/\s+/).filter(Boolean).length;
if (rendererPromptWordCount !== compiler.wordCount) {
  throw new Error("Step 6 wording adjustment unexpectedly changed renderer prompt word count");
}
if (compilation.references.length !== 3 ||
  compilation.references[0]?.kind !== "original-room" ||
  !/Ceramic Lamp Base Black/i.test(compilation.references[1]?.label ?? "") ||
  !/Burlap Tapered Lamp Shade Brown/i.test(compilation.references[2]?.label ?? "")) {
  throw new Error("V2 reference order must be original room, lamp base, then lamp shade");
}

const expectations: RequiredVisibleInterventionExpectation[] = [
  {
    expectedDescription:
      "the selected ceramic lamp base and tapered burlap shade combined as one complete plug-in desk lamp",
  },
  {
    expectedDescription:
      "the existing substantial dark-wood desk, white ergonomic task chair, monitor, and black monitor arm retained and recognizable",
  },
  {
    expectedDescription:
      "warm bone walls, deeper grayed moss-teal paneling with preserved profiles, and a medium-walnut wood cap",
  },
  {
    expectedDescription:
      "the small tree print replaced by one larger vertical abstract artwork on the left wall",
  },
  {
    expectedDescription:
      "one medium sculptural floor plant in a dark vessel at the back-left, clear of the chair zone and paneling",
  },
  {
    expectedDescription:
      "visible clutter removed, printer and supplies organized beneath the desk, and workstation cables concealed",
  },
];
const selectedProductsById = new Map(candidates.flatMap((candidate) =>
  candidate.id ? [[candidate.id, candidate] as const] : []));
const catalogReferences: CatalogGradeReference[] =
  validation.finalValidatedDesignDirectorPlan.catalogSelections.map((selection, index) => {
    const candidate = selectedProductsById.get(selection.productId);
    const reference = compilation.references[index + 1];
    if (!candidate || !reference || reference.kind !== "selected-catalog-product") {
      throw new Error(`Missing selected catalog reference for ${selection.productId}`);
    }
    return {
      productId: selection.productId,
      productName: candidate.name,
      requiredRole: selection.role,
      url: reference.source,
      prominent: true,
    };
  });

const runStartedAt = new Date().toISOString();
const runId = `${runStartedAt.replace(/[:.]/g, "-")}-${job.id.slice(0, 8)}`;
const imagePath = `reports/design-director-v2-render-office-${runId}.png`;
const reportPath = `reports/design-director-v2-render-office-${runId}.json`;
const resolvedImagePath = resolveWorkspacePath(imagePath);
const resolvedReportPath = resolveWorkspacePath(reportPath);
await fs.mkdir(path.dirname(resolvedImagePath), { recursive: true });
await Promise.all([
  fs.access(resolvedImagePath).then(
    () => { throw new Error(`Immutable image path already exists: ${imagePath}`); },
    () => undefined,
  ),
  fs.access(resolvedReportPath).then(
    () => { throw new Error(`Immutable report path already exists: ${reportPath}`); },
    () => undefined,
  ),
]);

log.info({
  pipelineVersion: "v2",
  candidateCount: 1,
  autoRegenerationEnabled: false,
  rendererPromptWordCount,
  referenceManifest: compilation.redactedReferenceManifest,
}, "Starting the single Design Director V2 acceptance render");

// Deliberately the only image-generation invocation in this acceptance runner.
const generated = await editRoomWithReferences(
  compilation.references[0]!.source,
  compilation.references.slice(1).map((reference) => reference.source),
  rendererPrompt,
);
const generatedImageSha256 = createHash("sha256").update(generated.buffer).digest("hex");
await fs.writeFile(resolvedImagePath, generated.buffer, { flag: "wx" });

const postRenderQuality = await gradePostRenderQuality(
  sourceImageUrl,
  `data:${generated.contentType};base64,${generated.buffer.toString("base64")}`,
  "Earthy Modern",
  expectations,
  log,
  catalogReferences,
);
const intervention = (pattern: RegExp) =>
  postRenderQuality?.requiredVisibleInterventions.find((item) =>
    pattern.test(item.expectedDescription)) ?? null;
const correctionLatencyMs = validation.events?.find((event) =>
  event.message === "Completed the single Design Director V2 objective correction")
  ?.fields?.latencyMs;
const initialPlanningLatencyMs =
  typeof initialPlanArtifact.parsed.latencyMs === "number"
    ? initialPlanArtifact.parsed.latencyMs
    : null;
const correctionPlanningLatencyMs =
  typeof correctionLatencyMs === "number" ? correctionLatencyMs : null;
const totalPlanningLatencyMs =
  initialPlanningLatencyMs !== null && (!validation.correctionUsed ||
    correctionPlanningLatencyMs !== null)
    ? initialPlanningLatencyMs + (correctionPlanningLatencyMs ?? 0)
    : null;
const totalPlanningCalls = 1 + (validation.correctionUsed ? 1 : 0);
const report = {
  reportType: "design-director-v2-single-render-acceptance",
  pipelineVersion: "v2",
  acceptanceStage: "single_render_and_report_only_qc",
  runId,
  runStartedAt,
  sourceJobId: job.id,
  sourceValidationReport: {
    path: validationReportPath,
    sha256: validationArtifact.sha256,
  },
  sourceCompilerReport: {
    path: compilerReportPath,
    sha256: compilerArtifact.sha256,
  },
  sourceInitialPlanReport: {
    path: validation.sourcePlanReportPath,
    sha256: initialPlanArtifact.sha256,
  },
  imagePath,
  generatedImageSha256,
  generatedContentType: generated.contentType,
  imageGeneration: {
    model: "openai/gpt-image-2",
    invocationCount: 1,
    candidateCount: 1,
    autoRegenerationEnabled: false,
    stoppedAfterThisImage: true,
  },
  rendererPrompt,
  rendererPromptWordCount,
  wordingAdjustment: {
    replaced: ORIGINAL_RETENTION_WORDING,
    with: APPROVED_RETENTION_WORDING,
    otherPromptChanges: false,
  },
  referenceManifest: compilation.redactedReferenceManifest,
  planning: {
    totalV2PlanningCalls: totalPlanningCalls,
    initialPlanningLatencyMs,
    correctionPlanningLatencyMs,
    totalV2PlanningLatencyMs: totalPlanningLatencyMs,
    initialProvider: initialPlanArtifact.parsed.provider ?? null,
    correctionUsed: validation.correctionUsed,
  },
  requestedAssessment: {
    architectureFidelity: postRenderQuality?.architectureFidelity ?? null,
    selectedCatalogProductFidelity: postRenderQuality?.catalogFidelity.map((finding) => ({
      ...finding,
      productName: selectedProductsById.get(finding.product_id)?.name ?? null,
    })) ?? null,
    lampBaseAndShadeCombinedIntoOneLamp:
      intervention(/combined as one complete plug-in desk lamp/i),
    exactRetainedFurnishingsRecognizable:
      intervention(/retained and recognizable/i),
    approvedFinishChangesRealized:
      intervention(/warm bone walls/i),
    artworkReplacementRealized:
      intervention(/vertical abstract artwork/i),
    floorPlantRealized:
      intervention(/sculptural floor plant/i),
    clutterAndCableCleanupRealized:
      intervention(/visible clutter removed/i),
    perceivedPrimaryStyle:
      postRenderQuality?.holisticStyleAssessment.perceivedPrimaryStyle ?? null,
    earthyModernConfidence:
      postRenderQuality?.holisticStyleAssessment.requestedStyleConfidence ?? null,
    overallCompositionStyleScore:
      postRenderQuality?.compositionStyleAssessment.score ?? null,
  },
  postRenderQualityStatus: postRenderQuality ? "completed" : "unavailable",
  postRenderQualityReport: postRenderQuality,
  events,
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolvedReportPath, serialized, { flag: "wx" });
const reportSha256 = createHash("sha256").update(serialized).digest("hex");
console.log(JSON.stringify({
  event: "design_director_v2_single_render_acceptance_complete",
  imagePath,
  generatedImageSha256,
  reportPath,
  reportSha256,
  rendererPromptWordCount,
  planning: report.planning,
  requestedAssessment: report.requestedAssessment,
  postRenderQualityStatus: report.postRenderQualityStatus,
  imageGeneration: report.imageGeneration,
}));
if (!postRenderQuality) process.exitCode = 1;