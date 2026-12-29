import { db, catalogItems } from "@workspace/db";
import { eq } from "drizzle-orm";
import { ObjectStorageService } from "./objectStorage.js";
import { inspectCatalogImages } from "./catalogImageWorkflow.js";
import { verifyCatalogReferenceUrl, defaultCatalogReferenceVerificationDependencies } from "./catalogReferenceVerification.js";
import { AppDraftService } from "./appDraftService.js";
import { createAppDraftRouter } from "../routes/appDrafts.js";
import { isValidGenerateToken, statusTokenFor, isValidStatusToken } from "./shopToken.js";
import { appDraftRoutePolicy } from "./appDraftRoutePolicy.js";
import { createRateLimiter } from "./rateLimit.js";
import { customerFindService } from "./customerFindDependencies.js";
import { analyzeSourceRoom } from "./roomAnalysis.js";
import { logger } from "./logger.js";

const storage = new ObjectStorageService();
const parseRoomTypes = (value: string): string[] => {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((room): room is string => typeof room === "string") : [];
  } catch { return []; }
};
const limits = {
  prepare: createRateLimiter({ scope: "app-draft-prepare", limit: 20, windowMs: 60 * 60 * 1000 }),
  execute: createRateLimiter({ scope: "app-draft-execute", limit: 6, windowMs: 60 * 60 * 1000 }),
  analyze: createRateLimiter({ scope: "app-draft-analyze", limit: 6, windowMs: 60 * 60 * 1000 }),
};
const read = async (id: string, name: string) => {
  const file = await storage.getObjectEntityFile(`/objects/drafts/${id}/${name}`);
  return (await file.download())[0];
};
const service = new AppDraftService({
  read,
  writeReview: (id, version, bytes) => storage.writeDraftReview(id, version, bytes),
  write: (id, name, bytes, exclusive = true) => storage.writeDraftEvidence(
    id, name, bytes, name.endsWith(".png") ? "image/png" : name.endsWith(".json") ? "application/json" : "application/octet-stream", exclusive,
  ),
  source: async key => (await (await storage.getObjectEntityFile(key)).download())[0],
  revisionCatalog: async () => {
    const rows = (await db.select().from(catalogItems)).filter(row => !row.archivedAt);
    // Metadata-only catalog listing; reference verification is done at preparation.
    return rows.filter(row => row.imageStorageKey || row.externalImageUrl).map(row => {
      let variantIds: string[] = [];
      try { const value: unknown = JSON.parse(row.availableVariants); if (Array.isArray(value))
        variantIds = value.filter((x): x is string => typeof x === "string" && rows.some(r => r.id === x)); } catch { /* no verified variant relationship */ }
      let styleTags: string[] = [];
      try { const value: unknown = JSON.parse(row.styles); if (Array.isArray(value))
        styleTags = value.filter((x): x is string => typeof x === "string"); } catch { /* no verified style */ }
      return { productId: row.id, name: row.name, category: row.productSubcategory || row.category,
        productSource: "catalog" as const, variantIds, styleTags, placementIntent: "",
        ...(row.widthIn ? { widthIn: row.widthIn } : {}), ...(row.depthIn ? { depthIn: row.depthIn } : {}),
        ...(row.heightIn ? { heightIn: row.heightIn } : {}),
        color: (row.visualAttributes as { dominantColor?: string } | null)?.dominantColor };
    });
  },
  findSelection: (projectId, id) => customerFindService.selection(projectId, id),
  analyzeRoom: async ({ id, sourceSha256, roomType, attempt }) => {
    // Send the saved photo bytes. A signed storage URL is often unreachable
    // from the managed vision provider, which then fails the room analysis.
    const bytes = await read(id, "original-room.png");
    const url = `data:image/png;base64,${bytes.toString("base64")}`;
    return analyzeSourceRoom(url, `customer-photo:${sourceSha256}`, roomType, logger, undefined,
      { schemaVersion: 2, sourceSha256, retryFailed: attempt > 1 });
  },
  product: async id => {
    const [row] = await db.select().from(catalogItems).where(eq(catalogItems.id, id));
    if (!row || row.archivedAt) throw new Error("Selected catalog product is unavailable or archived. Choose an active product.");
    const proof = await inspectCatalogImages(row);
    const url = proof.imageUrl ?? proof.extraImageUrls.find(x => x !== null);
    if (!url) throw new Error(`No usable reference for ${row.name}.`);
    const reference = await verifyCatalogReferenceUrl(url, defaultCatalogReferenceVerificationDependencies());
    if (!reference.ok) throw new Error(`Could not retain the selected reference for ${row.name}.`);
    return { candidate: { id: row.id, name: row.name, category: row.category, visualAttributes: row.visualAttributes ?? undefined },
      bytes: reference.bytes };
  },
  selection: async id => {
    const [row] = await db.select().from(catalogItems).where(eq(catalogItems.id, id));
    if (!row || row.archivedAt) throw new Error("Selected catalog product is unavailable or archived.");
    const candidate = {
      id: row.id, name: row.name, category: row.category,
      productSubcategory: row.productSubcategory, roomTypes: parseRoomTypes(row.roomTypes),
      widthIn: row.widthIn, depthIn: row.depthIn, heightIn: row.heightIn,
      price: row.price, shopUrl: row.shopUrl, visualAttributes: row.visualAttributes ?? undefined,
    };
    // Catalog asset reads only. Never invoke source analysis, planning, rendering or grading.
    try {
      const proof = await inspectCatalogImages(row);
      const url = proof.imageUrl ?? proof.extraImageUrls.find(x => x !== null);
      if (!url) return { candidate, references: [{ error: "Required catalog photo is unavailable." }] };
      const ref = await verifyCatalogReferenceUrl(url, defaultCatalogReferenceVerificationDependencies());
      return { candidate, widthIn: row.widthIn, depthIn: row.depthIn, heightIn: row.heightIn,
        references: ref.ok ? [{ bytes: ref.bytes }] : [{ error: "Required catalog photo could not be retained." }] };
    } catch {
      return { candidate, references: [{ error: "Required catalog photo could not be retained." }] };
    }
  },
});
export default createAppDraftRouter({
  authorizeFinds: (projectId, token, ids) => customerFindService.authorizedSelections(projectId, token, ids),
  service, read,
  enabled: () => appDraftRoutePolicy().enabled,
  customerOnly: () => appDraftRoutePolicy().customerOnly,
  validSource: isValidGenerateToken,
  token: id => statusTokenFor(`draft:${id}`),
  validToken: (id, token) => isValidStatusToken(`draft:${id}`, token),
  // Long-lived, selection-scoped recovery capability, issued only after existing authorization.
  resumeToken: id => statusTokenFor(`saved-selection:${id}`, 10 * 365 * 24 * 60 * 60),
  validResumeToken: (id, token) => isValidStatusToken(`saved-selection:${id}`, token),
  savedFinds: async id => {
    const selection = JSON.parse((await read(id, "customer-selection.json")).toString());
    return Promise.all(selection.products.filter((p: { productSource?: string }) => p.productSource === "customer_find")
      .map(async (p: { findSnapshot?: Record<string, unknown> }) => {
        if (!p.findSnapshot) throw new Error("Saved Find snapshot is unavailable");
        const { imageStorageKey, ...snapshot } = p.findSnapshot;
        return { ...snapshot, origin: "customer_find", createdAt: selection.createdAt, updatedAt: selection.createdAt,
          imageUrl: typeof imageStorageKey === "string" ? await storage.getSignedDownloadUrl(imageStorageKey) : null };
      }));
  },
  limit: async (scope, key) => (await limits[scope].check(key)).ok,
});