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
  buildCompositionRequirements,
  buildPreservationRequirements,
  compositionLogSummary,
  planRoomComposition,
} from "../lib/roomCompositionPlan.js";

const jobId = process.argv[2];
if (!jobId) throw new Error("Pass the persisted office validation job ID");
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
        heroReferenceImage: {
          url: primary,
          score: product.heroReferenceImage?.score ?? 0,
          reasons: product.heroReferenceImage?.reasons ?? ["Refreshed from stable catalog storage key"],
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
const eligibleCompositionObjects = [
  ...compositionProducts.map((product) => ({
    objectId: `catalog:${product.id}`,
    kind: "catalog_product",
    label: product.name,
  })),
  ...Object.entries(authoritativePreservationMap).map(([item, mode]) => ({
    objectId: `preserved:${item.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`,
    kind: "preserved_object",
    label: item,
    preservationMode: mode,
  })),
  ...compositionResult.plan.stylingStrategy.designerFillers.map((filler, index) => ({
    objectId: `designer-filler:${index + 1}`,
    kind: "designer_filler",
    label: `${filler.category}: ${filler.purpose}`,
  })),
];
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
const everett = compositionProducts.find((product) => /\bEverett\b/i.test(product.name));
const finalPlacement = everett?.id
  ? placementInstruction(layoutPlan, everett.id)
  : null;
log.info({
  ...compositionLogSummary(compositionResult),
  materialApplications: compositionResult.plan.materialStrategy.materialApplications,
  finalEverettPlacement: finalPlacement,
}, "Validated office composition before GPT Image generation");
const result = await callInteriorDesign(sourceUrl, prompt, log, {
  products: compositionProducts,
  candidateCount: 2,
  imageRoleManifest: manifest,
  styleId: job.styleId ?? undefined,
  roomType: job.roomType,
  roomProgram: roomProgram ?? undefined,
  roomAnalysis,
  layoutPlan,
});

await fs.mkdir("reports", { recursive: true });
await fs.writeFile("reports/live-office-composition-validation.png", result.buffer);
await fs.writeFile("reports/live-office-composition-validation.json", JSON.stringify({
  reportType: "live-office-composition-validation",
  jobId,
  planningStatus: "validated",
  renderStatus: "completed-from-persisted-checkpoint",
  sourceStorageKey: job.sourceStorageKey,
  roomCompositionPlan: compositionResult.plan,
  authoritativePreservationMap,
  eligibleCompositionObjects,
  initialCompositionResult: compositionResult.initialPlanRaw ?? null,
  initialValidatorError: compositionResult.initialValidatorError ?? null,
  repairUsed: compositionResult.repairUsed ?? false,
  repairedCompositionResult: compositionResult.repairedPlanRaw ?? null,
  finalNormalizedVisualAssignments: compositionResult.plan.visualAssignments,
  compositionNeedsEvidence: compositionResult.plan.compositionNeeds,
  compiledGptImagePrompt: prompt,
  finalEverettPlacement: finalPlacement,
  productReferenceManifest: manifest.map((entry) => ({
    imageNumber: entry.imageNumber,
    productId: entry.productId,
    productName: entry.productName,
    requiredRole: entry.requiredRole,
    referenceKind: entry.referenceKind,
    catalogImageIndex: entry.catalogImageIndex,
  })),
  structuralGrade: result.structuralGrade,
}, null, 2));
console.log(JSON.stringify({
  event: "live_office_validation_complete",
  jobId,
  report: "reports/live-office-composition-validation.json",
  image: "reports/live-office-composition-validation.png",
}));