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
import { designDirectorCatalogFacts, type DesignDirectorV2Input } from "../lib/designDirectorProviderV2.js";
import { configuredDesignDirectorV2Corrector } from "../lib/designDirectorCorrectionV2.js";
import { validateAndCorrectV2Plan, V2CorrectionFailedError } from "../lib/designDirectorGuardrailV2.js";
import { DEFAULT_V2_REDESIGN_PERMISSIONS } from "../lib/designDirectorValidationV2.js";
import { loadCurrentCatalogRecords } from "../lib/designDirectorV2.js";
import {
  compileV2RendererInput,
  V2_RENDERER_SECTION_HEADINGS,
  V2_RENDERER_WORD_BUDGET,
  V2RendererPromptBudgetError,
} from "../lib/designDirectorRendererV2.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";

const JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const PLAN_F_REPORT = "reports/v2-experiment-7-tonal-balance-plan-f-2026-09-09T05-08-48-507Z-9eca11c8-5c59ab12ef0c.json";
const STEP_9_FAILURE_REPORT = "reports/v2-step-9-plan-f-compiler-failure-2026-09-09T05-14-36-243Z-9eca11c8.json";
const STEP_9_1_CONTINUATION = process.env.V2_STEP_9_1_CONTINUE === "1";
const BASELINE_REPORT = "reports/design-director-v2-office-2026-09-08T03-14-17-050Z-9eca11c8.json";
const EXPERIMENT_6_REPORT = "reports/v2-experiment-6-relational-plan-e-2026-09-09T04-59-17-494Z-9eca11c8.json";
const EXPERIMENT_6_IMAGE = "reports/v2-experiment-6-relational-plan-e-2026-09-09T04-59-17-494Z-9eca11c8.png";
const STEP_8_3_REPORT = "reports/design-director-v2-step-8-3-plan-e-2026-09-09T01-26-42-435Z-9eca11c8.json";
const STEP_8_3_IMAGE = "reports/design-director-v2-step-8-3-plan-e-2026-09-09T01-26-42-435Z-9eca11c8.png";
const EXPECTED_SELECTED_IDS = [
  "b271278c-ba8c-430a-9011-6cbf8a639c39",
  "d9fb520c-81e2-4102-b502-5c80b140db22",
] as const;
const root = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..") : process.cwd();
const resolvePath = (value: string) => path.resolve(root, value);
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const readArtifact = async <T>(
  filePath: string,
  select?: (value: unknown) => boolean,
) => {
  const bytes = await fs.readFile(resolvePath(filePath));
  const documents = bytes.toString("utf8").split(/\n(?=\{)/).map((value) => JSON.parse(value) as unknown);
  const matches = select ? documents.filter(select) : documents;
  assert.ok(matches.length > 0, `${filePath} must contain a matching JSON document`);
  for (const duplicate of matches.slice(1)) {
    assert.deepStrictEqual(duplicate, matches[0], `${filePath} contains divergent matching JSON documents`);
  }
  return { bytes, parsed: matches[0] as T, sha256: sha256(bytes) };
};
type PlanFReport = {
  sourceJobId: string;
  exactPlanF: DesignDirectorPlan;
  controls: { designDirectorCalls: number; deterministicValidationCalls: number; compilerCalls: number; imageCalls: number };
};
type RenderReport = { generatedImage: { path: string; sha256: string } };
type Baseline = { sourceJobId: string; eligibleCatalogCandidates: unknown[] };
type Step9FailureReport = {
  validation: Awaited<ReturnType<typeof validateAndCorrectV2Plan>>;
  compilerFailure: { wordCount: number; draftPrompt: string };
};
const [planFArtifact, baseline, experiment6, step83] = await Promise.all([
  readArtifact<PlanFReport>(PLAN_F_REPORT, (value) =>
    Boolean(value && typeof value === "object" && "exactPlanF" in value)),
  readArtifact<Baseline>(BASELINE_REPORT),
  readArtifact<RenderReport>(EXPERIMENT_6_REPORT),
  readArtifact<RenderReport>(STEP_8_3_REPORT),
]);
const step9FailureArtifact = STEP_9_1_CONTINUATION
  ? await readArtifact<Step9FailureReport>(STEP_9_FAILURE_REPORT) : null;
assert.equal(planFArtifact.parsed.sourceJobId, JOB_ID);
assert.equal(planFArtifact.parsed.controls.designDirectorCalls, 1);
assert.equal(planFArtifact.parsed.controls.deterministicValidationCalls, 0);
assert.equal(planFArtifact.parsed.controls.compilerCalls, 0);
assert.equal(planFArtifact.parsed.controls.imageCalls, 0);
assert.equal(baseline.parsed.sourceJobId, JOB_ID);
assert.equal(sha256(await fs.readFile(resolvePath(EXPERIMENT_6_IMAGE))), experiment6.parsed.generatedImage.sha256);
assert.equal(sha256(await fs.readFile(resolvePath(STEP_8_3_IMAGE))), step83.parsed.generatedImage.sha256);

const [job] = await db.select().from(restyleJobsTable).where(eq(restyleJobsTable.id, JOB_ID)).limit(1);
assert.ok(job && job.roomType === "home-office" && job.roomAnalysis);
const events: Array<{ message: string; fields: unknown }> = [];
const log: PipelineLogger = { info(fields, message) {
  events.push({ message, fields }); console.log(JSON.stringify({ message, fields }));
} };
const candidates = await matchCatalogItems(job.roomType, job.styleId ?? "earthy-modern", 500, log);
assert.deepStrictEqual(candidates.map(designDirectorCatalogFacts), baseline.parsed.eligibleCatalogCandidates);
const eligibleIds = candidates.flatMap((candidate) => candidate.id ? [candidate.id] : []);
const immutablePlanF = validateDesignDirectorPlan(planFArtifact.parsed.exactPlanF, eligibleIds);
assert.deepStrictEqual(immutablePlanF.catalogSelections.map((item) => item.productId), [...EXPECTED_SELECTED_IDS]);
const storage = new ObjectStorageService();
const sourceImageUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);
const roomAnalysis = job.roomAnalysis as RoomAnalysis;
const validationInput = {
  plan: immutablePlanF,
  roomAnalysis,
  eligibleCatalogCandidates: candidates,
  catalogRecords: await loadCurrentCatalogRecords(candidates),
  roomDimensions: job.roomDimensions && typeof job.roomDimensions === "object"
    ? job.roomDimensions as { widthFt?: number; lengthFt?: number; ceilingHeightFt?: number }
    : undefined,
  permissions: DEFAULT_V2_REDESIGN_PERMISSIONS,
};
const providerInput: DesignDirectorV2Input = {
  sourceImageUrl,
  roomAnalysis,
  roomType: job.roomType,
  customerRequest: "Create the strongest finished North + Neighbor home office.",
  moodId: job.moodId,
  eligibleCatalogCandidates: candidates,
};
const runStartedAt = new Date().toISOString();
const runId = `${runStartedAt.replace(/[:.]/g, "-")}-${JOB_ID.slice(0, 8)}`;
let guardrail: Awaited<ReturnType<typeof validateAndCorrectV2Plan>>;
if (step9FailureArtifact) {
  guardrail = {
    ...step9FailureArtifact.parsed.validation,
    finalPlan: validateDesignDirectorPlan(
      step9FailureArtifact.parsed.validation.finalPlan, eligibleIds,
    ),
  };
} else try {
  // The single deterministic validation-stage invocation. It uses the existing
  // one-correction path only when objective conflicts are returned.
  guardrail = await validateAndCorrectV2Plan(
    validationInput, providerInput, configuredDesignDirectorV2Corrector(), log,
  );
} catch (error) {
  const reportPath = `reports/v2-step-9-plan-f-validation-failure-${runId}.json`;
  const failure = error instanceof V2CorrectionFailedError ? {
    code: error.code,
    initialConflicts: error.initialConflicts,
    correctedConflicts: error.correctedConflicts,
    correctedPlan: error.correctedPlan,
  } : { code: "VALIDATION_ERROR", error: String(error) };
  await fs.writeFile(resolvePath(reportPath), `${JSON.stringify({
    reportType: "v2-step-9-plan-f-validation-failure",
    sourcePlanF: { path: PLAN_F_REPORT, sha256: planFArtifact.sha256 },
    failure,
    controls: { designDirectorCalls: 0, validationCalls: 1, correctionCalls: error instanceof V2CorrectionFailedError ? 1 : 0, compilerCalls: 0, imageCalls: 0 },
  }, null, 2)}\n`, { flag: "wx" });
  throw error;
}
const finalPlan = guardrail.finalPlan;
assert.deepStrictEqual(finalPlan.catalogSelections.map((item) => item.productId), [...EXPECTED_SELECTED_IDS]);

