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
import {
  OPENAI_IMAGE_MODEL,
  editRoomWithReferences,
} from "../lib/openaiImage.js";
import {
  compileV2RendererInput,
  V2_RENDERER_SECTION_HEADINGS,
  V2_RENDERER_WORD_BUDGET,
} from "../lib/designDirectorRendererV2.js";
import { V2_OPERATIONAL_HARDWARE } from "../lib/designDirectorRendererV2Brief.js";
import { validateGeneratedImage } from "../lib/technicalImageQuality.js";
import type { DesignDirectorPlan } from "../lib/designDirectorPlanV2.js";

const JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const EXPERIMENT_5 =
  "reports/design-director-v2-experiment-5-recalibration-2026-09-09T00-27-57-902Z-9eca11c8-5d583eddc132.json";
const STEP_7 =
  "reports/design-director-v2-step-7-plan-e-validation-2026-09-09T00-38-00-000Z.json";
const STEP_7_VALIDATION =
  "reports/design-director-v2-validation-office-2026-09-09T00-36-33-969Z-9eca11c8.json";
const PLAN_C_IMAGE =
  "reports/design-director-v2-step-6-render-2026-09-08T23-04-52-143Z-9eca11c8.png";
const EXPECTED = {
  experiment5: "fb175d76f0dda701411581713bd27c3ce3bce7dcf718941697500feecc608f72",
  step7: "12b82d1254d8cf81cb8b41e15f773b637d50bc8d447f9ecb6c9535f70d5cff36",
  planCImage: "41dc6ae24c1cc3ce951a908d73d0ddc350ddb6a88758b522c834ed59b548ad20",
  canonicalPlanE: "40162735acb0551b7a64eae5abff0fa0347b1d86fd0425f5c21ab597fc0f0623",
  selectedIds: [
    "b271278c-ba8c-430a-9011-6cbf8a639c39",
    "d9fb520c-81e2-4102-b502-5c80b140db22",
  ],
} as const;
const root = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();
const resolvePath = (value: string) => path.resolve(root, value);
const sha256 = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const canonicalPlanHash = (plan: DesignDirectorPlan) =>
  sha256(JSON.stringify(plan, Object.keys(plan).sort()));
const readArtifact = async <T>(filePath: string) => {
  const bytes = await fs.readFile(resolvePath(filePath));
  return { bytes, parsed: JSON.parse(bytes.toString("utf8")) as T, sha256: sha256(bytes) };
};
const toDataUrl = async (filePath: string, type = "image/png") =>
  `data:${type};base64,${(await fs.readFile(resolvePath(filePath))).toString("base64")}`;

type Experiment5 = { sourceJobId: string; planE: DesignDirectorPlan };
type Step7 = {
  immutablePlanESource: { sha256: string; canonicalPlanSha256: string };
  finalValidationResult: { status: string };
  selectedCatalogIds: string[];
  finalValidatedPlanE: DesignDirectorPlan;
};
type Validation = {
  sourceJobId: string;
  finalValidatedDesignDirectorPlan: DesignDirectorPlan | null;
  objectiveConflicts: unknown[];
  correctionUsed: boolean;
  finalValidation: { architectureValidation: string };
};

