import { db, catalogItems, generatedImageProducts } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import {
  selectProductReferenceImages,
  selectShoppableCatalogItems,
  normalizedCatalogRequiredRole,
  type CatalogPromptItem,
  type ImageRoleManifestEntry,
} from "./interiorRestyle.js";
import type { CatalogProductFidelityFinding } from "./designImageQuality.js";
import { ObjectStorageService } from "./objectStorage.js";

const objectStorageService = new ObjectStorageService();

export interface GeneratedImageRenderProductMetadata {
  productId: string;
  requiredFurnishingRole: string;
  referenceImageUsed: null | {
    primary: { catalogImageIndex: number | null; finalImageNumber: number };
    secondary?: { catalogImageIndex: number | null; finalImageNumber: number };
  };
  includedInFinalImageReferenceSet: boolean;
  /** Reserved for a later product-identity grader; null means not yet scored. */
  productFidelityScore: number | null;
  productFidelity: Omit<CatalogProductFidelityFinding, "product_id"> | null;
}

export function buildGeneratedImageRenderMetadata(
  renderedItems: CatalogPromptItem[],
  productFidelityFindings: Readonly<Record<string, CatalogProductFidelityFinding>> = {},
  imageRoleManifest?: ImageRoleManifestEntry[],
): GeneratedImageRenderProductMetadata[] {
  const catalogItems = selectShoppableCatalogItems(renderedItems)
    .filter((item): item is CatalogPromptItem & { id: string } => typeof item.id === "string");
  const referencesById = new Map<string, {
    primary?: { catalogImageIndex: number | null; finalImageNumber: number };
    secondary?: { catalogImageIndex: number | null; finalImageNumber: number };
  }>();
  const selected = imageRoleManifest ?? selectProductReferenceImages(catalogItems).flatMap((reference, index) =>
    reference.item.id
      ? [{
          productId: reference.item.id,
          referenceAngle: reference.angle,
          catalogImageIndex: reference.item.imageUrls?.indexOf(reference.url) ?? null,
          imageNumber: index + 2,
        }]
      : []);
  selected.forEach((reference) => {
    const existing = referencesById.get(reference.productId) ?? {};
    const detail = {
      catalogImageIndex: reference.catalogImageIndex,
      finalImageNumber: reference.imageNumber,
    };
    if (detail.catalogImageIndex === -1) detail.catalogImageIndex = null;
    existing[reference.referenceAngle] = detail;
    referencesById.set(reference.productId, existing);
  });

  return catalogItems.map((item) => {
    const references = referencesById.get(item.id);
    return {
      productId: item.id,
      requiredFurnishingRole: normalizedCatalogRequiredRole(item),
      referenceImageUsed: references?.primary
        ? {
            primary: references.primary,
            ...(references.secondary ? { secondary: references.secondary } : {}),
          }
        : null,
      includedInFinalImageReferenceSet: Boolean(references?.primary),
      productFidelityScore: Number.isFinite(productFidelityFindings[item.id]?.score)
        ? productFidelityFindings[item.id].score
        : null,
      productFidelity: productFidelityFindings[item.id]
        ? {
            detected: productFidelityFindings[item.id].detected,
            identity_confidence: productFidelityFindings[item.id].identity_confidence,
            shape_match: productFidelityFindings[item.id].shape_match,
            material_match: productFidelityFindings[item.id].material_match,
            color_match: productFidelityFindings[item.id].color_match,
            placement_match: productFidelityFindings[item.id].placement_match,
            score: productFidelityFindings[item.id].score,
            evidence: productFidelityFindings[item.id].evidence,
          }
        : null,
    };
  });
}

/**
 * Persist which catalog products furnished a generated image, so Shop This
 * Look links to the actual items rather than guessing from the pixels.
 */
export async function recordGeneratedImageProducts(
  storageKey: string,
  shopTheLookItems: CatalogPromptItem[],
  renderedItems: CatalogPromptItem[] = shopTheLookItems,
  productFidelityFindings: Readonly<Record<string, CatalogProductFidelityFinding>> = {},
  imageRoleManifest?: ImageRoleManifestEntry[],
): Promise<void> {
  const ids = selectShoppableCatalogItems(shopTheLookItems)
    .map((i) => i.id)
    .filter((id): id is string => typeof id === "string");
  const renderMetadata = buildGeneratedImageRenderMetadata(
    renderedItems,
    productFidelityFindings,
    imageRoleManifest,
  );
  await db
    .insert(generatedImageProducts)
    .values({ storageKey, catalogItemIds: JSON.stringify(ids), renderMetadata })
    .onConflictDoNothing();
}

export interface ShopTheLookProduct {
  name: string;
  category: string;
  description: string;
  price: number | null;
  shopUrl: string;
  imageUrl: string | null;
}

export function resolveShopProductIds(
  catalogItemIds: string,
  renderMetadata: unknown,
): string[] {
  let ids: string[] = [];
  try {
    const parsed = JSON.parse(catalogItemIds);
    if (Array.isArray(parsed)) ids = parsed.filter((value): value is string => typeof value === "string");
  } catch {
    // malformed legacy value → try immutable render metadata below
  }
  if (ids.length === 0 && Array.isArray(renderMetadata)) {
    ids = renderMetadata
      .map((entry) =>
        entry && typeof entry === "object" && typeof (entry as { productId?: unknown }).productId === "string"
          ? (entry as { productId: string }).productId
          : null)
      .filter((id): id is string => Boolean(id));
  }
  return [...new Set(ids)];
}

/**
 * The actual catalog products used in a generated image, with their real shop
 * links. Returns null when we have no record for this image (e.g. it was
 * generated before product tracking existed).
 */
export async function getShopTheLookItems(storageKey: string): Promise<ShopTheLookProduct[] | null> {
  const [mapping] = await db
    .select()
    .from(generatedImageProducts)
    .where(eq(generatedImageProducts.storageKey, storageKey));
  if (!mapping) return null;

  const ids = resolveShopProductIds(mapping.catalogItemIds, mapping.renderMetadata);
  // Older renders could persist an empty Shop the Look list when the optional
  // post-render presence check was unavailable or overly conservative. The
  // immutable render metadata still records every real catalog product sent to
  // the accepted render, so use it to recover those links.
  if (ids.length === 0) return [];

  const rows = await db.select().from(catalogItems).where(inArray(catalogItems.id, ids));
  const byId = new Map(rows.map((r) => [r.id, r]));

  return Promise.all(
    ids
      .map((id) => byId.get(id))
      .filter((r): r is NonNullable<typeof r> => r !== undefined)
      .map(async (r) => {
        let imageUrl: string | null = r.externalImageUrl ?? null;
        if (!imageUrl && r.imageStorageKey) {
          try {
            imageUrl = await objectStorageService.getSignedDownloadUrl(r.imageStorageKey);
          } catch {
            imageUrl = null;
          }
        }
        return {
          name: r.name,
          category: r.category,
          description: r.notes ?? "",
          price: r.price ?? null,
          shopUrl: r.shopUrl,
          imageUrl,
        };
      }),
  );
}
