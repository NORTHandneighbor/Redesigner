import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import type { PipelineLogger } from "../lib/interiorRestyle.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { editRoomWithReferences, OPENAI_IMAGE_MODEL } from "../lib/openaiImage.js";
import { validateGeneratedImage } from "../lib/technicalImageQuality.js";

const JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const EXPERIMENT_8_REPORT = "reports/v2-experiment-8-clean-exact-plan-f-2026-09-09T14-35-15-623Z-9eca11c8.json";
const EXPERIMENT_8_IMAGE = "reports/v2-experiment-8-clean-exact-plan-f-2026-09-09T14-35-15-623Z-9eca11c8.png";
const EXPECTED_EXPERIMENT_8_REPORT_SHA256 = "bb42206ce8ea06802fcf66700ef903bb63bdc2cb8767089122b4c5f48591e4cc";
const EXPECTED_EXPERIMENT_8_IMAGE_SHA256 = "ba7059dbb7850f1a7f64a1d949296373e63304472f080d286f5b761bc881f160";
const SELECTED_PRODUCT_IDS = [
  "b271278c-ba8c-430a-9011-6cbf8a639c39",
  "d9fb520c-81e2-4102-b502-5c80b140db22",
] as const;
const root = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..") : process.cwd();
const resolvePath = (value: string) => path.resolve(root, value);
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const readBytes = (filePath: string) => fs.readFile(resolvePath(filePath));

type Experiment8Report = {
  reportType: string;
  frozenInputs: {
    selectedCatalogProductIds: string[];
    imageModel: string;
    resolution: string;
    quality: string;
  };
  rendererExperiment: {
    behavior: string;
    exactRendererPrompt: string;
    rendererPromptWordCount: number;
    rendererPromptSha256: string;
    promptChecks: Record<string, boolean>;
  };
  generatedImage: { path: string; sha256: string };
  controls: {
    designDirectorCalls: number;
    validationCalls: number;
    correctionCalls: number;
    compilerCalls: number;
    imageCalls: number;
    candidates: number;
    regeneration: boolean;
  };
};

const experiment8ReportBytes = await readBytes(EXPERIMENT_8_REPORT);
const experiment8ImageBytes = await readBytes(EXPERIMENT_8_IMAGE);
assert.equal(sha256(experiment8ReportBytes), EXPECTED_EXPERIMENT_8_REPORT_SHA256);
assert.equal(sha256(experiment8ImageBytes), EXPECTED_EXPERIMENT_8_IMAGE_SHA256);
const experiment8 = JSON.parse(experiment8ReportBytes.toString("utf8")) as Experiment8Report;
assert.equal(experiment8.generatedImage.path, EXPERIMENT_8_IMAGE);
assert.equal(experiment8.generatedImage.sha256, EXPECTED_EXPERIMENT_8_IMAGE_SHA256);
assert.equal(experiment8.rendererExperiment.behavior, "exact-clean");
assert.equal(experiment8.rendererExperiment.rendererPromptWordCount, 325);
assert.equal(
  sha256(experiment8.rendererExperiment.exactRendererPrompt),
  experiment8.rendererExperiment.rendererPromptSha256,
);
assert.ok(Object.values(experiment8.rendererExperiment.promptChecks).every(Boolean));
assert.deepStrictEqual(experiment8.frozenInputs.selectedCatalogProductIds, [...SELECTED_PRODUCT_IDS]);
assert.equal(experiment8.frozenInputs.imageModel, OPENAI_IMAGE_MODEL);
assert.equal(experiment8.frozenInputs.resolution, "2048x2048");
assert.equal(experiment8.frozenInputs.quality, "high");

const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, JOB_ID)).limit(1);
assert.ok(job && job.roomType === "home-office");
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
const selectedCatalogImages = SELECTED_PRODUCT_IDS.map((productId) => {
  const candidate = candidates.find((item) => item.id === productId);
  const imageUrl = candidate?.imageUrls?.[0];
  assert.ok(imageUrl, `Frozen catalog reference is unavailable: ${productId}`);
  return { productId, name: candidate.name, imageUrl };
});
const storage = new ObjectStorageService();
const sourceImageUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);

