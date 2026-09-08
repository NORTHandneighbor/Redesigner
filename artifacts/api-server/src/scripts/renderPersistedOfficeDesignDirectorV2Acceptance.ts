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
import { validateGeneratedImage } from "../lib/technicalImageQuality.js";
import { assessV2VisualAcceptance } from "../lib/designDirectorV2VisualAcceptance.js";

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
  approvedPlanSha256: string;
  sourceValidationReportSha256: string;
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
if (!compiler.acceptance || Object.entries(compiler.acceptance).some(([key, value]) =>
  key === "imageGenerationInvoked" ? value !== false : value !== true)) {
  throw new Error("Step 5 compiler report did not pass acceptance");
}
const approvedPlanSha256 = createHash("sha256")
  .update(JSON.stringify(validation.finalValidatedDesignDirectorPlan)).digest("hex");
if (compiler.sourceValidationReportSha256 !== validationArtifact.sha256 ||
  compiler.approvedPlanSha256 !== approvedPlanSha256) {
  throw new Error("Compiler and approved plan are not the same immutable acceptance pair");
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
// The approved bytes, not a rewritten or summarized prompt, go to GPT Image 2.
const rendererPrompt = compiler.exactFinalRendererPrompt;
const rendererPromptWordCount = rendererPrompt.trim().split(/\s+/).filter(Boolean).length;
if (rendererPromptWordCount !== compiler.wordCount || rendererPromptWordCount !== 298) {
  throw new Error("This acceptance render requires the exact approved 298-word prompt");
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
      "the exact selected black ceramic lamp base and burlap shade assembled as one complete lamp on the low walnut credenza",
  },
  {
    expectedDescription:
      "the existing substantial wood desk, monitor and monitor arm retained, with the white task chair replaced by mushroom or camel woven ergonomic seating",
  },
  {
    expectedDescription:
      "the low closed walnut credenza against the lower right paneled wall, with a tall olive tree at its far right and generous paneling exposed",
  },
  {
    expectedDescription:
      "the small tree print replaced by a large vertical textural abstract on the white wall",
  },
  {
    expectedDescription:
      "the ring light removed and a compact articulated blackened-bronze task lamp at the rear-left of the desk",
  },
  {
    expectedDescription:
      "the workstation decluttered, cables concealed, printer and supplies discreet, with clear right-side circulation, no area rug and no ceiling fixture",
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
const manifestPath = `reports/design-director-v2-render-office-${runId}.manifest.json`;
const attemptPath = `reports/design-director-v2-render-once-${compilerArtifact.sha256}.json`;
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
// Acquire before submitting the provider request. Even an uncertain network
// outcome cannot lead a rerun of this approved artifact to submit another image.
await fs.writeFile(resolveWorkspacePath(attemptPath), `${JSON.stringify({
  runId, runStartedAt, sourceCompilerSha256: compilerArtifact.sha256,
  imagePath, reportPath, manifestPath, plannedImageGenerationCount: 1,
  autoRegenerationEnabled: false,
}, null, 2)}\n`, { flag: "wx" });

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
await fs.writeFile(resolveWorkspacePath(imagePath.replace(/\.png$/, ".receipt.json")), `${JSON.stringify({
  runId, imagePath, generatedImageSha256, reportPath, imageGenerationCount: 1,
  rendererPromptSha256: createHash("sha256").update(rendererPrompt).digest("hex"),
}, null, 2)}\n`, { flag: "wx" });
log.info({ imagePath, generatedImageSha256, imageGenerationCount: 1 },
  "Single image preserved; beginning report-only QC without regeneration");
const generatedDataUrl = `data:${generated.contentType};base64,${generated.buffer.toString("base64")}`;
const qcErrors: Array<{ stage: string; error: string }> = [];
const captureQc = async <T>(stage: string, work: () => Promise<T>): Promise<T | null> => {
  try { return await work(); }
  catch (error) {
    qcErrors.push({ stage, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
};
const [technicalQuality, postRenderQuality, visualAcceptance] = await Promise.all([
  captureQc("technical_pixel_checks", () => validateGeneratedImage(generated.buffer)),
  captureQc("standard_post_render_qc", () => gradePostRenderQuality(
    sourceImageUrl, generatedDataUrl, "Earthy Modern", expectations, log, catalogReferences,
  )),
  captureQc("separate_visual_acceptance", () => assessV2VisualAcceptance({
    originalImageUrl: sourceImageUrl,
    generatedImageDataUrl: generatedDataUrl,
    lampBaseUrl: compilation.references[1]!.source,
    lampShadeUrl: compilation.references[2]!.source,
    approvedPrompt: rendererPrompt,
  })),
]);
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
  reportPath,
  manifestPath,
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
  rendererPromptSha256: createHash("sha256").update(rendererPrompt).digest("hex"),
  approvedPlanSha256,
  promptModified: false,
  planModified: false,
  newPlanningCallsForThisRender: 0,
  referenceManifest: compilation.redactedReferenceManifest,
  planning: {
    totalV2PlanningCalls: totalPlanningCalls,
    initialPlanningLatencyMs,
    correctionPlanningLatencyMs,
    totalV2PlanningLatencyMs: totalPlanningLatencyMs,
    initialProvider: initialPlanArtifact.parsed.provider ?? null,
    correctionUsed: validation.correctionUsed,
  },
  requestedAssessment: visualAcceptance,
  technicalQuality,
  postRenderQualityStatus: postRenderQuality ? "completed" : "unavailable",
  postRenderQualityReport: postRenderQuality,
  qcErrors,
  events,
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolvedReportPath, serialized, { flag: "wx" });
const reportSha256 = createHash("sha256").update(serialized).digest("hex");
await fs.writeFile(resolveWorkspacePath(manifestPath), `${JSON.stringify({
  runId,
  image: { path: imagePath, sha256: generatedImageSha256 },
  report: { path: reportPath, sha256: reportSha256 },
  sourceCompilerReport: { path: compilerReportPath, sha256: compilerArtifact.sha256 },
  imageGenerationCount: 1,
}, null, 2)}\n`, { flag: "wx" });
await Promise.all([resolvedImagePath, resolvedReportPath, resolveWorkspacePath(manifestPath)]
  .map((filePath) => fs.chmod(filePath, 0o444)));
console.log(JSON.stringify({
  event: "design_director_v2_single_render_acceptance_complete",
  imagePath,
  generatedImageSha256,
  reportPath,
  reportSha256,
  manifestPath,
  rendererPromptWordCount,
  planning: report.planning,
  requestedAssessment: report.requestedAssessment,
  postRenderQualityStatus: report.postRenderQualityStatus,
  imageGeneration: report.imageGeneration,
}));
if (!postRenderQuality || !visualAcceptance || !technicalQuality) process.exitCode = 1;