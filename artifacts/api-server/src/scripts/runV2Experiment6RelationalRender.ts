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
import { editRoomWithReferences } from "../lib/openaiImage.js";
import { validateGeneratedImage } from "../lib/technicalImageQuality.js";

const JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const STEP_7 = "reports/design-director-v2-step-7-plan-e-validation-2026-09-09T00-38-00-000Z.json";
const STEP_7_VALIDATION = "reports/design-director-v2-validation-office-2026-09-09T00-36-33-969Z-9eca11c8.json";
const STEP_8_2 = "reports/design-director-v2-step-8-2-compiler-2026-09-09T01-22-37-021Z.json";
const STEP_8_3 = "reports/design-director-v2-step-8-3-plan-e-2026-09-09T01-26-42-435Z-9eca11c8.json";
const STEP_8_3_IMAGE = "reports/design-director-v2-step-8-3-plan-e-2026-09-09T01-26-42-435Z-9eca11c8.png";
const EXPECTED_IDS = [
  "b271278c-ba8c-430a-9011-6cbf8a639c39",
  "d9fb520c-81e2-4102-b502-5c80b140db22",
] as const;
const root = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..") : process.cwd();
const resolvePath = (value: string) => path.resolve(root, value);
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const readArtifact = async <T>(filePath: string) => {
  const bytes = await fs.readFile(resolvePath(filePath));
  return { bytes, parsed: JSON.parse(bytes.toString("utf8")) as T, sha256: sha256(bytes) };
};
type Step7 = { finalValidatedPlanE: unknown; finalValidationResult: { status: string } };
type Validation = { sourceJobId: string; finalValidatedDesignDirectorPlan: unknown };
type Step82 = { exactFinalRendererPrompt: string; canonicalPlanESha256: string };
type Step83 = { generatedImage: { path: string; sha256: string }; exactRendererPrompt: string };

const [step7, validation, step82, step83] = await Promise.all([
  readArtifact<Step7>(STEP_7),
  readArtifact<Validation>(STEP_7_VALIDATION),
  readArtifact<Step82>(STEP_8_2),
  readArtifact<Step83>(STEP_8_3),
]);
assert.equal(step7.parsed.finalValidationResult.status, "valid");
assert.equal(validation.parsed.sourceJobId, JOB_ID);
assert.deepStrictEqual(validation.parsed.finalValidatedDesignDirectorPlan, step7.parsed.finalValidatedPlanE);
assert.equal(step82.parsed.canonicalPlanESha256, "40162735acb0551b7a64eae5abff0fa0347b1d86fd0425f5c21ab597fc0f0623");
assert.equal(sha256(await fs.readFile(resolvePath(STEP_8_3_IMAGE))), step83.parsed.generatedImage.sha256);

const planE = validation.parsed.finalValidatedDesignDirectorPlan as {
  catalogSelections: Array<{ productId: string; role: string }>;
  roomType?: string;
};
const [job] = await db.select().from(restyleJobsTable).where(eq(restyleJobsTable.id, JOB_ID)).limit(1);
assert.ok(job && job.roomType === "home-office");
const events: Array<{ message: string; fields: unknown }> = [];
const log: PipelineLogger = { info(fields, message) {
  events.push({ message, fields }); console.log(JSON.stringify({ message, fields }));
} };
const candidates = await matchCatalogItems(job.roomType, job.styleId ?? "earthy-modern", 500, log);
const storage = new ObjectStorageService();
const originalRoom = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);
const selectedProducts = EXPECTED_IDS.map((id) => {
  const product = candidates.find((item) => item.id === id);
  assert.ok(product, `Missing selected product ${id}`);
  const source = product.primaryReferenceImage?.url ?? product.imageUrls?.[0];
  assert.ok(source, `Missing selected product image ${id}`);
  return { ...product, source };
});
assert.deepStrictEqual(planE.catalogSelections.map((selection) => selection.productId), [...EXPECTED_IDS]);