const restorationPrompt = [
  "Preserve the redesign shown in Image 2, but restore the exact source-room geometry and exact-preserve objects from Image 1.",
  "Image 1 is authoritative for camera position, crop, perspective, wall and ceiling geometry, teal panel proportions and spacing, natural wood cap geometry, the existing substantial wood desk, computer monitor and monitor arm.",
  "Restore those source elements to match Image 1 as closely as possible in visible shape, dimensions, placement, orientation, construction and proportions.",
  "Keep the new furniture, artwork, lighting, styling and tonal direction from Image 2 unchanged wherever they do not conflict with restored source geometry.",
  "Do not redesign or restyle the desk. Do not simplify its legs or supports. Do not change its tabletop proportions. Do not move or resize the monitor or monitor arm.",
  "Keep the image optically clean and digitally clear: no film grain, haze, diffusion, matte overlay, vintage treatment, texture overlay, faded blacks or heavy color grading.",
  "Preserve soft warm-neutral lighting, natural material texture, realistic shadows and the lighter contemporary North + Neighbor palette.",
  "This is a narrow source-fidelity restoration edit, not a redesign pass.",
].join("\n");

const runStartedAt = new Date().toISOString();
const runId = `${runStartedAt.replace(/[:.]/g, "-")}-${JOB_ID.slice(0, 8)}`;
const prefix = `v2-experiment-9-two-stage-restoration-${runId}`;
const stage1Path = `reports/${prefix}-stage-1.png`;
const stage2Path = `reports/${prefix}-stage-2.png`;
const receiptPath = `reports/${prefix}.receipt.json`;
const reportPath = `reports/${prefix}.json`;
const manifestPath = `reports/${prefix}.manifest.json`;
const attemptPath = `reports/v2-experiment-9-two-stage-restoration-attempt-${sha256(
  `${experiment8.rendererExperiment.rendererPromptSha256}:${sha256(restorationPrompt)}`,
)}.json`;
const controls = {
  designDirectorCalls: 0,
  validationCalls: 0,
  correctionCalls: 0,
  compilerCalls: 0,
  stage1ImageCalls: 1,
  stage2ImageCalls: 1,
  totalImageCalls: 2,
  stage1Candidates: 1,
  stage2Candidates: 1,
  regeneration: false,
  automaticRepair: false,
};
await fs.writeFile(resolvePath(attemptPath), `${JSON.stringify({
  runId,
  experiment8Report: { path: EXPERIMENT_8_REPORT, sha256: EXPECTED_EXPERIMENT_8_REPORT_SHA256 },
  experiment8Image: { path: EXPERIMENT_8_IMAGE, sha256: EXPECTED_EXPERIMENT_8_IMAGE_SHA256 },
  exactStage1PromptSha256: experiment8.rendererExperiment.rendererPromptSha256,
  stage2RestorationPrompt: restorationPrompt,
  stage2RestorationPromptSha256: sha256(restorationPrompt),
  plannedOutputs: { stage1Path, stage2Path },
  controls,
}, null, 2)}\n`, { flag: "wx" });
await fs.chmod(resolvePath(attemptPath), 0o444);

// Stage 1: exactly one new candidate with Experiment 8's immutable prompt and references.
const stage1 = await editRoomWithReferences(
  sourceImageUrl,
  selectedCatalogImages.map((item) => item.imageUrl),
  experiment8.rendererExperiment.exactRendererPrompt,
  "2048x2048",
);
const stage1Sha256 = sha256(stage1.buffer);
await fs.writeFile(resolvePath(stage1Path), stage1.buffer, { flag: "wx" });
await fs.chmod(resolvePath(stage1Path), 0o444);
await fs.writeFile(resolvePath(receiptPath), `${JSON.stringify({
  runId,
  state: "stage-1-complete",
  stage1: { path: stage1Path, sha256: stage1Sha256 },
  controls,
}, null, 2)}\n`, { flag: "wx" });

