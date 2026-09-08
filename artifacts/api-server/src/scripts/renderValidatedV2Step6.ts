import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { catalogItems, db, restyleJobsTable } from "@workspace/db";
import type {
  CatalogGradeReference,
  PipelineLogger,
  RequiredVisibleInterventionExpectation,
} from "../lib/interiorRestyle.js";
import { gradePostRenderQuality } from "../lib/interiorRestyle.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import {
  editRoomWithReferences,
  OPENAI_IMAGE_MODEL,
  outputSizeForSource,
} from "../lib/openaiImage.js";
import { validateGeneratedImage } from "../lib/technicalImageQuality.js";

const STEP_4_REPORT =
  "reports/design-director-v2-step-4-1-revalidation-2026-09-08T22-27-28-091Z-9eca11c8-1de65c58050e.json";
const STEP_5_1_REPORT =
  "reports/design-director-v2-step-5-1-renderer-compilation-2026-09-08T22-52-36-026Z-9eca11c8.json";
const PLAN_C_REPORT =
  "reports/design-director-v2-cross-room-office-2026-09-08T21-54-50-809Z-9eca11c8-032448eb5d87.raw.json";
const EARLIER_RENDER =
  "reports/design-director-v2-render-office-2026-09-08T04-14-11-918Z-9eca11c8.png";
const EXEMPLARS = [
  "design-references/nn-quality-reference-02.png",
  "design-references/nn-quality-reference-03.png",
  "design-references/nn-quality-reference-04.png",
] as const;
const OFFICE_JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const SELECTED_IDS = [
  "b271278c-ba8c-430a-9011-6cbf8a639c39",
  "d9fb520c-81e2-4102-b502-5c80b140db22",
] as const;
const EXPECTED = {
  planC: "1f706925e4016d83d47181d27e63752a4ed3d74100f1de2cdb9e503e5277798d",
  correctedPlan: "c78f73240926007c393c0021407c242d5c36f36490afb3005b7809c59d5d0bc4",
  step51Report: "f041336d2c3daab1048fb3e9be8379bdd63a08773ac126cd81c012176144671d",
  rendererPrompt: "288c9090cf7363146125c30187520c329fa4e4397130915b578484e58d7e09da",
};
const workspaceRoot = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();
const resolveWorkspacePath = (value: string) =>
  path.isAbsolute(value) ? value : path.resolve(workspaceRoot, value);
const sha256 = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const readArtifact = async <T>(filePath: string) => {
  const bytes = await fs.readFile(resolveWorkspacePath(filePath));
  return { bytes, parsed: JSON.parse(bytes.toString("utf8")) as T, sha256: sha256(bytes) };
};
const toDataUrl = async (filePath: string) => {
  const bytes = await fs.readFile(resolveWorkspacePath(filePath));
  const mime = filePath.endsWith(".png") ? "image/png" : "image/jpeg";
  return `data:${mime};base64,${bytes.toString("base64")}`;
};

