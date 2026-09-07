import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { catalogItems, db, restyleJobsTable } from "@workspace/db";
import {
  buildImageRoleManifest,
  buildRestylePrompt,
  callInteriorDesign,
  type CatalogPromptItem,
  type PipelineLogger,
} from "../lib/interiorRestyle.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";
import { placementInstruction, type RoomLayoutPlan } from "../lib/roomLayoutPlan.js";
import type { RoomProgram } from "../lib/roomProgram.js";
import {
  buildCompositionObjectRegistry,
  buildCompositionRequirements,
  buildPreservationRequirements,
  compositionLogSummary,
  planRoomComposition,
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
const compositionResult = await planRoomComposition({
  roomAnalysis,
  layoutPlan,
  selectedProducts: compositionProducts,
  roomProgram,
  roomType: job.roomType,
  styleId: job.styleId ?? undefined,
  requirements: buildCompositionRequirements(layoutPlan, compositionProducts),
  preservationRequirements: buildPreservationRequirements(roomAnalysis),
}, log);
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
const redactedManifest = manifest.map((entry) => ({
  imageNumber: entry.imageNumber,
  productId: entry.productId,
  productName: entry.productName,
  requiredRole: entry.requiredRole,
  referencePurpose: entry.referencePurpose,
  referenceAngle: entry.referenceAngle,
  catalogImageIndex: entry.catalogImageIndex,
}));
const everett = compositionProducts.find((product) => /\bEverett\b/i.test(product.name));
const finalPlacement = everett?.id
  ? placementInstruction(layoutPlan, everett.id)
  : null;
log.info({
  rawCompositionDesignDecisions: compositionResult.designDecisions ?? null,
  transformationOpportunity:
    compositionResult.designDecisions?.transformationOpportunity ?? null,
  styleCounterbalance:
    compositionResult.designDecisions?.styleCounterbalance ?? null,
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
});

await fs.mkdir("reports", { recursive: true });
const generatedImageSha256 = createHash("sha256").update(result.buffer).digest("hex");
await fs.writeFile(imagePath, result.buffer, { flag: "wx" });
await fs.writeFile(reportPath, JSON.stringify({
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
  canonicalObjectRegistry,
  deterministicNormalizations: compositionResult.deterministicNormalizations ?? [],
  rawCompositionDesignDecisions: compositionResult.designDecisions ?? null,
  transformationOpportunity:
    compositionResult.designDecisions?.transformationOpportunity ?? null,
  styleCounterbalance:
    compositionResult.designDecisions?.styleCounterbalance ?? null,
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
}, null, 2), { flag: "wx" });
console.log(JSON.stringify({
  event: "live_office_validation_complete",
  acceptanceRunId,
  jobId,
  report: reportPath,
  image: imagePath,
}));