const [experiment5, step7, validation] = await Promise.all([
  readArtifact<Experiment5>(EXPERIMENT_5),
  readArtifact<Step7>(STEP_7),
  readArtifact<Validation>(STEP_7_VALIDATION),
]);
assert.equal(experiment5.sha256, EXPECTED.experiment5);
assert.equal(step7.sha256, EXPECTED.step7);
assert.equal(sha256(await fs.readFile(resolvePath(PLAN_C_IMAGE))), EXPECTED.planCImage);
assert.equal(experiment5.parsed.sourceJobId, JOB_ID);
assert.equal(validation.parsed.sourceJobId, JOB_ID);
assert.equal(step7.parsed.finalValidationResult.status, "valid");
assert.deepStrictEqual(validation.parsed.objectiveConflicts, []);
assert.equal(validation.parsed.correctionUsed, false);
assert.ok(validation.parsed.finalValidatedDesignDirectorPlan);
const planE = validation.parsed.finalValidatedDesignDirectorPlan;
assert.deepStrictEqual(planE, experiment5.parsed.planE);
assert.deepStrictEqual(planE, step7.parsed.finalValidatedPlanE);
assert.deepStrictEqual(
  planE.catalogSelections.map((item) => item.productId),
  [...EXPECTED.selectedIds],
);
const stablePlanHash = sha256(JSON.stringify(planE));
assert.equal(
  sha256(JSON.stringify(planE, Object.keys(planE).sort())),
  canonicalPlanHash(planE),
);
assert.equal(step7.parsed.immutablePlanESource.canonicalPlanSha256, EXPECTED.canonicalPlanE);