// Stage 2: exactly one narrow restoration edit. No catalog references and no retry path.
const stage1DataUrl = `data:${stage1.contentType};base64,${stage1.buffer.toString("base64")}`;
const stage2 = await editRoomWithReferences(
  sourceImageUrl,
  [stage1DataUrl],
  restorationPrompt,
  "2048x2048",
);
const stage2Sha256 = sha256(stage2.buffer);
await fs.writeFile(resolvePath(stage2Path), stage2.buffer, { flag: "wx" });
await fs.chmod(resolvePath(stage2Path), 0o444);

const [stage1TechnicalQuality, stage2TechnicalQuality] = await Promise.all([
  validateGeneratedImage(stage1.buffer),
  validateGeneratedImage(stage2.buffer),
]);
const stage2DataUrl = `data:${stage2.contentType};base64,${stage2.buffer.toString("base64")}`;
const experiment8DataUrl = `data:image/png;base64,${experiment8ImageBytes.toString("base64")}`;
const comparisonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["sourceFidelity", "redesignPreservation", "explicitAnswers", "overallFinding"],
  properties: {
    sourceFidelity: {
      type: "object", additionalProperties: false,
      required: [
        "deskTabletopOutline", "deskTabletopThickness", "panelLegGeometry",
        "legSupportSpacing", "deskPosition", "monitorDimensions", "monitorPosition",
        "monitorArmGeometry", "camera", "crop", "perspective", "tealPanelGrid",
        "woodCapGeometry", "ceilingGeometry",
      ],
      properties: Object.fromEntries([
        "deskTabletopOutline", "deskTabletopThickness", "panelLegGeometry",
        "legSupportSpacing", "deskPosition", "monitorDimensions", "monitorPosition",
        "monitorArmGeometry", "camera", "crop", "perspective", "tealPanelGrid",
        "woodCapGeometry", "ceilingGeometry",
      ].map((key) => [key, { type: "string" }])),
    },
    redesignPreservation: {
      type: "object", additionalProperties: false,
      required: [
        "planFFurniture", "guestZoneComposition", "catalogLampAppearance",
        "materialPalette", "lightingSoftness", "visualCleanliness",
        "residentialCharacter",
      ],
      properties: Object.fromEntries([
        "planFFurniture", "guestZoneComposition", "catalogLampAppearance",
        "materialPalette", "lightingSoftness", "visualCleanliness",
        "residentialCharacter",
      ].map((key) => [key, { type: "string" }])),
    },
    explicitAnswers: {
      type: "object", additionalProperties: false,
      required: [
        "secondPassMateriallyImprovedExactSourceFidelity",
        "deskCloserThanPromptOnlyLocking",
        "redesignPreservedEnoughForTwoStagePipeline",
        "photographicCleanliness",
      ],
      properties: {
        secondPassMateriallyImprovedExactSourceFidelity: { type: "string" },
        deskCloserThanPromptOnlyLocking: { type: "string" },
        redesignPreservedEnoughForTwoStagePipeline: { type: "string" },
        photographicCleanliness: {
          type: "object", additionalProperties: false,
          required: ["verdict", "evidence"],
          properties: {
            verdict: { type: "string", enum: ["improved", "worsened", "stayed the same"] },
            evidence: { type: "string" },
          },
        },
      },
    },
    overallFinding: { type: "string" },
  },
};
const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
assert.ok(token && baseUrl);
const comparisonResponse = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    model: "gpt-5.6-terra",
    messages: [{
      role: "system",
      content: [
        "Evaluate actual pixels. Image 1 is the sole source-fidelity authority.",
        "Image 2 is Experiment 8 prompt-only exact locking (A). Image 3 is Experiment 9 Stage 2 restoration (B).",
        "Compare A against B for every source-fidelity category and separately judge whether B damaged the redesign.",
        "Do not infer success from prompts. Explicitly identify improvements, regressions, and unchanged inaccuracies.",
      ].join(" "),
    }, {
      role: "user",
      content: [
        { type: "text", text: "Image 1 — authoritative original customer room." },
        { type: "image_url", image_url: { url: sourceImageUrl, detail: "high" } },
        { type: "text", text: "Image 2 — A: accepted Experiment 8 prompt-only exact-lock image." },
        { type: "image_url", image_url: { url: experiment8DataUrl, detail: "high" } },
        { type: "text", text: "Image 3 — B: Experiment 9 Stage-2 restored image." },
        { type: "image_url", image_url: { url: stage2DataUrl, detail: "high" } },
        { type: "text", text: "Return the complete strict JSON comparison." },
      ],
    }],
    response_format: {
      type: "json_schema",
      json_schema: { name: "v2_experiment_9_two_stage_comparison", strict: true, schema: comparisonSchema },
    },
    max_completion_tokens: 8_000,
  }),
  signal: AbortSignal.timeout(180_000),
});
if (!comparisonResponse.ok) {
  throw new Error(`Experiment 9 evaluator unavailable (${comparisonResponse.status})`);
}
const comparisonPayload = await comparisonResponse.json() as {
  choices?: Array<{ message?: { content?: string } }>;
};
const comparison = JSON.parse(comparisonPayload.choices?.[0]?.message?.content ?? "{}");
const completedControls = { ...controls, stoppedAfterReporting: true };
const report = {
  reportType: "v2-experiment-9-two-stage-preservation-restoration",
  runId,
  runStartedAt,
  immutableInputs: {
    sourceJobId: JOB_ID,
    experiment8: {
      report: { path: EXPERIMENT_8_REPORT, sha256: EXPECTED_EXPERIMENT_8_REPORT_SHA256 },
      image: { path: EXPERIMENT_8_IMAGE, sha256: EXPECTED_EXPERIMENT_8_IMAGE_SHA256 },
      exactStage1Prompt: experiment8.rendererExperiment.exactRendererPrompt,
      exactStage1PromptSha256: experiment8.rendererExperiment.rendererPromptSha256,
    },
    catalogReferences: selectedCatalogImages.map(({ productId, name }) => ({ productId, name })),
    imageModel: OPENAI_IMAGE_MODEL,
    resolution: "2048x2048",
    quality: "high",
  },
  stage2RestorationPrompt: restorationPrompt,
  stage2RestorationPromptSha256: sha256(restorationPrompt),
  outputs: {
    stage1: { path: stage1Path, sha256: stage1Sha256, technicalQuality: stage1TechnicalQuality },
    stage2: { path: stage2Path, sha256: stage2Sha256, technicalQuality: stage2TechnicalQuality },
  },
  comparison,
  events,
  controls: completedControls,
};
const serializedReport = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolvePath(reportPath), serializedReport, { flag: "wx" });
const reportSha256 = sha256(serializedReport);
await fs.writeFile(resolvePath(manifestPath), `${JSON.stringify({
  stage1: { path: stage1Path, sha256: stage1Sha256 },
  stage2: { path: stage2Path, sha256: stage2Sha256 },
  report: { path: reportPath, sha256: reportSha256 },
  attempt: attemptPath,
  receipt: receiptPath,
  controls: completedControls,
}, null, 2)}\n`, { flag: "wx" });
await fs.writeFile(resolvePath(receiptPath), `${JSON.stringify({
  runId,
  state: "complete",
  stage1: { path: stage1Path, sha256: stage1Sha256 },
  stage2: { path: stage2Path, sha256: stage2Sha256 },
  report: { path: reportPath, sha256: reportSha256 },
  controls: completedControls,
}, null, 2)}\n`);
await Promise.all([reportPath, manifestPath, receiptPath].map((filePath) =>
  fs.chmod(resolvePath(filePath), 0o444)));
console.log(JSON.stringify({
  event: "v2_experiment_9_complete",
  stage1Path,
  stage1Sha256,
  stage2Path,
  stage2Sha256,
  reportPath,
  reportSha256,
  manifestPath,
  technicalQuality: { stage1: stage1TechnicalQuality, stage2: stage2TechnicalQuality },
  explicitAnswers: comparison.explicitAnswers,
  controls: completedControls,
}));