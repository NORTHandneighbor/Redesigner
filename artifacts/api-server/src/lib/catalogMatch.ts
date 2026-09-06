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
 * Auto-pick catalog products for a redesign (Client Mode): items whose
 * design direction matches the active direction and whose room types
 * include the target room (or are unrestricted). Newest first, capped so
 * the prompt stays within budget.
 *
 * Redesigns furnish exclusively from the catalog, so this fails loudly:
 * a DB error throws CatalogUnavailableError (callers should 503) and an
 * empty catalog returns [] (callers should reject rather than let the
 * model invent furniture).
 */
export async function matchCatalogItems(
  roomType: string,
  designDirection = "warm-collected",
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

  // Items may be tagged with the app styles they align with; an untagged
  // item ([] styles) suits any style within its design direction.
  const fitsStyle = (r: (typeof rows)[number]) => {
    if (!styleId) return true;
    try {
      const styles = JSON.parse(r.styles || "[]");
      if (!Array.isArray(styles)) return true;
      return styles.length === 0 || styles.includes(styleId);
    } catch {
      return true;
    }
  };

  // Room compatibility and design direction are hard boundaries. Style is a
  // separate preference axis: explicitly matching or untagged products rank
  // first, then other products in the same room + direction may fill gaps.
  const fitsDirection = (r: (typeof rows)[number]) => {
    try {
      const dirs = JSON.parse(r.designDirections || "[]");
      return Array.isArray(dirs) && dirs.includes(designDirection);
    } catch {
      return false;
    }
  };

  const rankedTiers = [
    rows.filter((r) => fitsDirection(r) && fitsRoom(r) && fitsStyle(r)),
    rows.filter((r) => fitsDirection(r) && fitsRoom(r)),
  ];
  const seen = new Set<(typeof rows)[number]>();
  const matched = rankedTiers.flatMap((tier) =>
    tier.filter((row) => {
      if (seen.has(row)) return false;
      seen.add(row);
      return true;
    }),
  );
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
    compatibleProductCount: matched.length,
    categoriesFound: [...new Set(matched.map((row) => row.category))],
    rejectedProducts: rejected,
  }, "Filtered catalog products by room compatibility");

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
