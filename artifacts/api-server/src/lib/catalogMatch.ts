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

export interface CatalogImageCandidate {
  url: string;
  sourceHint: string;
  primary: boolean;
  sourceOrder: number;
}

export interface CatalogMatchOptions {
  /**
   * Fresh catalog furnishing needs role casting to see every room-compatible
   * product before verified-image filtering, including products beyond the
   * general-purpose retrieval limit and rows without reference metadata.
   */
  includeMissingReferenceMetadata?: boolean;
}

/** Fresh casting must not let retrieval rank/limit hide a valid role alternative. */
export function selectCatalogCandidateRows<T>(
  matched: T[],
  limit: number,
  includeAllRoomMatches: boolean,
): T[] {
  return includeAllRoomMatches ? matched : matched.slice(0, limit);
}

function resolutionHint(source: string): number {
  const dimensions = [...source.matchAll(/(?:^|[^\d])(\d{3,5})[x_-](\d{3,5})(?:[^\d]|$)/gi)]
    .map((match) => Number(match[1]) * Number(match[2]));
  const widthParams = [...source.matchAll(/[?&](?:w|width)=([0-9]{3,5})/gi)]
    .map((match) => Number(match[1]) ** 2);
  return Math.max(0, ...dimensions, ...widthParams);
}

export function scoreCatalogImageReference(
  sourceHint: string,
  options: { primary: boolean; sourceOrder: number },
): { score: number; reasons: string[]; view: "three-quarter" | "front" | "side" | "unknown" } {
  let text = sourceHint.toLowerCase();
  try {
    text = decodeURIComponent(sourceHint).toLowerCase();
  } catch {
    // A malformed escape in an external URL should not discard the product.
  }
  const reasons: string[] = [];
  let score = options.primary ? 24 : Math.max(0, 10 - options.sourceOrder);
  if (options.primary) reasons.push("designated primary");

  const threeQuarter = /(?:3[\s_-]?4|three[\s_-]?quarter|threequarter|angled|angle-view)/.test(text);
  const front = /(?:^|[/_.-])(front|hero)(?:[/_.-]|$)/.test(text);
  const side = /(?:^|[/_.-])(side|profile)(?:[/_.-]|$)/.test(text);
  const isolated = /(isolated|cutout|cut-out|product-only|white[-_ ]?background|studio)/.test(text);
  const neutral = /(neutral[-_ ]?background|white[-_ ]?background|gray[-_ ]?background|grey[-_ ]?background)/.test(text);
  const complete = /(full[-_ ]?(?:view|product|silhouette)|complete[-_ ]?(?:view|product|silhouette)|uncropped)/.test(text);
  const distracting = /(lifestyle|in[-_ ]?room|roomscene|detail|close[-_ ]?up|swatch)/.test(text);
  if (threeQuarter) { score += 24; reasons.push("three-quarter view"); }
  else if (front) { score += 12; reasons.push("clear front view"); }
  else if (side) { score += 5; reasons.push("side view"); }
  if (isolated) { score += 20; reasons.push("isolated product photography"); }
  if (neutral) { score += 12; reasons.push("neutral background"); }
  if (complete) { score += 16; reasons.push("complete visible silhouette"); }
  if (distracting) { score -= 28; reasons.push("penalized lifestyle/detail framing"); }
  const pixels = resolutionHint(text);
  if (pixels >= 2_000_000) { score += 18; reasons.push("high-resolution source"); }
  else if (pixels >= 1_000_000) { score += 10; reasons.push("usable resolution source"); }
  return {
    score,
    reasons,
    view: threeQuarter ? "three-quarter" : front ? "front" : side ? "side" : "unknown",
  };
}

function needsSecondAngle(category: string, name: string): boolean {
  return /\b(sectional|modular|chaise|sleeper|bunk|canopy|extendable|drop[- ]leaf|recliner|corner|l[- ]shaped)\b/i
    .test(`${category} ${name}`);
}

