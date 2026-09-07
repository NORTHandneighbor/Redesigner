import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { catalogItems, db, restyleJobsTable } from "@workspace/db";
import {
  buildImageRoleManifest,
  buildRendererAuthorityClasses,
  buildRequiredVisibleInterventionExpectations,
  buildRestylePrompt,
  callInteriorDesign,
  gradePostRenderQuality,
  type CatalogPromptItem,
  type CatalogGradeReference,
  type PipelineLogger,
  type RequiredVisibleInterventionExpectation,
} from "../lib/interiorRestyle.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";
import { placementInstruction, type RoomLayoutPlan } from "../lib/roomLayoutPlan.js";
import type { RoomProgram } from "../lib/roomProgram.js";
import {
  buildCompositionObjectRegistry,
  buildCompositionRequirements,
  buildPreservationRequirements,
  assembleRoomCompositionPlan,
  compositionLogSummary,
  parseCompositionDesignDecisionsOutput,
  planRoomComposition,
  resolveCompositionStrategies,
  type RoomCompositionPlannerInput,
  type RoomCompositionPlannerResult,
} from "../lib/roomCompositionPlan.js";

const jobId = process.argv.slice(2).find((argument) => argument !== "--");
if (!jobId) throw new Error("Pass the persisted office validation job ID");
const acceptanceRunStartedAt = new Date().toISOString();
const acceptanceRunId = `${acceptanceRunStartedAt.replace(/[:.]/g, "-")}-${jobId.slice(0, 8)}`;
const reportPath = `reports/office-acceptance-${acceptanceRunId}.json`;
const imagePath = `reports/office-acceptance-${acceptanceRunId}.png`;
const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, jobId)).limit(1);
if (!job || job.roomType !== "home-office" || !job.roomAnalysis || !job.layoutPlan) {
  throw new Error("Job does not contain a persisted validated office layout");
}

const storage = new ObjectStorageService();
const persistedProducts = (Array.isArray(job.products) ? job.products : []) as CatalogPromptItem[];
const products = await Promise.all(persistedProducts.map(async (product) => {
  if (!product.id || product.isPlaceholder) return product;
  const [catalog] = await db.select().from(catalogItems)
    .where(eq(catalogItems.id, product.id)).limit(1);
  if (!catalog) return product;
  const primary = catalog.imageStorageKey
    ? await storage.getSignedDownloadUrl(catalog.imageStorageKey, 3600)
    : catalog.externalImageUrl;
  return primary
    ? {
        ...product,
        imageUrls: [primary],
        primaryReferenceImage: {
          url: primary,
          score: product.primaryReferenceImage?.score ?? 0,
          reasons: product.primaryReferenceImage?.reasons ?? ["Refreshed from stable catalog storage key"],
        },
      }
    : product;
}));
const manifest = buildImageRoleManifest(products);
const sourceUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);
const log: PipelineLogger = {
  info: (fields, message) => console.log(JSON.stringify({ message, fields })),
};
const roomAnalysis = job.roomAnalysis as RoomAnalysis;
const layoutPlan = job.layoutPlan as RoomLayoutPlan;
const roomProgram = job.roomProgram as RoomProgram | null;
const compositionProducts = products.filter(
  (product) => !product.isPlaceholder && Boolean(product.id),
);
const compositionInput: RoomCompositionPlannerInput = {
  roomAnalysis,
  layoutPlan,
  selectedProducts: compositionProducts,
  roomProgram,
  roomType: job.roomType,
  styleId: job.styleId ?? undefined,
  requirements: buildCompositionRequirements(layoutPlan, compositionProducts),
  preservationRequirements: buildPreservationRequirements(roomAnalysis),
};
const replayDecisionPath = process.env.OFFICE_COMPOSITION_DECISIONS_PATH;
const compositionResult: RoomCompositionPlannerResult = replayDecisionPath
  ? await (async () => {
      const raw = await fs.readFile(replayDecisionPath, "utf8");
      const decisions = parseCompositionDesignDecisionsOutput(compositionInput, raw);
      const resolution = resolveCompositionStrategies(compositionInput, decisions);
      return {
        plan: assembleRoomCompositionPlan(compositionInput, resolution.decisions),
        designDecisions: decisions,
        rawDesignDecisions: raw,
        strategyResolutions: resolution.records,
        plannerProvider: "scout",
        plannerFallbackUsed: false,
        repairStatus: "not_needed",
      };
    })()
  : await planRoomComposition(compositionInput, log);