type Step4Report = {
  sourceJobId: string;
  exactCorrectedPlan: { sha256: string; plan: { catalogSelections: Array<{
    productId: string;
    role: string;
  }> } };
  completeFinalValidationResult: { status: string };
};
type Step51Report = {
  reportType: string;
  sourcePlanC: { sha256: string };
  exactCorrectedPlanSha256: string;
  exactRendererPromptOutput: string;
  rendererPromptWordCount: number;
  imageReferenceManifest: Array<{ imageNumber: number; kind: string; label: string }>;
  acceptance: Record<string, boolean>;
  failedChecks: string[];
};
const [step4, step51, planC] = await Promise.all([
  readArtifact<Step4Report>(STEP_4_REPORT),
  readArtifact<Step51Report>(STEP_5_1_REPORT),
  readArtifact<Record<string, unknown>>(PLAN_C_REPORT),
]);
const prompt = step51.parsed.exactRendererPromptOutput;
if (
  step4.parsed.sourceJobId !== OFFICE_JOB_ID ||
  step4.parsed.completeFinalValidationResult.status !== "valid" ||
  step4.parsed.exactCorrectedPlan.sha256 !== EXPECTED.correctedPlan ||
  step51.sha256 !== EXPECTED.step51Report ||
  planC.sha256 !== EXPECTED.planC ||
  step51.parsed.sourcePlanC.sha256 !== EXPECTED.planC ||
  step51.parsed.exactCorrectedPlanSha256 !== EXPECTED.correctedPlan ||
  step51.parsed.reportType !== "v2-step-5-1-renderer-compilation" ||
  step51.parsed.rendererPromptWordCount !== 280 ||
  sha256(prompt) !== EXPECTED.rendererPrompt ||
  step51.parsed.failedChecks.length !== 0 ||
  Object.values(step51.parsed.acceptance).some((value) => value !== true)
) {
  throw new Error("Step 6 requires the exact immutable approved Plan C and Step 5.1 prompt");
}
if (
  step4.parsed.exactCorrectedPlan.plan.catalogSelections.length !== 2 ||
  SELECTED_IDS.some((id, index) =>
    step4.parsed.exactCorrectedPlan.plan.catalogSelections[index]?.productId !== id)
) {
  throw new Error("Step 6 selected catalog identities or order drifted");
}

const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, OFFICE_JOB_ID)).limit(1);
const selectedRows = await db.select().from(catalogItems)
  .where(inArray(catalogItems.id, [...SELECTED_IDS]));
if (!job || job.roomType !== "home-office" || selectedRows.length !== 2) {
  throw new Error("Step 6 requires the persisted office and both selected catalog rows");
}
const storage = new ObjectStorageService();
const sourceImageUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);
const rowsById = new Map(selectedRows.map((row) => [row.id, row]));
const productReferences: string[] = [];
for (const id of SELECTED_IDS) {
  const row = rowsById.get(id);
  if (!row) throw new Error(`Missing selected product ${id}`);
  const source = row.imageStorageKey
    ? await storage.getSignedDownloadUrl(row.imageStorageKey, 3600)
    : row.externalImageUrl;
  if (!source) throw new Error(`Selected product ${id} has no reference image`);
  productReferences.push(source);
}
const referenceManifest = [
  { imageNumber: 1, kind: "original-room", label: "Original room authority" },
  ...SELECTED_IDS.map((id, index) => ({
    imageNumber: index + 2,
    kind: "selected-catalog-product",
    productId: id,
    label: rowsById.get(id)!.name,
  })),
];
if (
  step51.parsed.imageReferenceManifest.length !== 3 ||
  referenceManifest.some((reference, index) =>
    reference.label !== step51.parsed.imageReferenceManifest[index]?.label)
) {
  throw new Error("Step 6 reference manifest drifted from Step 5.1");
}

const outputSize = await outputSizeForSource(sourceImageUrl);
const runStartedAt = new Date().toISOString();
const runId = `${runStartedAt.replace(/[:.]/g, "-")}-${job.id.slice(0, 8)}`;
const imagePath = `reports/design-director-v2-step-6-render-${runId}.png`;
const reportPath = `reports/design-director-v2-step-6-render-${runId}.json`;
const manifestPath = `reports/design-director-v2-step-6-render-${runId}.manifest.json`;
const receiptPath = imagePath.replace(/\.png$/, ".receipt.json");
const attemptPath = `reports/design-director-v2-step-6-render-once-${step51.sha256}.json`;
await fs.writeFile(resolveWorkspacePath(attemptPath), `${JSON.stringify({
  runId,
  runStartedAt,
  sourceStep51Report: { path: STEP_5_1_REPORT, sha256: step51.sha256 },
  rendererPromptSha256: EXPECTED.rendererPrompt,
  plannedGenerationCalls: 1,
  plannedCandidates: 1,
  automaticRegeneration: false,
  outputSize,
  references: referenceManifest,
}, null, 2)}\n`, { flag: "wx" });

