import { db, catalogItems, generatedImageProducts } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import {
  selectProductReferenceImages,
  selectShoppableCatalogItems,
  type CatalogPromptItem,
} from "./interiorRestyle.js";
import { ObjectStorageService } from "./objectStorage.js";

const objectStorageService = new ObjectStorageService();

export interface GeneratedImageRenderProductMetadata {
  productId: string;
  requiredFurnishingRole: string;
  referenceImageUsed: null | {
    hero: { catalogImageIndex: number | null; finalImageNumber: number };
    secondary?: { catalogImageIndex: number | null; finalImageNumber: number };
  };
  includedInFinalImageReferenceSet: boolean;
  /** Reserved for a later product-identity grader; null means not yet scored. */
  productFidelityScore: number | null;
}

export function buildGeneratedImageRenderMetadata(
  renderedItems: CatalogPromptItem[],
  productFidelityScores: Readonly<Record<string, number>> = {},
): GeneratedImageRenderProductMetadata[] {
  const catalogItems = selectShoppableCatalogItems(renderedItems)
    .filter((item): item is CatalogPromptItem & { id: string } => typeof item.id === "string");
  const selected = selectProductReferenceImages(catalogItems);
  const referencesById = new Map<string, {
    hero?: { catalogImageIndex: number | null; finalImageNumber: number };
    secondary?: { catalogImageIndex: number | null; finalImageNumber: number };
  }>();
  selected.forEach((reference, index) => {
    if (!reference.item.id) return;
    const existing = referencesById.get(reference.item.id) ?? {};
    const detail = {
      catalogImageIndex: reference.item.imageUrls?.indexOf(reference.url) ?? null,
      finalImageNumber: index + 2,
    };
    if (detail.catalogImageIndex === -1) detail.catalogImageIndex = null;
    existing[reference.kind] = detail;
    referencesById.set(reference.item.id, existing);
  });

  return catalogItems.map((item) => {
    const references = referencesById.get(item.id);
    return {
      productId: item.id,
      requiredFurnishingRole: item.requiredCategory ?? item.category,
      referenceImageUsed: references?.hero
        ? {
            hero: references.hero,
            ...(references.secondary ? { secondary: references.secondary } : {}),
          }
        : null,
      includedInFinalImageReferenceSet: Boolean(references?.hero),
      productFidelityScore: Number.isFinite(productFidelityScores[item.id])
        ? productFidelityScores[item.id]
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
  productFidelityScores: Readonly<Record<string, number>> = {},
): Promise<void> {
  const ids = shopTheLookItems
    .map((i) => i.id)
    .filter((id): id is string => typeof id === "string");
  const renderMetadata = buildGeneratedImageRenderMetadata(renderedItems, productFidelityScores);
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

  let ids: string[] = [];
  try {
    const parsed = JSON.parse(mapping.catalogItemIds);
    if (Array.isArray(parsed)) ids = parsed.filter((v): v is string => typeof v === "string");
  } catch {
    // malformed → treat as empty
  }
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