const authoritativePreservationMap = Object.fromEntries(
  buildPreservationRequirements(roomAnalysis)
    .filter((entry) => entry.mode === "exact" || entry.mode === "functional")
    .map((entry) => [entry.item, entry.mode]),
);
const canonicalObjectRegistry = buildCompositionObjectRegistry(
  {
    selectedProducts: compositionProducts,
    roomAnalysis,
  },
  buildPreservationRequirements(roomAnalysis)
    .filter((entry) => entry.mode === "exact" || entry.mode === "functional"),
  compositionResult.plan.stylingStrategy.designerFillers,
);
const rendererAuthority = buildRendererAuthorityClasses(
  job.roomType,
  roomAnalysis,
  compositionProducts,
  manifest,
  compositionResult.plan,
);
const prompt = buildRestylePrompt(
  job.styleId ?? undefined,
  job.roomType,
  job.roomDimensions ?? undefined,
  compositionProducts,
  roomProgram?.moodId ?? job.moodId ?? undefined,
  roomAnalysis,
  roomProgram,
  layoutPlan,
  manifest,
  compositionResult.plan,
);
const rendererPromptWordCount = prompt.trim().split(/\s+/).filter(Boolean).length;
if (process.env.OFFICE_ACCEPTANCE_PREFLIGHT_ONLY === "1") {
  console.log(JSON.stringify({
    event: "office_acceptance_preflight_complete",
    rendererPromptWordCount,
    exactFinalRendererPrompt: prompt,
    rawCompositionDesignDecisions: compositionResult.designDecisions,
    approvedFillers: compositionResult.plan.stylingStrategy.designerFillers,
    rendererAuthority,
    compositionRichnessBefore: compositionResult.plan.compositionRichnessBefore,
    compositionRichnessAfter: compositionResult.plan.compositionRichnessAfter,
    supportingInterventionsAdded: compositionResult.plan.supportingInterventionsAdded,
    surfaceStylingPlans: compositionResult.plan.surfaceStylingPlans,
    scaleDistribution: compositionResult.plan.scaleDistribution,
    functionalClutterRefinements: compositionResult.plan.functionalClutterRefinements,
  }, null, 2));
  process.exit(0);
}
if (rendererPromptWordCount < 325 || rendererPromptWordCount > 425) {
  throw new Error(
    `Renderer prompt must be 325–425 words for persisted office acceptance; got ${rendererPromptWordCount}`,
  );
}
if (prompt.split("\n").length !== 8) {
  throw new Error("Renderer prompt must contain exactly eight sections");
}
const redactedManifest = manifest.map((entry) => ({
  imageNumber: entry.imageNumber,
  productId: entry.productId,
  productName: entry.productName,
  requiredRole: entry.requiredRole,
  referencePurpose: entry.referencePurpose,
  referenceAngle: entry.referenceAngle,
  catalogImageIndex: entry.catalogImageIndex,
}));
const requiredVisibleInterventions: RequiredVisibleInterventionExpectation[] =
  buildRequiredVisibleInterventionExpectations(compositionResult.plan, roomAnalysis);
const catalogGradeReferences: CatalogGradeReference[] = manifest
  .filter((entry) => entry.referenceAngle === "primary")
  .map((entry) => ({
    productId: entry.productId,
    productName: entry.productName,
    requiredRole: entry.requiredRole,
    url: entry.referenceUrl,
    prominent: true,
  }));
const everett = compositionProducts.find((product) => /\bEverett\b/i.test(product.name));
const finalPlacement = everett?.id
  ? placementInstruction(layoutPlan, everett.id)
  : null;
log.info({
  rawCompositionDesignDecisions: compositionResult.designDecisions ?? null,
  transformationOpportunity:
    compositionResult.designDecisions?.transformationOpportunity ?? null,
  styleRiskSignals:
    compositionResult.designDecisions?.styleRiskSignals ?? [],
  styleResponse:
    compositionResult.designDecisions?.styleResponse ?? null,
  strategyResolutions: compositionResult.strategyResolutions ?? [],
  approvedFillers: compositionResult.plan.stylingStrategy.designerFillers,
  finalRoomCompositionPlan: compositionResult.plan,
  exactFinalRendererPrompt: prompt,
  rendererPromptWordCount,
  productReferenceManifest: redactedManifest,
  ...compositionLogSummary(compositionResult),
  materialApplications: compositionResult.plan.materialStrategy.materialApplications,
  finalEverettPlacement: finalPlacement,
}, "Validated office composition before GPT Image generation");
const result = await callInteriorDesign(sourceUrl, prompt, log, {
  products: compositionProducts,
  candidateCount: 1,
  imageRoleManifest: manifest,
  styleId: job.styleId ?? undefined,
  roomType: job.roomType,
  roomProgram: roomProgram ?? undefined,
  roomAnalysis,
  layoutPlan,
  allowRenderRetry: false,
});
const postRenderQuality = await gradePostRenderQuality(
  sourceUrl,
  `data:image/png;base64,${result.buffer.toString("base64")}`,
  job.styleId === "earthy-modern" || !job.styleId ? "Earthy Modern" : job.styleId,
  requiredVisibleInterventions,
  log,
  catalogGradeReferences,
);
if (!postRenderQuality) {
  throw new Error("Report-only post-render QC must complete for persisted office acceptance");
}
const reportedInterventions = new Set(
  postRenderQuality.requiredVisibleInterventions.map((item) => item.expectedDescription),
);
if (requiredVisibleInterventions.some(
  (item) => !reportedInterventions.has(item.expectedDescription),
)) {
  throw new Error("Report-only post-render QC omitted a required-visible intervention");
}