// The only image-generation invocation in Step 6. There is deliberately no retry path.
const generated = await editRoomWithReferences(
  sourceImageUrl,
  productReferences,
  prompt,
  outputSize,
);
const generatedImageSha256 = sha256(generated.buffer);
await fs.writeFile(resolveWorkspacePath(imagePath), generated.buffer, { flag: "wx" });
await fs.writeFile(resolveWorkspacePath(receiptPath), `${JSON.stringify({
  runId,
  imagePath,
  generatedImageSha256,
  rendererPromptSha256: EXPECTED.rendererPrompt,
  imageGenerationCalls: 1,
  generatedCandidates: 1,
  automaticRegeneration: false,
}, null, 2)}\n`, { flag: "wx" });

const events: Array<{ message: string; fields: unknown }> = [];
const log: PipelineLogger = {
  info(fields, message) {
    events.push({ message, fields });
    console.log(JSON.stringify({ message, fields }));
  },
};
const generatedDataUrl =
  `data:${generated.contentType};base64,${generated.buffer.toString("base64")}`;
const catalogReferences: CatalogGradeReference[] = SELECTED_IDS.map((id, index) => ({
  productId: id,
  productName: rowsById.get(id)!.name,
  requiredRole: step4.parsed.exactCorrectedPlan.plan.catalogSelections[index]!.role,
  url: productReferences[index]!,
  prominent: true,
}));
const expectations: RequiredVisibleInterventionExpectation[] = [
  { expectedDescription: "original camera, room geometry, teal paneling, natural wood cap, substantial desk, monitor and monitor arm preserved" },
  { expectedDescription: "dark ergonomic task chair replacing the existing task chair" },
  { expectedDescription: "compact right-side residential guest vignette with low clay or tobacco chair and restrained cushion and wool throw" },
  { expectedDescription: "round travertine or dark-walnut pedestal table with the selected ceramic base and burlap shade assembled as one lamp" },
  { expectedDescription: "tall airy olive tree in a matte clay planter behind the guest chair" },
  { expectedDescription: "large abstract art replacing the small tree print on the white wall" },
  { expectedDescription: "blackened-metal plug-in desk task lamp at the desk rear-left" },
  { expectedDescription: "open carpet and circulation between workstation and guest zone, concealed clutter, no rug or ceiling fixture" },
];
const qcErrors: Array<{ stage: string; error: string }> = [];
const capture = async <T>(stage: string, callback: () => Promise<T>): Promise<T | null> => {
  try {
    return await callback();
  } catch (error) {
    qcErrors.push({ stage, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
};

const DIMENSIONS = [
  "architecturePreservation", "cameraPreservation", "roomGeometryPreservation",
  "tealPanelingPreservation", "existingDeskPreservation",
  "monitorPreservation", "monitorArmPreservation", "wholeRoomTransformation",
  "foregroundDepth", "middleGroundDepth", "backgroundDepth",
  "guestZoneRealization", "guestChairScale", "pedestalTableScale",
  "catalogLampPlacement", "oliveTreePlacement", "oliveTreeScale", "artworkScale",
  "taskChairReplacement", "deskTaskLampRealization", "openCirculation",
  "intentionalNegativeSpace", "softness", "materialLayering", "scaleVariation",
  "organicForm", "stylingRichness", "residentialCharacter",
  "earthyModernCharacter", "northNeighborDesignQuality", "lightingAtmosphere",
  "photorealism", "catalogLampBaseFidelity", "catalogShadeFidelity",
  "correctBaseShadeAssembly",
] as const;
const findingSchema = {
  type: "object",
  additionalProperties: false,
  required: ["status", "score", "rationale"],
  properties: {
    status: { type: "string", enum: ["pass", "partial", "fail", "uncertain"] },
    score: { type: "number", minimum: 0, maximum: 100 },
    rationale: { type: "string" },
  },
} as const;
const qualitativeSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "dimensions", "crossRoomPlanVsEarlierRender", "richerPlanSurvival",
    "finishedRoomReading", "exemplarQualityComparison", "remainingQualityGap",
  ],
  properties: {
    dimensions: {
      type: "object",
      additionalProperties: false,
      required: [...DIMENSIONS],
      properties: Object.fromEntries(DIMENSIONS.map((key) => [key, findingSchema])),
    },
    crossRoomPlanVsEarlierRender: {
      type: "object", additionalProperties: false,
      required: ["visiblyBetter", "rationale"],
      properties: { visiblyBetter: { type: "boolean" }, rationale: { type: "string" } },
    },
    richerPlanSurvival: {
      type: "object", additionalProperties: false,
      required: ["answer", "rationale"],
      properties: {
        answer: { type: "string", enum: ["yes", "partially", "no"] },
        rationale: { type: "string" },
      },
    },
    finishedRoomReading: {
      type: "object", additionalProperties: false,
      required: ["classification", "rationale"],
      properties: {
        classification: {
          type: "string",
          enum: ["professionally_designed_residential_interior", "mixed", "organized_office_with_added_objects"],
        },
        rationale: { type: "string" },
      },
    },
    exemplarQualityComparison: {
      type: "object", additionalProperties: false,
      required: ["composition", "spatialLayering", "softness", "materialRichness", "scale", "visualHierarchy", "styling", "negativeSpace", "atmosphere", "residentialCompleteness"],
      properties: Object.fromEntries([
        "composition", "spatialLayering", "softness", "materialRichness", "scale",
        "visualHierarchy", "styling", "negativeSpace", "atmosphere", "residentialCompleteness",
      ].map((key) => [key, { type: "string" }])),
    },
    remainingQualityGap: { type: "string" },
  },
} as const;
const responseText = (payload: unknown) => {
  const content = (payload as { choices?: Array<{ message?: { content?: unknown } }> })
    .choices?.[0]?.message?.content;
  return Array.isArray(content)
    ? content.map((part) => typeof part === "string" ? part :
      part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
        ? String((part as { text: string }).text) : "").join("")
    : String(content ?? "");
};
const assessQualitatively = async () => {
  const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  if (!token || !baseUrl) throw new Error("Managed vision evaluator is not configured");
  const [earlier, ...exemplars] = await Promise.all([
    toDataUrl(EARLIER_RENDER),
    ...EXEMPLARS.map(toDataUrl),
  ]);
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-5.6-terra",
      messages: [{
        role: "system",
        content: [
          "You are evaluating one controlled interior-design render. Judge only visible evidence.",
          "Do not reward the generated image merely because the prompt requested an item.",
          "Score every dimension independently; do not collapse them into one aggregate score.",
          "Images 5-7 are design-quality exemplars only. Compare transferable design quality, never literal furniture or layout.",
          "Answer explicitly whether the new cross-room-exemplar plan produced a visibly better finished room than the earlier credenza render, whether richer Plan C survived generation, whether the result reads as a professionally designed residential interior, and the remaining gap to exemplar quality.",
          `Approved renderer prompt, intent evidence only:\n${prompt}`,
        ].join("\n"),
      }, {
        role: "user",
        content: [
          { type: "text", text: "Image 1 — authoritative original customer room." },
          { type: "image_url", image_url: { url: sourceImageUrl, detail: "high" } },
          { type: "text", text: "Image 2 — generated Plan C room under evaluation." },
          { type: "image_url", image_url: { url: generatedDataUrl, detail: "high" } },
          { type: "text", text: "Image 3 — exact selected ceramic lamp base reference." },
          { type: "image_url", image_url: { url: productReferences[0], detail: "high" } },
          { type: "text", text: "Image 4 — exact selected burlap lamp shade reference." },
          { type: "image_url", image_url: { url: productReferences[1], detail: "high" } },
          { type: "text", text: "Image 5 — earlier V2 credenza render for design-quality comparison." },
          { type: "image_url", image_url: { url: earlier, detail: "high" } },
          ...exemplars.flatMap((url, index) => [
            { type: "text" as const, text: `Image ${index + 6} — cross-room North + Neighbor design-quality exemplar; no literal layout authority.` },
            { type: "image_url" as const, image_url: { url, detail: "high" } },
          ]),
          { type: "text", text: "Return the complete strict JSON evaluation." },
        ],
      }],
      response_format: {
        type: "json_schema",
        json_schema: { name: "plan_c_step_6_evaluation", strict: true, schema: qualitativeSchema },
      },
      max_completion_tokens: 8_000,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) throw new Error(`Qualitative evaluator unavailable (${response.status}): ${(await response.text()).slice(0, 1000)}`);
  return JSON.parse(responseText(await response.json()).replace(/^```json\s*|\s*```$/g, ""));
};

