import { db, catalogItems } from "@workspace/db";
import { asc } from "drizzle-orm";
import type { CatalogPromptItem, PipelineLogger } from "./interiorRestyle.js";
import { ObjectStorageService } from "./objectStorage.js";
import { parseProductVisualAttributes } from "./catalogCasting.js";

const objectStorageService = new ObjectStorageService();

function parseStringArray(raw: string | null | undefined): string[] {
  try {
    const value = JSON.parse(raw || "[]");
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

/** Thrown when the catalog cannot be read (DB failure) — distinct from an empty catalog. */
export class CatalogUnavailableError extends Error {
  constructor() {
    super("Product catalog is temporarily unavailable");
    this.name = "CatalogUnavailableError";
  }
}

/**
 * Return catalog candidates for a redesign. Room compatibility is the hard
 * boundary. Within that boundary, explicit style matches rank first and all
 * remaining room-compatible products form the fallback tier.
 *
 * Redesigns furnish exclusively from the catalog, so this fails loudly:
 * a DB error throws CatalogUnavailableError (callers should 503) and an
 * empty catalog returns [] (callers should reject rather than let the
 * model invent furniture).
 */
export async function matchCatalogItems(
  roomType: string,
  styleId?: string,
  limit = 24,
  log?: PipelineLogger,
): Promise<CatalogPromptItem[]> {
  let rows;
  try {
    rows = await db.select().from(catalogItems).orderBy(asc(catalogItems.id));
  } catch {
    throw new CatalogUnavailableError();
  }

  const roomCompatibility = (r: (typeof rows)[number]): { matches: boolean; reason?: string } => {
    try {
      const rooms = JSON.parse(r.roomTypes || "[]");
      if (!Array.isArray(rooms)) return { matches: false, reason: "roomTypes is not an array" };
      return rooms.length === 0 || rooms.includes(roomType)
        ? { matches: true }
        : { matches: false, reason: `not tagged for ${roomType}` };
    } catch {
      return { matches: false, reason: "roomTypes is malformed" };
    }
  };
  const fitsRoom = (r: (typeof rows)[number]) => roomCompatibility(r).matches;

  const hasImage = (row: (typeof rows)[number]): boolean => {
    if (row.imageStorageKey || row.externalImageUrl) return true;
    return parseStringArray(row.extraImageKeys).length > 0 ||
      parseStringArray(row.externalImageUrls).length > 0;
  };
  const dimensionCount = (row: (typeof rows)[number]): number =>
    [row.widthIn, row.depthIn, row.heightIn]
      .filter((value) => typeof value === "number" && Number.isFinite(value) && value > 0)
      .length;
  const hasCategory = (row: (typeof rows)[number]): boolean =>
    typeof row.category === "string" && row.category.trim().length > 0;
  const exactStyleMatch = (row: (typeof rows)[number]): boolean =>
    Boolean(styleId && parseStringArray(row.styles).includes(styleId));
  const metadataScore = (row: (typeof rows)[number]): number =>
    (hasCategory(row) ? 8 : 0) +
    (hasImage(row) ? 4 : 0) +
    dimensionCount(row);

  // designDirections remains catalog metadata for legacy records, but it is
  // deliberately absent from matching and ranking.
  const matched = rows
    .filter(fitsRoom)
    .sort((left, right) => {
      const styleDifference = Number(exactStyleMatch(right)) - Number(exactStyleMatch(left));
      if (styleDifference !== 0) return styleDifference;
      const metadataDifference = metadataScore(right) - metadataScore(left);
      if (metadataDifference !== 0) return metadataDifference;
      const categoryDifference = (left.category ?? "").localeCompare(right.category ?? "");
      if (categoryDifference !== 0) return categoryDifference;
      return left.id.localeCompare(right.id);
    });
  const rejected = rows.flatMap((row) => {
    const compatibility = roomCompatibility(row);
    return compatibility.matches ? [] : [{
      id: row.id,
      name: row.name,
      category: row.category,
      reason: compatibility.reason,
    }];
  });
  log?.info({
    roomType,
    styleId: styleId ?? null,
    compatibleProductCount: matched.length,
    exactStyleMatchCount: matched.filter(exactStyleMatch).length,
    roomFallbackCount: matched.filter((row) => !exactStyleMatch(row)).length,
    categoriesFound: [...new Set(matched.map((row) => row.category))],
    rejectedProducts: rejected,
  }, "Ranked room-compatible catalog products");

  return Promise.all(
    matched.slice(0, limit).map(async (r) => {
      // Sign product photos (primary + extra angles) so the model can see the
      // real pieces. A failed signature just drops that photo from reference.
      const keys: string[] = [];
      if (r.imageStorageKey) keys.push(r.imageStorageKey);
      try {
        const extras = JSON.parse(r.extraImageKeys || "[]");
        if (Array.isArray(extras)) keys.push(...extras.filter((k): k is string => typeof k === "string"));
      } catch {
        // ignore malformed extras
      }
      const imageUrls = (
        await Promise.all(
          keys.map(async (key) => {
            try {
              return await objectStorageService.getSignedDownloadUrl(key, 3600);
            } catch {
              return null;
            }
          }),
        )
      ).filter((u): u is string => u !== null);
      if (imageUrls.length === 0 && r.externalImageUrl) imageUrls.push(r.externalImageUrl);
      try {
        const externalExtras = JSON.parse(r.externalImageUrls || "[]");
        if (Array.isArray(externalExtras)) {
          imageUrls.push(
            ...externalExtras.filter(
              (url): url is string => typeof url === "string" && /^https?:\/\//i.test(url),
            ),
          );
        }
      } catch {
        // ignore malformed external image metadata
      }
      return {
        id: r.id,
        name: r.name,
        shopUrl: r.shopUrl,
        category: r.category,
        widthIn: r.widthIn,
        depthIn: r.depthIn,
        heightIn: r.heightIn,
        notes: r.notes,
        styles: parseStringArray(r.styles),
        designDirections: parseStringArray(r.designDirections),
        visualAttributes: parseProductVisualAttributes(r.visualAttributes),
        imageUrls,
      };
    }),
  );
}