await fs.mkdir("reports", { recursive: true });
const generatedImageSha256 = createHash("sha256").update(result.buffer).digest("hex");
await fs.writeFile(imagePath, result.buffer, { flag: "wx" });
const report = {
  reportType: "live-office-composition-validation",
  acceptanceRunId,
  acceptanceRunStartedAt,
  reportPath,
  imagePath,
  jobId,
  planningStatus: "validated",
  renderStatus: "completed-from-persisted-checkpoint",
  sourceStorageKey: job.sourceStorageKey,
  roomCompositionPlan: compositionResult.plan,
  authoritativePreservationMap,
  architectureLocked: rendererAuthority.architectureLocked,
  productExact: rendererAuthority.productExact,
  designMutable: rendererAuthority.designMutable,
  functionalHero: rendererAuthority.functionalHero,
  heroType: rendererAuthority.heroType,
  compositionRichnessBefore: compositionResult.plan.compositionRichnessBefore,
  compositionRichnessAfter: compositionResult.plan.compositionRichnessAfter,
  supportingInterventionsAdded: compositionResult.plan.supportingInterventionsAdded ?? [],
  surfaceStylingPlans: compositionResult.plan.surfaceStylingPlans ?? [],
  scaleDistribution: compositionResult.plan.scaleDistribution,
  functionalClutterRefinements: compositionResult.plan.functionalClutterRefinements ?? [],
  canonicalObjectRegistry,
  deterministicNormalizations: compositionResult.deterministicNormalizations ?? [],
  rawCompositionDesignDecisions: compositionResult.designDecisions ?? null,
  transformationOpportunity:
    compositionResult.designDecisions?.transformationOpportunity ?? null,
  styleRiskSignals:
    compositionResult.designDecisions?.styleRiskSignals ?? [],
  styleResponse:
    compositionResult.designDecisions?.styleResponse ?? null,
  strategyResolutions: compositionResult.strategyResolutions ?? [],
  rawCompositionDesignDecisionPayload: compositionResult.rawDesignDecisions ?? null,
  initialCompositionResult: compositionResult.initialPlanRaw ?? null,
  initialValidatorError: compositionResult.initialValidatorError ?? null,
  repairUsed: compositionResult.repairUsed ?? false,
  repairStatus: compositionResult.repairStatus ?? "not_needed",
  repairedCompositionResult: compositionResult.repairedPlanRaw ?? null,
  finalNormalizedVisualAssignments: compositionResult.plan.visualAssignments,
  finalHero: {
    objectId: compositionResult.plan.heroObjectId,
    label: compositionResult.plan.heroElement,
  },
  finalFillerStates: compositionResult.plan.stylingStrategy.designerFillers.map(
    (filler, index) => ({
      objectId: `designer-filler:${filler.id ?? index + 1}`,
      category: filler.category,
      state: filler.state,
      interventionTier: filler.interventionTier,
      scaleClass: filler.scaleClass,
      renderExpectation: filler.renderExpectation,
    }),
  ),
  compositionNeedsEvidence: compositionResult.plan.compositionNeeds,
  approvedFillers: compositionResult.plan.stylingStrategy.designerFillers,
  compiledGptImagePrompt: prompt,
  exactFinalRendererPrompt: prompt,
  rendererPromptWordCount,
  finalEverettPlacement: finalPlacement,
  productReferenceManifest: redactedManifest,
  generatedImageSha256,
  structuralGrade: result.structuralGrade,
  requiredVisibleInterventionExpectations: requiredVisibleInterventions,
  requiredVisibleInterventionQc: postRenderQuality?.requiredVisibleInterventions ?? null,
  compositionStyleAssessment: postRenderQuality?.compositionStyleAssessment ?? null,
  finalStyleAssessment: postRenderQuality?.holisticStyleAssessment ?? null,
  catalogFidelity: postRenderQuality?.catalogFidelity ??
    result.structuralGrade?.catalog_product_fidelity_details ?? null,
  architectureFidelity: postRenderQuality?.architectureFidelity ?? null,
  postRenderQualityReport: postRenderQuality,
};
await fs.writeFile(reportPath, JSON.stringify(report, null, 2), { flag: "wx" });
const exportsDir = `reports/office-acceptance-${acceptanceRunId}-exports`;
await fs.mkdir(exportsDir);
const decisionsExportPath = `${exportsDir}/CompositionDesignDecisions.json`;
const rendererPromptExportPath = `${exportsDir}/final-renderer-prompt.txt`;
await fs.writeFile(
  decisionsExportPath,
  JSON.stringify(report.rawCompositionDesignDecisions, null, 2),
  { flag: "wx" },
);
await fs.writeFile(rendererPromptExportPath, `${report.exactFinalRendererPrompt}\n`, { flag: "wx" });
console.log(JSON.stringify({
  event: "live_office_validation_complete",
  acceptanceRunId,
  jobId,
  report: reportPath,
  image: imagePath,
  decisionsExport: decisionsExportPath,
  rendererPromptExport: rendererPromptExportPath,
}));