let compilation;
try {
  // The only renderer-compiler invocation in Step 9.
  compilation = compileV2RendererInput({
    plan: finalPlan, originalRoomImage: sourceImageUrl, eligibleCatalogCandidates: candidates,
  });
} catch (error) {
  const reportPath = `reports/${STEP_9_1_CONTINUATION ? "v2-step-9-1-plan-f" : "v2-step-9-plan-f"}-compiler-failure-${runId}.json`;
  await fs.writeFile(resolvePath(reportPath), `${JSON.stringify({
    reportType: "v2-step-9-plan-f-compiler-failure",
    sourcePlanF: { path: PLAN_F_REPORT, sha256: planFArtifact.sha256 },
    validation: guardrail,
    compilerFailure: error instanceof V2RendererPromptBudgetError
      ? { name: error.name, wordCount: error.wordCount, draftPrompt: error.draftPrompt }
      : { name: error instanceof Error ? error.name : "Error", message: String(error) },
    controls: {
      designDirectorCalls: 0,
      validationCalls: STEP_9_1_CONTINUATION ? 0 : 1,
      correctionCalls: STEP_9_1_CONTINUATION ? 0 : guardrail.correctionUsed ? 1 : 0,
      compilerCalls: 1, imageCalls: 0,
    },
  }, null, 2)}\n`, { flag: "wx" });
  throw error;
}
assert.ok(compilation.wordCount <= V2_RENDERER_WORD_BUDGET.hardMaximum);
assert.ok(V2_RENDERER_SECTION_HEADINGS.every((heading) =>
  compilation.prompt.split("\n").filter((line) => line === heading).length === 1));
