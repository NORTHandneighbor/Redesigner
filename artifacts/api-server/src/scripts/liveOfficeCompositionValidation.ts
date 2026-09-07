import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { catalogItems, db, restyleJobsTable } from "@workspace/db";
import { buildImageRoleManifest, type CatalogPromptItem, type PipelineLogger } from "../lib/interiorRestyle.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { startRestyleJob } from "../lib/restyleJobs.js";

const sourceJobId = process.argv.slice(2).find((argument) => argument !== "--");
if (!sourceJobId) throw new Error("Pass a completed office restyle job ID");
const acceptanceRunStartedAt = new Date().toISOString();

const [source] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, sourceJobId)).limit(1);
if (!source || source.roomType !== "home-office") {
  throw new Error("Source job must be an existing home-office redesign");
}

const storage = new ObjectStorageService();
const sourceProducts = (Array.isArray(source.products) ? source.products : []) as CatalogPromptItem[];
const refreshedProducts = await Promise.all(sourceProducts.map(async (product) => {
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

const validationJobId = randomUUID();
const acceptanceRunId =
  `${acceptanceRunStartedAt.replace(/[:.]/g, "-")}-${validationJobId.slice(0, 8)}`;
const reportPath = `reports/office-acceptance-${acceptanceRunId}.json`;
const imagePath = `reports/office-acceptance-${acceptanceRunId}.png`;
const [job] = await db.insert(restyleJobsTable).values({
  id: validationJobId,
  requestKey: `live-office-composition-validation-${validationJobId}`,
  accessToken: randomBytes(32).toString("base64url"),
  status: "queued",
  progress: "Preparing live office validation",
  sourceStorageKey: source.sourceStorageKey,
  prompt: "Pending validated composition prompt",
  products: refreshedProducts,
  candidateSnapshot: source.candidateSnapshot,
  styleId: "earthy-modern",
  moodId: source.moodId,
  roomType: "home-office",
  roomDimensions: source.roomDimensions,
  attemptLog: [],
}).returning();

const log: PipelineLogger = {
  info: (fields, message) => console.log(JSON.stringify({ message, fields })),
};
startRestyleJob(job.id, log);

const deadline = Date.now() + 30 * 60_000;
let completed = job;
while (Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  const [current] = await db.select().from(restyleJobsTable)
    .where(eq(restyleJobsTable.id, job.id)).limit(1);
  if (!current) throw new Error("Validation job disappeared");
  completed = current;
  console.log(JSON.stringify({ jobId: job.id, status: current.status, progress: current.progress }));
  if (current.status === "completed" || current.status === "failed") break;
}

if (completed.status !== "completed" || !completed.outputStorageKey) {
  throw new Error(`Live office validation failed: ${completed.errorMessage ?? completed.status}`);
}

const products = (Array.isArray(completed.products) ? completed.products : []) as CatalogPromptItem[];
const manifest = buildImageRoleManifest(products);
const report = {
  reportType: "live-office-composition-validation",
  acceptanceRunId,
  acceptanceRunStartedAt,
  reportPath,
  imagePath,
  jobId: completed.id,
  status: completed.status,
  sourceStorageKey: completed.sourceStorageKey,
  outputStorageKey: completed.outputStorageKey,
  roomCompositionPlan: completed.compositionPlan,
  compiledGptImagePrompt: completed.prompt,
  productReferenceManifest: manifest.map((entry) => ({
    imageNumber: entry.imageNumber,
    productId: entry.productId,
    productName: entry.productName,
    requiredRole: entry.requiredRole,
    referencePurpose: entry.referencePurpose,
    referenceAngle: entry.referenceAngle,
    catalogImageIndex: entry.catalogImageIndex,
  })),
  structuralGrade: completed.structuralGrade,
};
await fs.mkdir("reports", { recursive: true });
const outputUrl = await storage.getSignedDownloadUrl(completed.outputStorageKey, 300);
const imageResponse = await fetch(outputUrl);
if (!imageResponse.ok) throw new Error(`Could not download generated image: ${imageResponse.status}`);
const outputBuffer = Buffer.from(await imageResponse.arrayBuffer());
const generatedImageSha256 = createHash("sha256").update(outputBuffer).digest("hex");
await fs.writeFile(
  imagePath,
  outputBuffer,
  { flag: "wx" },
);
await fs.writeFile(
  reportPath,
  JSON.stringify({ ...report, generatedImageSha256 }, null, 2),
  { flag: "wx" },
);
console.log(JSON.stringify({
  event: "live_office_validation_complete",
  acceptanceRunId,
  jobId: completed.id,
  report: reportPath,
  image: imagePath,
}));