// Experiment-only brief: it preserves the accepted Plan E decisions and changes
// only relational language about scale, hierarchy, density, and concealment.
const experimentalPrompt = `ORIGINAL ROOM
Image 1 is the sole authority for camera position, lens perspective, crop, wall proportions, teal panel geometry, natural wood-cap geometry, ceiling and permanent architecture. Redesign the contents within this exact photographic view; do not recompose or reframe the room.

DESIGN
Keep the substantial existing wood desk, monitor and monitor arm as the primary furniture anchor. Group a petite armless pull-up chair upholstered in muted clay wool-linen with a low curved back and dark walnut legs, a small round pedestal table in honed mushroom limestone or dark walnut, and a tall narrow floor vessel in matte mushroom ceramic with sparse asymmetrical branch arrangement near the outer-right edge as a light secondary layer with the catalog lamp. The guest chair must be distinctly smaller and visually lighter than the desk, with a compact footprint and open silhouette; it must not read as a lounge chair, dominant foreground seat, or center-right obstruction. Replace the existing white task chair with an ergonomic task chair upholstered in tobacco leather or charcoal performance wool with a dark base at the desk; replace the ring light with a compact adjustable plug-in task lamp in blackened metal at the back-left edge of the desk without obstructing the monitor; add a compact flat-front printer cabinet in espresso-stained oak. Keep printer equipment, loose papers, cords, power accessories and office supplies concealed or visually recessive, never foreground styling elements, without removing the functional workstation. Replace the underscaled tree print with a large vertical abstract artwork in linen or handmade paper in parchment, charcoal, clay, and muted deep blue on the tall white wall above and behind the workstation. Use the enlarged white-wall artwork and sparse floor branches to distribute vertical interest without hanging decor on the focal wall. Use only a few airy branches with substantial visible wall between stems; they are a restrained organic accent, not a second focal point. Preserve center-right circulation, meaningful middle-ground depth, and a clear hierarchy: desk/workstation first, artwork and teal architecture second, guest vignette third, branches fourth. No ceiling or hardwired lighting, area rug, long console, storage wall or deep lounge seating.

CATALOG PRODUCTS
Assemble Image 2's Ceramic Lamp Base Black with Image 3's Burlap Tapered Lamp Shade Brown as one complete table lamp. Match referenced proportions, materials, texture, finish and construction exactly. Place the assembled lamp on the pedestal table beside the guest chair.

MATERIAL + STYLING
Layer the existing walnut-toned desk, muted teal paneling, and natural wood cap with parchment, mushroom, clay, tobacco, espresso, charcoal, and a trace of muted deep blue. Keep styling collected and residential.

LIGHTING + PHOTOGRAPHY
Use focused plug-in task light and warm ambient light from the catalog lamp with realistic brightness and soft shadows. Photorealistic photography: natural texture, architecture, restrained contrast.`;
const experimentalWordCount = experimentalPrompt.trim().split(/\s+/).length;
assert.ok(experimentalWordCount >= 300 && experimentalWordCount <= 400);
assert.ok(experimentalPrompt.includes("Image 2's Ceramic Lamp Base Black"));
assert.ok(experimentalPrompt.includes("Image 3's Burlap Tapered Lamp Shade Brown"));
assert.ok(!/Plan C|Plan E generated|exemplar/i.test(experimentalPrompt));

const runStartedAt = new Date().toISOString();
const runId = `${runStartedAt.replace(/[:.]/g, "-")}-${JOB_ID.slice(0, 8)}`;
const imagePath = `reports/v2-experiment-6-relational-plan-e-${runId}.png`;
const reportPath = `reports/v2-experiment-6-relational-plan-e-${runId}.json`;
const manifestPath = `reports/v2-experiment-6-relational-plan-e-${runId}.manifest.json`;
const receiptPath = `reports/v2-experiment-6-relational-plan-e-${runId}.receipt.json`;
const attemptPath = `reports/v2-experiment-6-relational-render-once-${sha256(experimentalPrompt)}.json`;
await fs.writeFile(resolvePath(attemptPath), `${JSON.stringify({
  runId, step82Report: STEP_8_2, step83Report: STEP_8_3,
  plannedImageGenerationCalls: 1, plannedCandidates: 1, regeneration: false,
}, null, 2)}\n`, { flag: "wx" });
await fs.chmod(resolvePath(attemptPath), 0o444);

// The only image-generation invocation in Experiment 6.
const generated = await editRoomWithReferences(
  originalRoom, selectedProducts.map((product) => product.source),
  experimentalPrompt, "2048x2048",
);
const imageSha256 = sha256(generated.buffer);
await fs.writeFile(resolvePath(imagePath), generated.buffer, { flag: "wx" });
await fs.writeFile(resolvePath(receiptPath), `${JSON.stringify({
  runId, imagePath, imageSha256, experimentalPromptSha256: sha256(experimentalPrompt),
  imageGenerationCalls: 1, generatedCandidates: 1, regeneration: false,
}, null, 2)}\n`);