const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, JOB_ID)).limit(1);
if (!job || job.roomType !== "home-office") {
  throw new Error("Exact persisted office source job is required");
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

// The only renderer-compiler invocation in this Step 8 run.
const compilation = compileV2RendererInput({
  plan: planE,
  originalRoomImage: sourceImageUrl,
  eligibleCatalogCandidates: candidates,
});
const prompt = compilation.prompt;
const promptLower = prompt.toLowerCase();
const referenceIds = compilation.references.flatMap((item) =>
  item.productId ? [item.productId] : []);
const rejectedNamesPresent = candidates
  .filter((item) => !item.id || !EXPECTED.selectedIds.includes(item.id as typeof EXPECTED.selectedIds[number]))
  .filter((item) => promptLower.includes(item.name.toLowerCase()))
  .map((item) => item.name);
const compileAcceptance = {
  sourcePlanEUnchanged: JSON.stringify(planE) === JSON.stringify(experiment5.parsed.planE),
  sourceValidationValid: step7.parsed.finalValidationResult.status === "valid",
  allFiveSectionsPresent: V2_RENDERER_SECTION_HEADINGS.every((heading) =>
    prompt.split("\n").filter((line) => line === heading).length === 1),
  promptInTargetRange:
    compilation.wordCount >= V2_RENDERER_WORD_BUDGET.targetMinimum &&
    compilation.wordCount <= V2_RENDERER_WORD_BUDGET.targetMaximum,
  promptWithinHardMaximum: compilation.wordCount <= V2_RENDERER_WORD_BUDGET.hardMaximum,
  assembledCatalogLampPreserved:
    /assemble Image 2[^.]*Image 3[^.]*one complete table lamp/i.test(prompt),
  petiteArmlessLightGuestChairPreserved:
    /petite armless[^.]*chair/i.test(prompt) &&
    /outer-right|outer right/i.test(prompt),
  sparseBranchCharacterPreserved: /sparse[^.]*branch/i.test(prompt),
  openCenterRightCirculationPreserved:
    /center-right[^.]*circulation|circulation[^.]*center-right/i.test(prompt),
  residentialCharacterPreserved: /residential/i.test(prompt),
  existingDeskMonitorArmPreserved:
    /desk/i.test(prompt) && /monitor arm/i.test(prompt),
  tealPanelAndWoodCapPreserved:
    /teal[^.]*panel/i.test(prompt) && /wood cap/i.test(prompt),
  onlySelectedCatalogReferences:
    compilation.references.length === 3 &&
    JSON.stringify(referenceIds) === JSON.stringify(EXPECTED.selectedIds),
  exactReferenceOrder:
    compilation.references[0]?.kind === "original-room" &&
    compilation.references[1]?.productId === EXPECTED.selectedIds[0] &&
    compilation.references[2]?.productId === EXPECTED.selectedIds[1],
  exemplarsAbsent: !/exemplar|design-quality reference/i.test(prompt),
  priorPlansAbsent: !/\bPlan [CD]\b/i.test(prompt),
  principleReasoningAbsent: !/principle extraction|transferable compositional principles/i.test(prompt),
  rejectedProductsAbsent: rejectedNamesPresent.length === 0,
  hiddenInfrastructureAbsent:
    !new RegExp(V2_OPERATIONAL_HARDWARE.source, "i").test(prompt),
};
const failedCompileChecks = Object.entries(compileAcceptance)
  .filter(([, passed]) => !passed).map(([name]) => name);
const runStartedAt = new Date().toISOString();
const runId = `${runStartedAt.replace(/[:.]/g, "-")}-${JOB_ID.slice(0, 8)}`;
const compilerReportPath =
  `reports/design-director-v2-step-8-compiler-${runId}.json`;
const compilerReport = {
  reportType: "v2-step-8-plan-e-renderer-compilation",
  runId,
  sourceExperiment5: { path: EXPERIMENT_5, sha256: experiment5.sha256 },
  sourceStep7: { path: STEP_7, sha256: step7.sha256 },
  sourceValidation: { path: STEP_7_VALIDATION, sha256: validation.sha256 },
  approvedPlanSha256: stablePlanHash,
  canonicalPlanESha256: EXPECTED.canonicalPlanE,
  exactFinalRendererPrompt: prompt,
  rendererPromptSha256: sha256(prompt),
  wordCount: compilation.wordCount,
  exactReferenceManifest: compilation.redactedReferenceManifest,
  semanticCompression: compilation.semanticSummary,
  acceptance: compileAcceptance,
  failedChecks: failedCompileChecks,
  controls: { rendererCompilerCalls: 1, imageGenerationCalls: 0 },
};
const compilerSerialized = `${JSON.stringify(compilerReport, null, 2)}\n`;
await fs.writeFile(resolvePath(compilerReportPath), compilerSerialized, { flag: "wx" });
await fs.chmod(resolvePath(compilerReportPath), 0o444);
if (failedCompileChecks.length) {
  console.log(JSON.stringify({
    event: "v2_step_8_compiler_acceptance_failed",
    compilerReportPath,
    failedCompileChecks,
  }));
  process.exitCode = 1;
} else {
  const imagePath = `reports/design-director-v2-step-8-plan-e-${runId}.png`;
  const reportPath = `reports/design-director-v2-step-8-plan-e-${runId}.json`;
  const manifestPath = `reports/design-director-v2-step-8-plan-e-${runId}.manifest.json`;
  const receiptPath = `reports/design-director-v2-step-8-plan-e-${runId}.receipt.json`;
  const attemptPath = `reports/design-director-v2-step-8-render-once-${sha256(compilerSerialized)}.json`;
  await fs.writeFile(resolvePath(attemptPath), `${JSON.stringify({
    runId,
    compilerReportPath,
    compilerReportSha256: sha256(compilerSerialized),
    plannedImageGenerationCalls: 1,
    plannedCandidates: 1,
    automaticRegeneration: false,
    imagePath,
    reportPath,
  }, null, 2)}\n`, { flag: "wx" });
  await fs.chmod(resolvePath(attemptPath), 0o444);

  // Deliberately the only image-generation invocation in this Step 8 run.
  const generated = await editRoomWithReferences(
    compilation.references[0]!.source,
    compilation.references.slice(1).map((item) => item.source),
    prompt,
    "2048x2048",
  );
  const imageSha256 = sha256(generated.buffer);
  await fs.writeFile(resolvePath(imagePath), generated.buffer, { flag: "wx" });
  await fs.writeFile(resolvePath(receiptPath), `${JSON.stringify({
    runId,
    imagePath,
    imageSha256,
    rendererPromptSha256: sha256(prompt),
    imageGenerationCalls: 1,
    generatedCandidates: 1,
  }, null, 2)}\n`, { flag: "wx" });

  const generatedDataUrl =
    `data:${generated.contentType};base64,${generated.buffer.toString("base64")}`;
  const selectedById = new Map(candidates.flatMap((item) =>
    item.id ? [[item.id, item] as const] : []));
  const catalogReferences: CatalogGradeReference[] = planE.catalogSelections
    .map((selection, index) => ({
      productId: selection.productId,
      productName: selectedById.get(selection.productId)?.name ?? selection.role,
      requiredRole: selection.role,
      url: compilation.references[index + 1]!.source,
      prominent: true,
    }));
  const expectations: RequiredVisibleInterventionExpectation[] = [
    { expectedDescription: "original camera, crop, perspective, room geometry, teal paneling, natural wood cap, substantial desk, monitor and monitor arm preserved" },
    { expectedDescription: "tailored dark ergonomic task chair replacing the white task chair" },
    { expectedDescription: "petite armless clay wool-linen guest chair as a light outer-right middle-ground element" },
    { expectedDescription: "small round mushroom-limestone or dark-walnut pedestal table with the exact selected ceramic base and burlap shade assembled as one lamp" },
    { expectedDescription: "narrow matte ceramic floor vessel with sparse asymmetrical branches" },
    { expectedDescription: "large vertical abstract artwork on the white wall and compact blackened-metal plug-in desk task lamp" },
    { expectedDescription: "office equipment, printer, cables and supplies discreetly concealed with open center-right carpet and circulation" },
  ];
  const qcErrors: Array<{ stage: string; error: string }> = [];
  const capture = async <T>(stage: string, fn: () => Promise<T>): Promise<T | null> => {
    try { return await fn(); }
    catch (error) {
      qcErrors.push({ stage, error: error instanceof Error ? error.message : String(error) });
      return null;
    }
  };

  const DIMENSIONS = [
    "architecturePreservation", "cameraPreservation", "roomGeometry",
    "tealPaneling", "woodCapGeometry", "ceilingGeometry", "deskGeometryPlacement",
    "desk", "monitor", "monitorArm", "wholeRoomTransformation", "foregroundDepth",
    "middleGroundDepth", "backgroundDepth", "guestChairRealization", "guestChairScale",
    "guestChairVisualWeight", "pedestalTableScale", "catalogLampPlacement",
    "branchVesselRealization", "branchDensity", "verticalInterestScale", "artworkScale",
    "taskChairReplacement", "deskTaskLampRealization", "openCirculation",
    "intentionalNegativeSpace", "softness", "materialLayering", "scaleVariation",
    "organicCounterpoint", "stylingRichness", "residentialCharacter",
    "earthyModernCharacter", "northNeighborDesignQuality", "lightingAtmosphere",
    "photorealism", "lampBaseFidelity", "lampShadeFidelity", "correctLampAssembly",
  ] as const;
  const finding = {
    type: "object", additionalProperties: false,
    required: ["status", "score", "rationale"],
    properties: {
      status: { type: "string", enum: ["pass", "partial", "fail", "uncertain"] },
      score: { type: "number", minimum: 0, maximum: 100 },
      rationale: { type: "string" },
    },
  };
  const qualitativeSchema = {
    type: "object", additionalProperties: false,
    required: [
      "dimensions", "qualitativeArchitectureAssessment",
      "planCvsPlanE", "explicitAnswers",
    ],
    properties: {
      dimensions: {
        type: "object", additionalProperties: false,
        required: [...DIMENSIONS],
        properties: Object.fromEntries(DIMENSIONS.map((key) => [key, finding])),
      },
      qualitativeArchitectureAssessment: {
        type: "object", additionalProperties: false,
        required: ["cameraPosition", "crop", "perspective", "whiteWallProportions",
          "tealPanelGeometry", "woodCapGeometry", "ceilingGeometry", "deskGeometryPlacement",
          "overall"],
        properties: Object.fromEntries([
          "cameraPosition", "crop", "perspective", "whiteWallProportions",
          "tealPanelGeometry", "woodCapGeometry", "ceilingGeometry",
          "deskGeometryPlacement", "overall",
        ].map((key) => [key, { type: "string" }])),
      },
      planCvsPlanE: {
        type: "object", additionalProperties: false,
        required: ["composition", "hierarchy", "chairScale", "circulation",
          "negativeSpace", "depth", "softness", "organicForm",
          "visualWeightDistribution", "materialRelationships", "stylingRichness",
          "residentialCharacter", "atmosphere", "wholeRoomCompleteness",
          "northNeighborQuality"],
        properties: Object.fromEntries([
          "composition", "hierarchy", "chairScale", "circulation", "negativeSpace",
          "depth", "softness", "organicForm", "visualWeightDistribution",
          "materialRelationships", "stylingRichness", "residentialCharacter",
          "atmosphere", "wholeRoomCompleteness", "northNeighborQuality",
        ].map((key) => [key, { type: "string" }])),
      },
      explicitAnswers: {
        type: "object", additionalProperties: false,
        required: ["retainedPlanCQualityGains", "chairMateriallySmallerAndLighter",
          "branchesLessDenseAndDominant", "circulationVisiblyImproved",
          "middleGroundStillMeaningful", "wholeRoomMoreIntegrated",
          "recalibrationImprovedRatherThanMerelySafer", "winner", "winnerRationale"],
        properties: {
          retainedPlanCQualityGains: { type: "string" },
          chairMateriallySmallerAndLighter: { type: "string" },
          branchesLessDenseAndDominant: { type: "string" },
          circulationVisiblyImproved: { type: "string" },
          middleGroundStillMeaningful: { type: "string" },
          wholeRoomMoreIntegrated: { type: "string" },
          recalibrationImprovedRatherThanMerelySafer: { type: "string" },
          winner: { type: "string", enum: ["Plan C", "Plan E", "tie"] },
          winnerRationale: { type: "string" },
        },
      },
    },
  };
  const assessQualitatively = async () => {
    const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
    if (!token || !baseUrl) throw new Error("Managed vision evaluator is not configured");
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-5.6-terra",
        messages: [{
          role: "system",
          content: [
            "You are a read-only evaluator of a controlled Plan C versus Plan E interior-design render experiment.",
            "Judge only visible evidence. Do not redesign, regenerate, or reward Plan E for being newer.",
            "Keep automated architecture QC separate from your qualitative architecture inspection; do not average disagreement.",
            "Compare Plan C and Plan E directly. If Plan C is visually stronger, say so.",
            "The approved Plan E renderer prompt is intent evidence only, never proof that a requested element appears:",
            prompt,
          ].join("\n"),
        }, {
          role: "user",
          content: [
            { type: "text", text: "Image 1 — authoritative original customer room." },
            { type: "image_url", image_url: { url: sourceImageUrl, detail: "high" } },
            { type: "text", text: "Image 2 — newly generated Plan E render under evaluation." },
            { type: "image_url", image_url: { url: generatedDataUrl, detail: "high" } },
            { type: "text", text: "Image 3 — preserved actual Plan C render for report-only comparison; it had no role in generation." },
            { type: "image_url", image_url: { url: await toDataUrl(PLAN_C_IMAGE), detail: "high" } },
            { type: "text", text: "Image 4 — exact selected ceramic lamp-base reference." },
            { type: "image_url", image_url: { url: compilation.references[1]!.source, detail: "high" } },
            { type: "text", text: "Image 5 — exact selected burlap lamp-shade reference." },
            { type: "image_url", image_url: { url: compilation.references[2]!.source, detail: "high" } },
            { type: "text", text: "Return the complete strict JSON evaluation." },
          ],
        }],
        response_format: {
          type: "json_schema",
          json_schema: { name: "v2_step_8_plan_c_vs_e", strict: true, schema: qualitativeSchema },
        },
        max_completion_tokens: 8_000,
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) {
      throw new Error(`Qualitative evaluator unavailable (${response.status}): ${(await response.text()).slice(0, 1000)}`);
    }
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return JSON.parse(payload.choices?.[0]?.message?.content ?? "{}");
  };

  const [technicalQuality, objectiveQuality, qualitativeQuality] = await Promise.all([
    capture("technical_pixel_checks", () => validateGeneratedImage(generated.buffer)),
    capture("objective_post_render_qc", () => gradePostRenderQuality(
      sourceImageUrl, generatedDataUrl, "Earthy Modern",
      expectations, log, catalogReferences,
    )),
    capture("qualitative_plan_c_vs_plan_e", assessQualitatively),
  ]);
  const report = {
    reportType: "v2-step-8-plan-e-single-render",
    runId,
    runStartedAt,
    provenance: {
      experiment5: { path: EXPERIMENT_5, sha256: experiment5.sha256 },
      canonicalPlanESha256: EXPECTED.canonicalPlanE,
      step7: { path: STEP_7, sha256: step7.sha256 },
      validation: { path: STEP_7_VALIDATION, sha256: validation.sha256 },
      compiler: { path: compilerReportPath, sha256: sha256(compilerSerialized) },
      planCComparisonImage: { path: PLAN_C_IMAGE, sha256: EXPECTED.planCImage },
    },
    exactRendererPrompt: prompt,
    rendererPromptWordCount: compilation.wordCount,
    rendererPromptSha256: sha256(prompt),
    compilerAcceptance: compileAcceptance,
    exactReferenceManifest: compilation.redactedReferenceManifest,
    generationConfiguration: {
      provider: "Replicate",
      model: OPENAI_IMAGE_MODEL,
      resolution: "2048x2048",
      quality: "high",
      numberOfImages: 1,
      outputFormat: "png",
      background: "opaque",
    },
    generatedImage: { path: imagePath, sha256: imageSha256 },
    technicalQuality,
    objectiveQuality,
    qualitativeQuality,
    architectureFidelity: {
      automatedObjectiveAssessment: objectiveQuality
        ? (objectiveQuality as { architectureFidelity?: unknown }).architectureFidelity ?? objectiveQuality
        : null,
      qualitativeAssessment:
        (qualitativeQuality as { qualitativeArchitectureAssessment?: unknown } | null)
          ?.qualitativeArchitectureAssessment ?? null,
    },
    directPlanCvsPlanEComparison:
      (qualitativeQuality as { planCvsPlanE?: unknown } | null)?.planCvsPlanE ?? null,
    explicitAnswers:
      (qualitativeQuality as { explicitAnswers?: unknown } | null)?.explicitAnswers ?? null,
    qcErrors,
    events,
    controls: {
      designDirectorCalls: 0,
      correctionCalls: 0,
      deterministicValidationCalls: 0,
      rendererCompilerCalls: 1,
      imageGenerationCalls: 1,
      generatedCandidates: 1,
      automaticRegeneration: false,
      automaticRepair: false,
      stoppedAfterReporting: true,
    },
  };
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  await fs.writeFile(resolvePath(reportPath), serialized, { flag: "wx" });
  const reportSha256 = sha256(serialized);
  await fs.writeFile(resolvePath(manifestPath), `${JSON.stringify({
    runId,
    image: { path: imagePath, sha256: imageSha256 },
    report: { path: reportPath, sha256: reportSha256 },
    compiler: { path: compilerReportPath, sha256: sha256(compilerSerialized) },
    receipt: receiptPath,
    controls: report.controls,
  }, null, 2)}\n`, { flag: "wx" });
  await Promise.all([imagePath, reportPath, manifestPath, receiptPath]
    .map((filePath) => fs.chmod(resolvePath(filePath), 0o444)));
  console.log(JSON.stringify({
    event: "v2_step_8_plan_e_single_render_complete",
    compilerReportPath,
    compilerReportSha256: sha256(compilerSerialized),
    rendererPromptWordCount: compilation.wordCount,
    rendererPromptSha256: sha256(prompt),
    imagePath,
    imageSha256,
    reportPath,
    reportSha256,
    manifestPath,
    qcErrors,
    controls: report.controls,
    explicitAnswers: report.explicitAnswers,
  }));
  if (!technicalQuality || !objectiveQuality || !qualitativeQuality) process.exitCode = 1;
}