export function choosePrimaryReferenceImage(
  candidates: CatalogImageCandidate[],
  product: {
    category: string;
    name: string;
    referenceImagePreference?: string | null;
  },
): CatalogPromptItem["primaryReferenceImage"] {
  const preference = product.referenceImagePreference ?? "auto";
  const ranked = candidates
    .map((candidate) => {
      const scored = scoreCatalogImageReference(candidate.sourceHint, candidate);
      const preferred = preference === "primary"
        ? candidate.primary
        : preference !== "auto" && scored.view === preference;
      return { candidate, ...scored, preferred };
    })
    .sort((left, right) =>
      Number(right.preferred) - Number(left.preferred) ||
      right.score - left.score ||
      left.candidate.sourceOrder - right.candidate.sourceOrder);
  const primary = ranked[0];
  if (!primary) return undefined;
  const secondary = needsSecondAngle(product.category, product.name)
    ? ranked.slice(1).find((candidate) =>
        candidate.view !== "unknown" &&
        candidate.view !== primary.view &&
        candidate.score >= 55 &&
        candidate.score >= primary.score - 40
      )
    : undefined;
  return {
    url: primary.candidate.url,
    score: primary.score,
    reasons: primary.reasons,
    ...(secondary ? { secondaryUrl: secondary.candidate.url, secondaryScore: secondary.score } : {}),
  };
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
  options: CatalogMatchOptions = {},
): Promise<CatalogPromptItem[]> {
  let rows;
  try {
    rows = (await db.select().from(catalogItems).orderBy(asc(catalogItems.id))).filter(row => !row.archivedAt);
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
  const hasCurrentImageMetadata = (row: (typeof rows)[number]): boolean =>
    Boolean(row.imageStorageKey?.trim()) ||
    Boolean(row.externalImageUrl && /^https?:\/\//i.test(row.externalImageUrl.trim())) ||
    parseStringArray(row.extraImageKeys).some((key) => key.trim().length > 0) ||
    parseStringArray(row.externalImageUrls).some((url) => /^https?:\/\//i.test(url.trim()));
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
    (row.productSubcategory !== "uncategorized" ? 2 : 0) +
    Math.min(3, parseStringArray(row.styleTags).length) +
    dimensionCount(row);

  // Legacy designDirections metadata is deliberately absent from matching,
  // ranking, and the generation-facing candidate shape.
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

  const candidateRows = selectCatalogCandidateRows(
    matched,
    limit,
    Boolean(options.includeMissingReferenceMetadata),
  );
  return Promise.all(
    candidateRows.map(async (r) => {
      // Sign product photos (primary + extra angles) so the model can see the
      // real pieces. A failed signature just drops that photo from reference.
      const keys: Array<{ key: string; primary: boolean }> = [];
      if (r.imageStorageKey) keys.push({ key: r.imageStorageKey, primary: true });
      try {
        const extras = JSON.parse(r.extraImageKeys || "[]");
        if (Array.isArray(extras)) {
          keys.push(...extras.filter((k): k is string => typeof k === "string").map((key) => ({ key, primary: false })));
        }
      } catch {
        // ignore malformed extras
      }
      const imageUrls = (
        await Promise.all(
          keys.map(async ({ key, primary }, sourceOrder) => {
            try {
              return {
                url: await objectStorageService.getSignedDownloadUrl(key, 3600),
                sourceHint: key,
                primary,
                sourceOrder,
              };
            } catch {
              return null;
            }
          }),
        )
      ).filter((candidate): candidate is CatalogImageCandidate => candidate !== null);
      if (imageUrls.length === 0 && r.externalImageUrl) {
        imageUrls.push({
          url: r.externalImageUrl,
          sourceHint: r.externalImageUrl,
          primary: true,
          sourceOrder: 0,
        });
      }
      try {
        const externalExtras = JSON.parse(r.externalImageUrls || "[]");
        if (Array.isArray(externalExtras)) {
          imageUrls.push(
            ...externalExtras.filter(
              (url): url is string => typeof url === "string" && /^https?:\/\//i.test(url),
            ).map((url, index) => ({
              url,
              sourceHint: url,
              primary: false,
              sourceOrder: imageUrls.length + index,
            })),
          );
        }
      } catch {
        // ignore malformed external image metadata
      }
      const uniqueImages = [...new Map(imageUrls.map((candidate) => [candidate.url, candidate])).values()];
      const primaryReferenceImage = choosePrimaryReferenceImage(uniqueImages, r);
      return {
        id: r.id,
        name: r.name,
        shopUrl: r.shopUrl,
        category: r.category,
         productSubcategory: r.productSubcategory,
         styleTags: parseStringArray(r.styleTags),
         referenceImagePreference: r.referenceImagePreference as CatalogPromptItem["referenceImagePreference"],
        widthIn: r.widthIn,
        depthIn: r.depthIn,
        heightIn: r.heightIn,
        measurementSource: r.measurementSource,
        dimensionsVerifiedAt: r.dimensionsVerifiedAt?.toISOString() ?? null,
        dimensionsNote: r.dimensionsNote,
        notes: r.notes,
        styles: parseStringArray(r.styles),
        visualAttributes: parseProductVisualAttributes(r.visualAttributes),
        imageUrls: uniqueImages.map((candidate) => candidate.url),
        primaryReferenceImage,
        ...(options.includeMissingReferenceMetadata
          ? { referenceMetadataAvailable: hasCurrentImageMetadata(r) }
          : {}),
      };
    }),
  );
}
