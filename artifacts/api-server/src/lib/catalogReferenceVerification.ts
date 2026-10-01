import sharp from "sharp";
import type { CatalogPromptItem } from "./interiorRestyle.js";
import {
  choosePrimaryReferenceImage,
  type CatalogImageCandidate,
} from "./catalogMatch.js";

export interface CatalogReferenceIdentity {
  id: string;
  name: string;
  category: string;
  imageStorageKey?: string | null;
  extraImageKeys?: string | null;
  externalImageUrl?: string | null;
  externalImageUrls?: string | null;
  referenceImagePreference?: string | null;
}

export interface CatalogReferenceWarning {
  productId: string;
  productName: string;
  reason: string;
  stage: "planning" | "rendering";
}

export interface CatalogReferenceVerificationDependencies {
  signStorageKey(key: string): Promise<string>;
  fetchImage(url: string, signal: AbortSignal): Promise<{
    ok: boolean;
    status: number;
    headers: { get(name: string): string | null };
    arrayBuffer?(): Promise<ArrayBuffer>;
    body?: ReadableStream<Uint8Array> | null;
  }>;
  decodeImage(bytes: Buffer): Promise<{ width?: number; height?: number; format?: string }>;
  timeoutMs?: number;
  maxBytes?: number;
}

const DEFAULT_MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 8_000;

const storedObjectStorage = new (class {
  async sign(key: string): Promise<string> {
    const { ObjectStorageService } = await import("./objectStorage.js");
    return new ObjectStorageService().getSignedDownloadUrl(key, 3600);
  }
})();

function parseStrings(raw: string | null | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function catalogImageSources(row: CatalogReferenceIdentity): Array<{
  identity: string;
  primary: boolean;
  sourceOrder: number;
  url?: string;
  storageKey?: string;
}> {
  const sources: Array<{
    identity: string;
    primary: boolean;
    sourceOrder: number;
    url?: string;
    storageKey?: string;
  }> = [];
  if (row.imageStorageKey?.trim()) {
    sources.push({ identity: row.imageStorageKey, storageKey: row.imageStorageKey, primary: true, sourceOrder: 0 });
  }
  for (const [index, key] of parseStrings(row.extraImageKeys).entries()) {
    sources.push({ identity: key, storageKey: key, primary: false, sourceOrder: index + 1 });
  }
  if (row.externalImageUrl?.trim()) {
    sources.push({
      identity: row.externalImageUrl,
      url: row.externalImageUrl,
      primary: sources.length === 0,
      sourceOrder: sources.length,
    });
  }
  for (const [index, url] of parseStrings(row.externalImageUrls).entries()) {
    sources.push({ identity: url, url, primary: sources.length === 0, sourceOrder: sources.length + index });
  }
  return sources;
}

export function defaultCatalogReferenceVerificationDependencies(): CatalogReferenceVerificationDependencies {
  return {
    signStorageKey: (key) => storedObjectStorage.sign(key),
    fetchImage: (url, signal) => fetch(url, { signal }),
    decodeImage: async (bytes) => {
      const options = {
        failOn: "error" as const,
        limitInputPixels: 20_000_000,
        sequentialRead: true,
      };
      const metadata = await sharp(bytes, options).metadata();
      const decoded = await sharp(bytes, options).raw().toBuffer({ resolveWithObject: true });
      if (decoded.data.byteLength === 0 || !decoded.info.width || !decoded.info.height) {
        throw new Error("Catalog image pixel decode returned no image data.");
      }
      return { width: metadata.width, height: metadata.height, format: metadata.format };
    },
  };
}

async function verifiedUrl(
  url: string,
  dependencies: CatalogReferenceVerificationDependencies,
): Promise<{ url: string; sourceHint: string } | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), dependencies.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const response = await dependencies.fetchImage(url, controller.signal);
      if (!response.ok || response.status !== 200) return null;
      const contentLength = Number(response.headers.get("content-length"));
      const maxBytes = dependencies.maxBytes ?? DEFAULT_MAX_IMAGE_BYTES;
      if (Number.isFinite(contentLength) && contentLength > maxBytes) return null;
      let bytes: Buffer;
      if (response.body) {
        const reader = response.body.getReader();
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = Buffer.from(value);
          totalBytes += chunk.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel();
            return null;
          }
          chunks.push(chunk);
        }
        bytes = Buffer.concat(chunks, totalBytes);
      } else if (response.arrayBuffer) {
        bytes = Buffer.from(await response.arrayBuffer());
      } else {
        return null;
      }
      if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) return null;
      const decoded = await dependencies.decodeImage(bytes);
      if (!decoded.width || !decoded.height || !decoded.format) return null;
      return { url, sourceHint: url };
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return null;
  }
}

/**
 * Rebuild candidate reference metadata from the current catalog row, then prove
 * each selected URL returns bounded, decodable image bytes. Prior signed URLs
 * and image metadata are never accepted as evidence.
 */
export async function hydrateAndVerifyCatalogReferences(
  candidates: CatalogPromptItem[],
  currentRows: CatalogReferenceIdentity[],
  dependencies: CatalogReferenceVerificationDependencies = defaultCatalogReferenceVerificationDependencies(),
  stage: CatalogReferenceWarning["stage"] = "planning",
): Promise<{ candidates: CatalogPromptItem[]; warnings: CatalogReferenceWarning[] }> {
  const rowsById = new Map(currentRows.map((row) => [row.id, row]));
  const verifiedCandidates: CatalogPromptItem[] = [];
  const warnings: CatalogReferenceWarning[] = [];

  for (const candidate of candidates) {
    const productId = candidate.id;
    const row = productId ? rowsById.get(productId) : undefined;
    const warn = (reason: string) => {
      warnings.push({
        productId: productId ?? "unknown",
        productName: candidate.name,
        reason,
        stage,
      });
    };
    if (!productId || !row || row.name !== candidate.name) {
      warn("The current catalog identity is missing or no longer matches this candidate.");
      continue;
    }

    const sources = catalogImageSources(row);
    if (sources.length === 0) {
      warn("The current catalog product has no image-reference metadata.");
      continue;
    }
    const verified: CatalogImageCandidate[] = [];
    for (const source of sources) {
      let url: string;
      try {
        if (source.storageKey) {
          url = await dependencies.signStorageKey(source.storageKey);
        } else if (source.url && /^https?:\/\//i.test(source.url)) {
          url = source.url;
        } else {
          continue;
        }
      } catch {
        continue;
      }
      const proof = await verifiedUrl(url, dependencies);
      if (!proof) continue;
      verified.push({
        url: proof.url,
        sourceHint: source.identity,
        primary: source.primary,
        sourceOrder: source.sourceOrder,
      });
    }
    const uniqueVerified = [...new Map(verified.map((entry) => [entry.url, entry])).values()];
    if (uniqueVerified.length === 0) {
      warn("No current catalog image reference returned valid, decodable image bytes.");
      continue;
    }
    const primaryReferenceImage = choosePrimaryReferenceImage(uniqueVerified, {
      category: row.category,
      name: row.name,
      referenceImagePreference: row.referenceImagePreference,
    });
    if (!primaryReferenceImage) {
      warn("No verified catalog image could be selected as the product reference.");
      continue;
    }
    verifiedCandidates.push({
      ...candidate,
      category: row.category,
      imageUrls: uniqueVerified.map((entry) => entry.url),
      primaryReferenceImage,
    });
  }

  return { candidates: verifiedCandidates, warnings };
}