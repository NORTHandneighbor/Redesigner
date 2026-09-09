import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import {
  gradePostRenderQuality,
  type CatalogGradeReference,
  type PipelineLogger,
  type RequiredVisibleInterventionExpectation,
} from "../lib/interiorRestyle.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { editRoomWithReferences, OPENAI_IMAGE_MODEL } from "../lib/openaiImage.js";
import { validateGeneratedImage } from "../lib/technicalImageQuality.js";
import { validateDesignDirectorPlan, type DesignDirectorPlan } from "../lib/designDirectorPlanV2.js";
import {
  compileV2RendererInput,
  V2_RENDERER_SECTION_HEADINGS,
  V2_RENDERER_WORD_BUDGET,
} from "../lib/designDirectorRendererV2.js";

const JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const PLAN_F_REPORT = "reports/v2-step-9-1-plan-f-2026-09-09T05-37-14-881Z-9eca11c8.json";
const PLAN_F_IMAGE = "reports/v2-step-9-1-plan-f-2026-09-09T05-37-14-881Z-9eca11c8.png";
const EXPECTED_SELECTED_IDS = [
  "b271278c-ba8c-430a-9011-6cbf8a639c39",
  "d9fb520c-81e2-4102-b502-5c80b140db22",
] as const;
const root = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..") : process.cwd();
const resolvePath = (value: string) => path.resolve(root, value);
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const readJson = async <T>(filePath: string): Promise<{ parsed: T; bytes: Buffer; sha256: string }> => {
  const bytes = await fs.readFile(resolvePath(filePath));
  return { parsed: JSON.parse(bytes.toString("utf8")) as T, bytes, sha256: sha256(bytes) };
};

type PlanFReport = {
  runId: string;
  deterministicValidation: { finalValidatedPlan: DesignDirectorPlan };
  generatedImage: { path: string; sha256: string };
  controls: {
    designDirectorCalls: number;
    validationCalls: number;
    correctionCalls: number;
    imageCalls: number;
    regeneration: boolean;
  };
};

const sourceReport = await readJson<PlanFReport>(PLAN_F_REPORT);
assert.equal(sourceReport.parsed.generatedImage.path, PLAN_F_IMAGE);
assert.equal(
  sha256(await fs.readFile(resolvePath(PLAN_F_IMAGE))),
  sourceReport.parsed.generatedImage.sha256,
);
const plan = sourceReport.parsed.deterministicValidation.finalValidatedPlan;
assert.deepStrictEqual(
  plan.catalogSelections.map((selection) => selection.productId),
  [...EXPECTED_SELECTED_IDS],
);
assert.deepStrictEqual(
  plan.exactExistingObjectsToKeep.map((item) => item.object),
  ["Existing substantial wood desk", "Computer monitor", "Monitor arm"],
);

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
const selectedIds = new Set(EXPECTED_SELECTED_IDS);
assert.ok(EXPECTED_SELECTED_IDS.every((id) => candidates.some((candidate) => candidate.id === id)));
const selectedCandidates = candidates.filter((candidate) => candidate.id && selectedIds.has(
  candidate.id as typeof EXPECTED_SELECTED_IDS[number],
));
const storage = new ObjectStorageService();
const sourceImageUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);

// No Design Director, validation, or correction call occurs in this experiment.
// This is the single deterministic compiler invocation.
const compilation = compileV2RendererInput({
  plan: validateDesignDirectorPlan(plan, candidates.flatMap((candidate) =>
    candidate.id ? [candidate.id] : [])),
  originalRoomImage: sourceImageUrl,
  eligibleCatalogCandidates: candidates,
  rendererBehavior: "exact-clean",
});
assert.equal(compilation.wordCount, 325);
assert.ok(compilation.wordCount <= V2_RENDERER_WORD_BUDGET.hardMaximum);
assert.ok(V2_RENDERER_SECTION_HEADINGS.every((heading) =>
  compilation.prompt.split("\n").filter((line) => line === heading).length === 1));