const [technicalQuality, objectiveQuality, qualitativeEvaluation] = await Promise.all([
  capture("technical_pixel_checks", () => validateGeneratedImage(generated.buffer)),
  capture("objective_post_render_qc", () => gradePostRenderQuality(
    sourceImageUrl, generatedDataUrl, "Earthy Modern", expectations, log, catalogReferences,
  )),
  capture("plan_c_qualitative_evaluation", assessQualitatively),
]);
const report = {
  reportType: "design-director-v2-step-6-single-render",
  pipelineVersion: "v2",
  acceptanceStage: "single_controlled_render_and_report_only_qc",
  runId,
  runStartedAt,
  provenance: {
    sourcePlanC: { path: PLAN_C_REPORT, sha256: planC.sha256 },
    correctedPlan: { path: STEP_4_REPORT, sha256: step4.parsed.exactCorrectedPlan.sha256 },
    step51Report: { path: STEP_5_1_REPORT, sha256: step51.sha256 },
    rendererPromptSha256: EXPECTED.rendererPrompt,
    generatedImage: { path: imagePath, sha256: generatedImageSha256 },
  },
  exactRendererPrompt: prompt,
  exactReferenceManifest: referenceManifest,
  generationConfiguration: {
    provider: "Replicate",
    model: OPENAI_IMAGE_MODEL,
    aspectRatio: outputSize,
    quality: "high",
    numberOfImages: 1,
    outputFormat: "png",
    background: "opaque",
  },
  controls: {
    designDirectorCalls: 0,
    correctionCalls: 0,
    rendererCompilerCalls: 0,
    imageGenerationCalls: 1,
    generatedCandidates: 1,
    automaticRegeneration: false,
    stoppedAfterGeneratedCandidate: true,
  },
  outputArtifactPath: imagePath,
  technicalQuality,
  objectiveQuality,
  qualitativeEvaluation,
  qcErrors,
  events,
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolveWorkspacePath(reportPath), serialized, { flag: "wx" });
const reportSha256 = sha256(serialized);
await fs.writeFile(resolveWorkspacePath(manifestPath), `${JSON.stringify({
  runId,
  image: { path: imagePath, sha256: generatedImageSha256 },
  report: { path: reportPath, sha256: reportSha256 },
  receipt: receiptPath,
  controls: report.controls,
}, null, 2)}\n`, { flag: "wx" });
await Promise.all([imagePath, reportPath, manifestPath, receiptPath]
  .map((filePath) => fs.chmod(resolveWorkspacePath(filePath), 0o444)));
console.log(JSON.stringify({
  event: "design_director_v2_step_6_single_render_complete",
  imagePath,
  generatedImageSha256,
  reportPath,
  reportSha256,
  manifestPath,
  qcErrors,
  controls: report.controls,
}));