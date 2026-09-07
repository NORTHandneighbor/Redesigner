import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { catalogItems, db, restyleJobsTable } from "@workspace/db";
import {
  buildImageRoleManifest,
  callInteriorDesign,
  type CatalogPromptItem,
  type PipelineLogger,
} from "../lib/interiorRestyle.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";
import type { RoomLayoutPlan } from "../lib/roomLayoutPlan.js";
import type { RoomProgram } from "../lib/roomProgram.js";

const jobId = process.argv[2];
if (!jobId) throw new Error("Pass the persisted office validation job ID");
const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, jobId)).limit(1);
if (!job || job.roomType !== "home-office" || !job.compositionPlan || !job.layoutPlan) {
  throw new Error("Job does not contain a persisted validated office composition");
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
const result = await callInteriorDesign(sourceUrl, job.prompt, log, {
  products,
  candidateCount: 2,
  imageRoleManifest: manifest,
  styleId: job.styleId ?? undefined,
  roomType: job.roomType,
  roomProgram: job.roomProgram as RoomProgram,
  roomAnalysis: job.roomAnalysis as RoomAnalysis,
  layoutPlan: job.layoutPlan as RoomLayoutPlan,
});

await fs.mkdir("reports", { recursive: true });
await fs.writeFile("reports/live-office-composition-validation.png", result.buffer);
await fs.writeFile("reports/live-office-composition-validation.json", JSON.stringify({
  reportType: "live-office-composition-validation",
  jobId,
  planningStatus: "validated",
  renderStatus: "completed-from-persisted-checkpoint",
  sourceStorageKey: job.sourceStorageKey,
  roomCompositionPlan: job.compositionPlan,
  compiledGptImagePrompt: job.prompt,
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