const sourceDataUrl = `data:${generated.contentType};base64,${generated.buffer.toString("base64")}`;
const selectedById = new Map(selectedProducts.map((product) => [product.id, product]));
const catalogReferences: CatalogGradeReference[] = planE.catalogSelections.map((selection, index) => ({
  productId: selection.productId,
  productName: selectedById.get(selection.productId)?.name ?? selection.role,
  requiredRole: selection.role,
  url: selectedProducts[index]!.source,
  prominent: true,
}));
const expectations: RequiredVisibleInterventionExpectation[] = [
  { expectedDescription: "original camera, crop, perspective, room geometry, teal paneling, natural wood cap, substantial desk, monitor and monitor arm preserved" },
  { expectedDescription: "petite armless clay wool-linen guest chair as a smaller, visually lighter outer-right secondary layer" },
  { expectedDescription: "small round pedestal table with the exact selected ceramic base and burlap shade assembled as one lamp" },
  { expectedDescription: "narrow matte ceramic floor vessel with only a few sparse airy branches" },
  { expectedDescription: "large vertical abstract artwork and compact blackened-metal plug-in desk task lamp" },
  { expectedDescription: "printer, loose papers, cables and supplies concealed or visually recessive with open center-right circulation" },
];
const qcErrors: Array<{ stage: string; error: string }> = [];
const capture = async <T>(stage: string, fn: () => Promise<T>): Promise<T | null> => {
  try { return await fn(); } catch (error) {
    qcErrors.push({ stage, error: error instanceof Error ? error.message : String(error) }); return null;
  }
};
const technicalQuality = await capture("technical_pixel_checks", () => validateGeneratedImage(generated.buffer));
const objectiveQuality = await capture("objective_post_render_qc", () =>
  gradePostRenderQuality(originalRoom, sourceDataUrl, "Earthy Modern", expectations, log, catalogReferences));

