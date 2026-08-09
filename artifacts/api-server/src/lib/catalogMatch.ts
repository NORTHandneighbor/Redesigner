import { db, catalogItems } from "@workspace/db";
import { desc } from "drizzle-orm";
import type { CatalogPromptItem } from "./interiorRestyle.js";

/**
 * Auto-pick catalog products for a redesign (Client Mode): items whose
 * design direction matches the active direction and whose room types
 * include the target room (or are unrestricted). Newest first, capped so
 * the prompt stays within budget. Failures return [] — the catalog must
 * never break a restyle.
 */
export async function matchCatalogItems(
  roomType: string,
  designDirection = "warm-collected",
  limit = 6,
): Promise<CatalogPromptItem[]> {
  try {
    const rows = await db.select().from(catalogItems).orderBy(desc(catalogItems.createdAt));
    return rows
      .filter((r) => {
        if (r.designDirection !== designDirection) return false;
        try {
          const rooms = JSON.parse(r.roomTypes || "[]") as string[];
          return rooms.length === 0 || rooms.includes(roomType);
        } catch {
          return true;
        }
      })
      .slice(0, limit)
      .map((r) => ({
        name: r.name,
        category: r.category,
        widthIn: r.widthIn,
        depthIn: r.depthIn,
        heightIn: r.heightIn,
        notes: r.notes,
      }));
  } catch {
    return [];
  }
}