assert.deepStrictEqual(
  compilation.references.slice(1).map((reference) => reference.productId),
  [...EXPECTED_SELECTED_IDS],
);
const requiredPromptChecks = {
  exactExistingConcept: /EXACT EXISTING OBJECTS/i.test(compilation.prompt),
  exactDeskMonitorSet: /substantial wood desk, monitor and monitor arm/i.test(compilation.prompt),
  exactVisibleAuthority: /exact visible geometry\/proportions\/silhouette\/material-appearance\/position\/orientation\/construction/i.test(compilation.prompt),
  noExactObjectRedesign: /no redesign\/restyle\/simplification\/enlarging\/shrinking\/rotation\/substitution\/reinterpretation/i.test(compilation.prompt),
  functionalTaskChairReplacement: /Replace (?:the existing )?white task chair/i.test(compilation.prompt),
  cleanPhoto: /optically clean\/smooth image/i.test(compilation.prompt),
  materialTexture: /realistic wood\/wool\/linen\/ceramic\/stone texture/i.test(compilation.prompt),
  grainNoiseHazeProhibited: /no film\/digital grain\/noise\/haze/i.test(compilation.prompt),
  overlaysProhibited: /diffusion-filter\/matte-film\/texture overlays/i.test(compilation.prompt),
  photoTreatmentsProhibited: /vintage treatment, faded\/lifted blacks/i.test(compilation.prompt),
  softnessVeilVignetteProhibited: /painterly softness\/atmospheric veil\/artificial vignette\/heavy grading/i.test(compilation.prompt),
  castProhibited: /gray haze\/orange cast/i.test(compilation.prompt),
  warmSoftLight: /warm-neutral[^.]*soft daylight\/lamps/i.test(compilation.prompt),
  tonalBalance: /primary brown anchor/i.test(compilation.prompt) &&
    /Counterbalance with parchment, flax, mushroom, putty, pale stone, clay, muted moss/i.test(compilation.prompt),
  guestZone: /flax wool-linen[^.]*guest chair/i.test(compilation.prompt) &&
    /pale mushroom limestone/i.test(compilation.prompt),
  circulation: /center-right circulation/i.test(compilation.prompt),
};
assert.deepStrictEqual(
  Object.entries(requiredPromptChecks).filter(([, passed]) => !passed),
  [],
);

const runStartedAt = new Date().toISOString();
const runId = `${runStartedAt.replace(/[:.]/g, "-")}-${JOB_ID.slice(0, 8)}`;
const outputPrefix = "v2-experiment-8-clean-exact-plan-f";
const promptSha256 = sha256(compilation.prompt);
const attemptPath = `reports/${outputPrefix}-render-once-${promptSha256}.json`;
await fs.writeFile(resolvePath(attemptPath), `${JSON.stringify({
  runId,
  sourceReport: { path: PLAN_F_REPORT, sha256: sourceReport.sha256 },
  sourceImage: { path: PLAN_F_IMAGE, sha256: sourceReport.parsed.generatedImage.sha256 },
  rendererPromptSha256: promptSha256,
  rendererPromptWordCount: compilation.wordCount,
  plannedImageCalls: 1,
  candidates: 1,
  regeneration: false,
  automaticRepair: false,
}, null, 2)}\n`, { flag: "wx" });
await fs.chmod(resolvePath(attemptPath), 0o444);

// The only image-generation invocation in Experiment 8.
const generated = await editRoomWithReferences(
  compilation.references[0]!.source,
  compilation.references.slice(1).map((reference) => reference.source),
  compilation.prompt,
  "2048x2048",
);
const imagePath = `reports/${outputPrefix}-${runId}.png`;
const reportPath = `reports/${outputPrefix}-${runId}.json`;
const manifestPath = `reports/${outputPrefix}-${runId}.manifest.json`;
const receiptPath = `reports/${outputPrefix}-${runId}.receipt.json`;
const imageSha256 = sha256(generated.buffer);
await fs.writeFile(resolvePath(imagePath), generated.buffer, { flag: "wx" });
await fs.writeFile(resolvePath(receiptPath), `${JSON.stringify({
  imagePath,
  imageSha256,
  rendererPromptSha256: promptSha256,
  imageCalls: 1,
  candidates: 1,
  regeneration: false,
  automaticRepair: false,
}, null, 2)}\n`, { flag: "wx" });