const evaluatorSchema = {
  type: "object", additionalProperties: false,
  required: ["architectureFidelity", "relationshipComparison", "worsenedDimensions", "explicitAnswers"],
  properties: {
    architectureFidelity: { type: "object", additionalProperties: false, required: ["automatedContext", "qualitativeAssessment"], properties: {
      automatedContext: { type: "string" }, qualitativeAssessment: { type: "string" },
    } },
    relationshipComparison: { type: "object", additionalProperties: false, required: [
      "guestChairRelativeScale", "guestChairVisualWeight", "guestChairForegroundDominance",
      "guestVignettePlacement", "centerRightCirculation", "branchSparseness", "branchVisualDominance",
      "workstationCleanliness", "printerVisibility", "loosePaperVisibility", "cableVisibility",
      "compositionalHierarchy", "negativeSpace", "middleGroundDepth", "wholeRoomIntegration",
    ], properties: Object.fromEntries([
      "guestChairRelativeScale", "guestChairVisualWeight", "guestChairForegroundDominance",
      "guestVignettePlacement", "centerRightCirculation", "branchSparseness", "branchVisualDominance",
      "workstationCleanliness", "printerVisibility", "loosePaperVisibility", "cableVisibility",
      "compositionalHierarchy", "negativeSpace", "middleGroundDepth", "wholeRoomIntegration",
    ].map((key) => [key, { type: "string" }])) },
    worsenedDimensions: { type: "object", additionalProperties: false, required: [
      "richness", "softness", "residentialCharacter", "atmosphere", "catalogFidelity",
      "architectureFidelity", "photorealism",
    ], properties: Object.fromEntries([
      "richness", "softness", "residentialCharacter", "atmosphere", "catalogFidelity",
      "architectureFidelity", "photorealism",
    ].map((key) => [key, { type: "string" }])) },
    explicitAnswers: { type: "object", additionalProperties: false, required: [
      "relationalLanguageImprovedFaithfulness", "improvedDegreeScaleWeight", "chairSubordinateToDesk",
      "branchesAccentNotFocalMass", "workstationCleaner", "circulationMoreConvincing",
      "retainedRichnessAndResidentialCharacter", "strongerRealizationOfSamePlanE", "winner",
    ], properties: {
      relationalLanguageImprovedFaithfulness: { type: "string" },
      improvedDegreeScaleWeight: { type: "string" },
      chairSubordinateToDesk: { type: "string" },
      branchesAccentNotFocalMass: { type: "string" },
      workstationCleaner: { type: "string" },
      circulationMoreConvincing: { type: "string" },
      retainedRichnessAndResidentialCharacter: { type: "string" },
      strongerRealizationOfSamePlanE: { type: "string" },
      winner: { type: "string", enum: ["Experiment 6", "Step 8.3 Plan E", "tie"] },
    } },
  },
};
const assess = async () => {
  const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  assert.ok(token && baseUrl, "Managed vision evaluator is not configured");
  const response = await fetch(`${baseUrl!.replace(/\/$/, "")}/chat/completions`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-5.6-terra",
      messages: [{
        role: "system",
        content: [
          "You are a read-only evaluator comparing two renders of the same frozen Plan E.",
          "Judge visible relational adherence, not merely object presence. Treat the experimental prompt as intent, never proof.",
          "Keep automated QC and qualitative architecture assessment separate. Return strict JSON only.",
        ].join(" "),
      }, {
        role: "user",
        content: [
          { type: "text", text: "Image 1 — authoritative original room." },
          { type: "image_url", image_url: { url: originalRoom, detail: "high" } },
          { type: "text", text: "Image 2 — Experiment 6 relational-adherence render." },
          { type: "image_url", image_url: { url: sourceDataUrl, detail: "high" } },
          { type: "text", text: "Image 3 — current Step 8.3 Plan E render." },
          { type: "image_url", image_url: { url: `data:image/png;base64,${(await fs.readFile(resolvePath(STEP_8_3_IMAGE))).toString("base64")}`, detail: "high" } },
          { type: "text", text: "Compare Experiment 6 directly against Step 8.3 Plan E and answer every requested relationship and explicit question." },
        ],
      }],
      response_format: { type: "json_schema", json_schema: { name: "v2_experiment_6", strict: true, schema: evaluatorSchema } },
      max_completion_tokens: 8_000,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) throw new Error(`Qualitative evaluator unavailable (${response.status})`);
  const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  return JSON.parse(payload.choices?.[0]?.message?.content ?? "{}");
};
const qualitativeQuality = await capture("qualitative_relational_comparison", assess);
const report = {
  reportType: "v2-experiment-6-renderer-relational-adherence",
  runId, runStartedAt,
  provenance: {
    sourcePlanESha256: step82.parsed.canonicalPlanESha256,
    step7: { path: STEP_7, sha256: step7.sha256 },
    step7Validation: { path: STEP_7_VALIDATION, sha256: validation.sha256 },
    step82CompilerReport: { path: STEP_8_2, sha256: step82.sha256 },
    step83PlanERender: { path: STEP_8_3, sha256: step83.sha256 },
    step83Image: { path: STEP_8_3_IMAGE, sha256: step83.parsed.generatedImage.sha256 },
  },
  experimentalPrompt, experimentalPromptWordCount: experimentalWordCount,
  experimentalPromptSha256: sha256(experimentalPrompt),
  exactReferenceManifest: [
    { imageNumber: 1, kind: "original-room", label: "Original room authority" },
    { imageNumber: 2, kind: "selected-catalog-product", label: "Ceramic Lamp Base Black", productId: EXPECTED_IDS[0] },
    { imageNumber: 3, kind: "selected-catalog-product", label: "Burlap Tapered Lamp Shade Brown", productId: EXPECTED_IDS[1] },
  ],
  generationConfiguration: { provider: "Replicate", model: "openai/gpt-image-2", resolution: "2048x2048", quality: "high", outputFormat: "png", background: "opaque", numberOfImages: 1 },
  generatedImage: { path: imagePath, sha256: imageSha256 },
  technicalQuality, objectiveQuality, qualitativeQuality, qcErrors, events,
  controls: { designDirectorCalls: 0, correctionCalls: 0, validationCalls: 0, productionCompilerModifications: 0, productionCompilerCalls: 0, imageGenerationCalls: 1, candidates: 1, regeneration: false, repair: false, stoppedAfterReporting: true },
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolvePath(reportPath), serialized, { flag: "wx" });
const reportSha256 = sha256(serialized);
await fs.writeFile(resolvePath(manifestPath), `${JSON.stringify({
  image: { path: imagePath, sha256: imageSha256 }, report: { path: reportPath, sha256: reportSha256 },
  step82CompilerReport: { path: STEP_8_2, sha256: step82.sha256 }, step83PlanERender: STEP_8_3,
  controls: report.controls,
}, null, 2)}\n`, { flag: "wx" });
await Promise.all([imagePath, reportPath, manifestPath, receiptPath].map((filePath) =>
  fs.chmod(resolvePath(filePath), 0o444)));
console.log(JSON.stringify({
  event: "v2_experiment_6_relational_render_complete", imagePath, imageSha256,
  reportPath, reportSha256, manifestPath, experimentalWordCount,
  qcErrors, controls: report.controls,
  explicitAnswers: (qualitativeQuality as { explicitAnswers?: unknown } | null)?.explicitAnswers ?? null,
}));
if (!technicalQuality || !objectiveQuality || !qualitativeQuality) process.exitCode = 1;