assert.deepStrictEqual(compilation.references.map((item) => item.imageNumber), [1, 2, 3]);
assert.deepStrictEqual(compilation.references.slice(1).map((item) => item.productId), [...EXPECTED_SELECTED_IDS]);
const promptChecks = {
  singularDarkWoodMass: /(?:existing|substantial)[^.]*wood desk/i.test(compilation.prompt),
  flaxGuestChair: /flax[^.]*chair|chair[^.]*flax/i.test(compilation.prompt),
  paleLimestoneTable: /(?:pale|light)[^.]*limestone[^.]*table|table[^.]*limestone/i.test(compilation.prompt),
  mushroomTaskChair: /mushroom[^.]*task chair|task chair[^.]*mushroom/i.test(compilation.prompt),
  puttyEquipmentCabinet: /putty[^.]*(?:printer|equipment) cabinet|(?:printer|equipment) cabinet[^.]*putty/i.test(compilation.prompt),
  lightArtwork: /(?:pale|light|parchment)[^.]*artwork|artwork[^.]*(?:pale|light|parchment)/i.test(compilation.prompt),
  sparseBranchVessel: /(?:putty|light)[^.]*vessel[^.]*sparse|vessel[^.]*sparse/i.test(compilation.prompt),
  catalogLampGrounding: /(?:dark|ground)[^.]*catalog lamp|catalog lamp[^.]*(?:dark|ground)/i.test(compilation.prompt),
  restrainedTaskLamp: /blackened[^.]*task lamp|task lamp[^.]*blackened/i.test(compilation.prompt),
  circulation: /center-right[^.]*circulation|circulation[^.]*center-right/i.test(compilation.prompt),
  lightMaterialCounterbalance: /(?:light|pale|flax|mushroom|putty|parchment)[^.]*counterbalance|counterbalance[^.]*(?:light|pale)/i.test(compilation.prompt),
  luminousAtmosphere: /(?:soft|luminous)[^.]*atmosphere|softly luminous/i.test(compilation.prompt),
  residentialStyle: /residential/i.test(compilation.prompt),
  warmNeutralLight: /warm-neutral/i.test(compilation.prompt),
  softShadows: /soft[^.]*shadow/i.test(compilation.prompt),
  gradualTransitions: /gradual[^.]*light-to-shadow|gradual[^.]*transition/i.test(compilation.prompt),
  noInventedDarkFurniture: !/\b(?:espresso|tobacco|dark walnut)\b/i.test(compilation.prompt),
};
const failedPromptChecks = Object.entries(promptChecks).filter(([, value]) => !value).map(([key]) => key);
if (failedPromptChecks.length) {
  const reportPath = `reports/${STEP_9_1_CONTINUATION ? "v2-step-9-1-plan-f" : "v2-step-9-plan-f"}-prompt-acceptance-failure-${runId}.json`;
  await fs.writeFile(resolvePath(reportPath), `${JSON.stringify({
    reportType: "v2-step-9-plan-f-prompt-acceptance-failure",
    exactPrompt: compilation.prompt, wordCount: compilation.wordCount,
    semanticSummary: compilation.semanticSummary, promptChecks, failedPromptChecks,
    controls: {
      designDirectorCalls: 0,
      validationCalls: STEP_9_1_CONTINUATION ? 0 : 1,
      correctionCalls: STEP_9_1_CONTINUATION ? 0 : guardrail.correctionUsed ? 1 : 0,
      compilerCalls: 1, imageCalls: 0,
    },
  }, null, 2)}\n`, { flag: "wx" });
  throw new Error(`Step 9 compiler omitted required Plan F relationships: ${failedPromptChecks.join(", ")}`);
}