const generatedDataUrl = `data:${generated.contentType};base64,${generated.buffer.toString("base64")}`;
const selectedById = new Map(selectedCandidates.map((candidate) => [candidate.id!, candidate]));
const catalogReferences: CatalogGradeReference[] = plan.catalogSelections.map((selection, index) => ({
  productId: selection.productId,
  productName: selectedById.get(selection.productId)?.name ?? selection.role,
  requiredRole: selection.role,
  url: compilation.references[index + 1]!.source,
  prominent: true,
}));
const expectations: RequiredVisibleInterventionExpectation[] = [
  { expectedDescription: "exact source-image wood desk geometry, proportions, panel-leg support spacing, grain, orientation and placement" },
  { expectedDescription: "exact source-image monitor dimensions, orientation, monitor-arm relationship and placement" },
  { expectedDescription: "clean crisp photograph with no grain, noise, haze, overlay, vignette or heavy color grading" },
  { expectedDescription: "believable wood, wool-linen, ceramic and stone surface texture without image-level grain" },
  { expectedDescription: "soft warm-neutral lighting, luminous whites, neutral blacks, natural highlight rolloff and gradual shadows" },
  { expectedDescription: "Plan F flax guest chair, pale mushroom-limestone table, mushroom task chair, pale putty cabinet, light artwork and sparse branches" },
  { expectedDescription: "exact selected ceramic lamp base and burlap shade assembled on the guest-side table" },
  { expectedDescription: "open center-right circulation and contemporary residential North + Neighbor character" },
];
const qcErrors: Array<{ stage: string; error: string }> = [];
const capture = async <T>(stage: string, work: () => Promise<T>): Promise<T | null> => {
  try {
    return await work();
  } catch (error) {
    qcErrors.push({ stage, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
};
const [technicalQuality, objectiveQuality] = await Promise.all([
  capture("technical_pixel_checks", () => validateGeneratedImage(generated.buffer)),
  capture("objective_post_render_qc", () => gradePostRenderQuality(
    sourceImageUrl,
    generatedDataUrl,
    "Earthy Modern",
    expectations,
    log,
    catalogReferences,
  )),
]);

const comparisonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "deskFidelity", "monitorFidelity", "photographicCleanliness",
    "lighting", "designQualityRegression", "explicitAnswers",
  ],
  properties: {
    deskFidelity: {
      type: "object", additionalProperties: false,
      required: ["tabletopShape", "tabletopThickness", "widthDepth", "panelLegGeometry", "supportSpacing", "orientation", "placement", "woodAppearance"],
      properties: Object.fromEntries(["tabletopShape", "tabletopThickness", "widthDepth", "panelLegGeometry", "supportSpacing", "orientation", "placement", "woodAppearance"].map((key) => [key, { type: "string" }])),
    },
    monitorFidelity: {
      type: "object", additionalProperties: false,
      required: ["dimensions", "orientation", "standArmRelationship", "placement"],
      properties: Object.fromEntries(["dimensions", "orientation", "standArmRelationship", "placement"].map((key) => [key, { type: "string" }])),
    },
    photographicCleanliness: {
      type: "object", additionalProperties: false,
      required: ["grain", "noise", "haze", "matteOverlay", "edgeClarity", "surfaceClarity", "blacks", "whiteWallClarity", "panelClarity", "overallColorCast"],
      properties: Object.fromEntries(["grain", "noise", "haze", "matteOverlay", "edgeClarity", "surfaceClarity", "blacks", "whiteWallClarity", "panelClarity", "overallColorCast"].map((key) => [key, { type: "string" }])),
    },
    lighting: {
      type: "object", additionalProperties: false,
      required: ["warmth", "softness", "luminosity", "shadowTransitions", "highlightRolloff", "naturalness"],
      properties: Object.fromEntries(["warmth", "softness", "luminosity", "shadowTransitions", "highlightRolloff", "naturalness"].map((key) => [key, { type: "string" }])),
    },
    designQualityRegression: {
      type: "object", additionalProperties: false,
      required: ["tonalBalance", "lightFurniturePalette", "guestZoneScale", "circulation", "styling", "residentialCharacter", "northNeighborCharacter"],
      properties: Object.fromEntries(["tonalBalance", "lightFurniturePalette", "guestZoneScale", "circulation", "styling", "residentialCharacter", "northNeighborCharacter"].map((key) => [key, { type: "string" }])),
    },
    explicitAnswers: {
      type: "object", additionalProperties: false,
      required: ["exactDeskMateriallyCloser", "deskGeometryUnchanged", "visiblyCleanerLessGrainy", "materialTextureBelievableWithoutImageGrain", "lightingStillSoftWarm", "exactLockReducedOverallQuality", "winner"],
      properties: {
        exactDeskMateriallyCloser: { type: "string" },
        deskGeometryUnchanged: { type: "string" },
        visiblyCleanerLessGrainy: { type: "string" },
        materialTextureBelievableWithoutImageGrain: { type: "string" },
        lightingStillSoftWarm: { type: "string" },
        exactLockReducedOverallQuality: { type: "string" },
        winner: { type: "string", enum: ["Experiment 8", "Plan F Step 9.1", "tie"] },
      },
    },
  },
};
const qualitativeComparison = await capture("qualitative_experiment_8_comparison", async () => {
  const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  assert.ok(token && baseUrl);
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-5.6-terra",
      messages: [{
        role: "system",
        content: "Compare actual pixels, not prompt intent. Image 1 is the sole authority for exact desk and monitor fidelity. Judge photographic cleanliness separately from realistic material texture and soft lighting.",
      }, {
        role: "user",
        content: [
          { type: "text", text: "Image 1 — authoritative original room." },
          { type: "image_url", image_url: { url: sourceImageUrl, detail: "high" } },
          { type: "text", text: "Image 2 — Experiment 8 exact-object and clean-photography candidate." },
          { type: "image_url", image_url: { url: generatedDataUrl, detail: "high" } },
          { type: "text", text: "Image 3 — accepted Plan F Step 9.1 comparison." },
          { type: "image_url", image_url: { url: `data:image/png;base64,${(await fs.readFile(resolvePath(PLAN_F_IMAGE))).toString("base64")}`, detail: "high" } },
          { type: "text", text: "Return the complete strict JSON evaluation and explicitly answer every requested question." },
        ],
      }],
      response_format: {
        type: "json_schema",
        json_schema: { name: "v2_experiment_8_clean_exact", strict: true, schema: comparisonSchema },
      },
      max_completion_tokens: 8_000,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) throw new Error(`Qualitative evaluator unavailable (${response.status})`);
  const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  return JSON.parse(payload.choices?.[0]?.message?.content ?? "{}");
});

