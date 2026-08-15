import { db, catalogItems, generatedImageProducts } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import type { CatalogPromptItem } from "./interiorRestyle.js";
import { ObjectStorageService } from "./objectStorage.js";

const objectStorageService = new ObjectStorageService();

/**
 * Persist which catalog products furnished a generated image, so Shop This
 * Look links to the actual items rather than guessing from the pixels.
 */
export async function recordGeneratedImageProducts(
  storageKey: string,
  matchedItems: CatalogPromptItem[],
): Promise<void> {
  const ids = matchedItems
    .map((i) => i.id)
    .filter((id): id is string => typeof id === "string");
  await db
    .insert(generatedImageProducts)
    .values({ storageKey, catalogItemIds: JSON.stringify(ids) })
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