const outputPrefix = STEP_9_1_CONTINUATION ? "v2-step-9-1-plan-f" : "v2-step-9-plan-f";
const attemptPath = `reports/${outputPrefix}-render-once-${sha256(compilation.prompt)}.json`;
await fs.writeFile(resolvePath(attemptPath), `${JSON.stringify({
  runId, sourcePlanF: PLAN_F_REPORT, sourcePlanFSha256: planFArtifact.sha256,
  rendererPromptSha256: sha256(compilation.prompt), plannedImageCalls: 1,
  candidates: 1, regeneration: false, automaticRepair: false,
}, null, 2)}\n`, { flag: "wx" });
await fs.chmod(resolvePath(attemptPath), 0o444);

// The only image-generation invocation in Step 9.
const generated = await editRoomWithReferences(
  compilation.references[0]!.source,
  compilation.references.slice(1).map((item) => item.source),
  compilation.prompt, "2048x2048",
);
const imagePath = `reports/${outputPrefix}-${runId}.png`;
const reportPath = `reports/${outputPrefix}-${runId}.json`;
const manifestPath = `reports/${outputPrefix}-${runId}.manifest.json`;
const receiptPath = `reports/${outputPrefix}-${runId}.receipt.json`;
const imageSha256 = sha256(generated.buffer);
await fs.writeFile(resolvePath(imagePath), generated.buffer, { flag: "wx" });
await fs.writeFile(resolvePath(receiptPath), `${JSON.stringify({
  imagePath, imageSha256, rendererPromptSha256: sha256(compilation.prompt),
  imageCalls: 1, candidates: 1, regeneration: false,
}, null, 2)}\n`, { flag: "wx" });
const generatedDataUrl = `data:${generated.contentType};base64,${generated.buffer.toString("base64")}`;
const selectedById = new Map(candidates.flatMap((item) => item.id ? [[item.id, item] as const] : []));
const catalogReferences: CatalogGradeReference[] = finalPlan.catalogSelections.map((selection, index) => ({
  productId: selection.productId,
  productName: selectedById.get(selection.productId)?.name ?? selection.role,
  requiredRole: selection.role,
  url: compilation.references[index + 1]!.source,
  prominent: true,
}));
const expectations: RequiredVisibleInterventionExpectation[] = [
  { expectedDescription: "original camera, crop, architecture, teal paneling, natural wood cap, dark wood desk, monitor and monitor arm preserved" },
  { expectedDescription: "petite flax guest chair and pale mushroom-limestone side table as a contemporary secondary guest layer" },
  { expectedDescription: "mushroom ergonomic task chair and pale putty-stained printer cabinet" },
  { expectedDescription: "matte putty vessel with sparse olive branches and large light artwork on the white wall" },
  { expectedDescription: "dark ceramic catalog lamp assembled with exact selected burlap shade as a small grounding note" },
  { expectedDescription: "restrained blackened-metal plug-in desk task lamp and open center-right circulation" },
  { expectedDescription: "tactile light and mid-tone counterbalance with softly luminous warm-neutral whole-room atmosphere" },
];
const qcErrors: Array<{ stage: string; error: string }> = [];
const capture = async <T>(stage: string, fn: () => Promise<T>): Promise<T | null> => {
  try { return await fn(); } catch (error) {
    qcErrors.push({ stage, error: error instanceof Error ? error.message : String(error) }); return null;
  }
};
const [technicalQuality, objectiveQuality] = await Promise.all([
  capture("technical_pixel_checks", () => validateGeneratedImage(generated.buffer)),
  capture("objective_post_render_qc", () => gradePostRenderQuality(
    sourceImageUrl, generatedDataUrl, "Earthy Modern", expectations, log, catalogReferences,
  )),
]);
const qualitativeSchema = {
  type: "object", additionalProperties: false,
  required: ["qualitativeArchitectureAssessment", "visualComparison", "explicitAnswers"],
  properties: {
    qualitativeArchitectureAssessment: {
      type: "object", additionalProperties: false,
      required: ["sourceVsPlanF", "experiment6VsPlanF", "step83VsPlanF"],
      properties: Object.fromEntries(["sourceVsPlanF", "experiment6VsPlanF", "step83VsPlanF"].map((key) => [key, { type: "string" }])),
    },
    visualComparison: {
      type: "object", additionalProperties: false,
      required: [
        "overallTonalBalance", "darkBrownVisualMass", "lightToDarkRange",
        "furnitureAgeStyle", "contemporaryVsTraditional", "guestChairColorScale",
        "taskChairColorScale", "sideTableMaterial", "printerCabinetProminence",
        "artworkLightness", "branchDensity", "materialVariety", "softness",
        "richness", "clutter", "circulation", "wholeRoomIntegration",
        "residentialCharacter", "northNeighborCharacter", "lightingWarmth",
        "lightingSoftness", "shadowQuality", "ambientColorCast",
        "photorealism", "catalogFidelity", "architectureFidelity",
      ],
      properties: Object.fromEntries([
        "overallTonalBalance", "darkBrownVisualMass", "lightToDarkRange",
        "furnitureAgeStyle", "contemporaryVsTraditional", "guestChairColorScale",
        "taskChairColorScale", "sideTableMaterial", "printerCabinetProminence",
        "artworkLightness", "branchDensity", "materialVariety", "softness",
        "richness", "clutter", "circulation", "wholeRoomIntegration",
        "residentialCharacter", "northNeighborCharacter", "lightingWarmth",
        "lightingSoftness", "shadowQuality", "ambientColorCast",
        "photorealism", "catalogFidelity", "architectureFidelity",
      ].map((key) => [key, { type: "string" }])),
    },
    explicitAnswers: {
      type: "object", additionalProperties: false,
      required: [
        "reducedOldDarkBrownFeeling", "lighterWithoutBeigeOrSparse",
        "deskGroundedWithoutBrownRoom", "guestZoneContemporary",
        "taskChairResidentialTailored", "lightingSofterWarmerThanExperiment6",
        "shadowsMoreGradual", "closerToExemplarQuality",
        "remainingGapToExemplarQuality", "winner",
      ],
      properties: {
        reducedOldDarkBrownFeeling: { type: "string" },
        lighterWithoutBeigeOrSparse: { type: "string" },
        deskGroundedWithoutBrownRoom: { type: "string" },
        guestZoneContemporary: { type: "string" },
        taskChairResidentialTailored: { type: "string" },
        lightingSofterWarmerThanExperiment6: { type: "string" },
        shadowsMoreGradual: { type: "string" },
        closerToExemplarQuality: { type: "string" },
        remainingGapToExemplarQuality: { type: "string" },
        winner: { type: "string", enum: ["Plan F", "Experiment 6", "Step 8.3 Plan E", "tie"] },
      },
    },
  },
};
const assessQualitatively = async () => {
  const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  assert.ok(token && baseUrl);
  const response = await fetch(`${baseUrl!.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-5.6-terra",
      messages: [{
        role: "system",
        content: "Compare actual images, not plan intent. Do not substitute generic Earthy Modern scoring for North + Neighbor exemplar-relative judgment. Keep qualitative architecture judgment separate from automated QC.",
      }, {
        role: "user",
        content: [
          { type: "text", text: "Image 1 — authoritative original room." },
          { type: "image_url", image_url: { url: sourceImageUrl, detail: "high" } },
          { type: "text", text: "Image 2 — newly generated Plan F." },
          { type: "image_url", image_url: { url: generatedDataUrl, detail: "high" } },
          { type: "text", text: "Image 3 — Experiment 6 relational Plan E." },
          { type: "image_url", image_url: { url: `data:image/png;base64,${(await fs.readFile(resolvePath(EXPERIMENT_6_IMAGE))).toString("base64")}`, detail: "high" } },
          { type: "text", text: "Image 4 — Step 8.3 Plan E." },
          { type: "image_url", image_url: { url: `data:image/png;base64,${(await fs.readFile(resolvePath(STEP_8_3_IMAGE))).toString("base64")}`, detail: "high" } },
          { type: "text", text: "Return the complete strict JSON comparison." },
        ],
      }],
      response_format: { type: "json_schema", json_schema: { name: "v2_step_9_plan_f", strict: true, schema: qualitativeSchema } },
      max_completion_tokens: 8_000,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) throw new Error(`Qualitative evaluator unavailable (${response.status})`);
  const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  return JSON.parse(payload.choices?.[0]?.message?.content ?? "{}");
};
const qualitativeQuality = await capture("qualitative_three_way_comparison", assessQualitatively);
const report = {
  reportType: STEP_9_1_CONTINUATION
    ? "v2-step-9-1-plan-f-corrected-source-compiled-single-render"
    : "v2-step-9-plan-f-validated-compiled-single-render",
  runId, runStartedAt,
  provenance: {
    sourcePlanF: { path: PLAN_F_REPORT, sha256: planFArtifact.sha256, planSha256: sha256(JSON.stringify(immutablePlanF)) },
    ...(step9FailureArtifact ? {
      correctedPlanSource: {
        path: STEP_9_FAILURE_REPORT,
        sha256: step9FailureArtifact.sha256,
        beforeCompilerWordCount: step9FailureArtifact.parsed.compilerFailure.wordCount,
        beforeCompilerPromptSha256: sha256(step9FailureArtifact.parsed.compilerFailure.draftPrompt),
      },
    } : {}),
    experiment6: { report: { path: EXPERIMENT_6_REPORT, sha256: experiment6.sha256 }, image: { path: EXPERIMENT_6_IMAGE, sha256: experiment6.parsed.generatedImage.sha256 } },
    step83: { report: { path: STEP_8_3_REPORT, sha256: step83.sha256 }, image: { path: STEP_8_3_IMAGE, sha256: step83.parsed.generatedImage.sha256 } },
  },
  deterministicValidation: {
    initialConflicts: guardrail.initialConflicts,
    correctionUsed: guardrail.correctionUsed,
    correctedPlan: guardrail.correctedPlan,
    finalValidatedPlan: finalPlan,
    diagnostics: guardrail.diagnostics,
  },
  exactRendererPrompt: compilation.prompt,
  rendererPromptWordCount: compilation.wordCount,
  rendererPromptSha256: sha256(compilation.prompt),
  semanticSummary: compilation.semanticSummary,
  promptChecks,
  exactReferenceManifest: compilation.redactedReferenceManifest,
  generationConfiguration: {
    provider: "Replicate", model: OPENAI_IMAGE_MODEL, resolution: "2048x2048",
    quality: "high", outputFormat: "png", background: "opaque", candidates: 1,
  },
  generatedImage: { path: imagePath, sha256: imageSha256 },
  technicalQuality, objectiveQuality, qualitativeQuality,
  architectureFidelity: {
    automated: objectiveQuality && typeof objectiveQuality === "object"
      ? (objectiveQuality as { architectureFidelity?: unknown }).architectureFidelity ?? objectiveQuality : null,
    qualitative: (qualitativeQuality as { qualitativeArchitectureAssessment?: unknown } | null)?.qualitativeArchitectureAssessment ?? null,
  },
  qcErrors, events,
  controls: {
    designDirectorCalls: 0, validationCalls: STEP_9_1_CONTINUATION ? 0 : 1,
    correctionCalls: STEP_9_1_CONTINUATION ? 0 : guardrail.correctionUsed ? 1 : 0, compilerCalls: 1,
    imageCalls: 1, candidates: 1, regeneration: false, automaticRepair: false,
    productionBehaviorModifiedAfterImage: false, stoppedAfterReporting: true,
  },
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolvePath(reportPath), serialized, { flag: "wx" });
const reportSha256 = sha256(serialized);
await fs.writeFile(resolvePath(manifestPath), `${JSON.stringify({
  image: { path: imagePath, sha256: imageSha256 },
  report: { path: reportPath, sha256: reportSha256 },
  receipt: receiptPath, controls: report.controls,
}, null, 2)}\n`, { flag: "wx" });
await Promise.all([imagePath, reportPath, manifestPath, receiptPath].map((filePath) =>
  fs.chmod(resolvePath(filePath), 0o444)));
console.log(JSON.stringify({
  event: "v2_step_9_plan_f_complete", imagePath, imageSha256,
  reportPath, reportSha256, manifestPath,
  validationStatus: "valid", correctionUsed: guardrail.correctionUsed,
  rendererPromptWordCount: compilation.wordCount,
  qcErrors, controls: report.controls,
  explicitAnswers: (qualitativeQuality as { explicitAnswers?: unknown } | null)?.explicitAnswers ?? null,
}));
if (!technicalQuality || !objectiveQuality || !qualitativeQuality) process.exitCode = 1;