const controls = {
  designDirectorCalls: 0,
  validationCalls: 0,
  correctionCalls: 0,
  compilerCalls: 1,
  imageCalls: 1,
  candidates: 1,
  regeneration: false,
  automaticRepair: false,
  stoppedAfterReporting: true,
};
const report = {
  reportType: "v2-experiment-8-clean-photography-exact-existing-object-fidelity",
  runId,
  runStartedAt,
  provenance: {
    acceptedPlanF: {
      report: { path: PLAN_F_REPORT, sha256: sourceReport.sha256 },
      image: { path: PLAN_F_IMAGE, sha256: sourceReport.parsed.generatedImage.sha256 },
      planSha256: sha256(JSON.stringify(plan)),
    },
  },
  frozenInputs: {
    designDirectorPlan: plan,
    selectedCatalogProductIds: [...EXPECTED_SELECTED_IDS],
    imageModel: OPENAI_IMAGE_MODEL,
    resolution: "2048x2048",
    quality: "high",
  },
  rendererExperiment: {
    behavior: "exact-clean",
    exactRendererPrompt: compilation.prompt,
    rendererPromptWordCount: compilation.wordCount,
    rendererPromptSha256: promptSha256,
    semanticSummary: compilation.semanticSummary,
    promptChecks: requiredPromptChecks,
    referenceManifest: compilation.redactedReferenceManifest,
  },
  generatedImage: { path: imagePath, sha256: imageSha256 },
  technicalQuality,
  objectiveQuality,
  qualitativeComparison,
  qcErrors,
  events,
  controls,
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolvePath(reportPath), serialized, { flag: "wx" });
const reportSha256 = sha256(serialized);
await fs.writeFile(resolvePath(manifestPath), `${JSON.stringify({
  image: { path: imagePath, sha256: imageSha256 },
  report: { path: reportPath, sha256: reportSha256 },
  receipt: receiptPath,
  controls,
}, null, 2)}\n`, { flag: "wx" });
await Promise.all([imagePath, reportPath, manifestPath, receiptPath].map((filePath) =>
  fs.chmod(resolvePath(filePath), 0o444)));
console.log(JSON.stringify({
  event: "v2_experiment_8_complete",
  imagePath,
  imageSha256,
  reportPath,
  reportSha256,
  manifestPath,
  rendererPromptWordCount: compilation.wordCount,
  qcErrors,
  controls,
  explicitAnswers: (qualitativeComparison as { explicitAnswers?: unknown } | null)?.explicitAnswers ?? null,
}));
if (!technicalQuality || !objectiveQuality || !qualitativeComparison) process.exitCode = 1;