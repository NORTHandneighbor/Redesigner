import sharp from "sharp";
import { parseCatalogImageStrings } from "./catalogImageMetadata.js";
import type { CatalogPromptItem } from "./interiorRestyle.js";
import {
  choosePrimaryReferenceImage,
  type CatalogImageCandidate,
} from "./catalogMatch.js";
import { fetchPublicCatalogImage } from "./catalogPublicImageFetch.js";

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
    sources.push({ identity: row.imageStorageKey.trim(), storageKey: row.imageStorageKey.trim(), primary: true, sourceOrder: 0 });
  }
  for (const [index, key] of parseCatalogImageStrings(row.extraImageKeys).entries()) {
    sources.push({ identity: key, storageKey: key, primary: false, sourceOrder: index + 1 });
  }
  if (row.externalImageUrl?.trim()) {
    sources.push({
      identity: row.externalImageUrl.trim(),
      url: row.externalImageUrl.trim(),
      primary: sources.length === 0,
      sourceOrder: sources.length,
    });
  }
  for (const [index, url] of parseCatalogImageStrings(row.externalImageUrls).entries()) {
    sources.push({ identity: url, url, primary: sources.length === 0, sourceOrder: sources.length + index });
  }
  const seen = new Set<string>();
  return sources.filter(source => {
    if (seen.has(source.identity)) return false;
    seen.add(source.identity);
    return true;
  });
}

export type ReferenceFailure = "storage_missing" | "signing_failed" | "invalid_url" |
  "http_error" | "download_failed" | "empty_image" | "image_too_large" |
  "decode_failed" | "timeout";

export const FAILURE_LABELS: Record<ReferenceFailure, string> = {
  storage_missing: "Storage object not found",
  signing_failed: "Storage lookup or signing failed",
  invalid_url: "Invalid reference URL",
  http_error: "Image download returned an HTTP error",
  download_failed: "Image download failed",
  empty_image: "Image download returned no bytes",
  image_too_large: "Image exceeded the byte limit",
  decode_failed: "Image pixel decoding failed",
  timeout: "Image download timed out",
};

export function defaultCatalogReferenceVerificationDependencies(): CatalogReferenceVerificationDependencies {
  return {
    signStorageKey: (key) => storedObjectStorage.sign(key),
    fetchImage: (url, signal) => fetchPublicCatalogImage(url, signal),
    decodeImage: async (bytes) => {
      const options = {
        failOn: "error" as const,
        limitInputPixels: 20_000_000,
        sequentialRead: true,
      };
      const metadata = await sharp(bytes, options).metadata();
      if (!metadata.format || !["jpeg", "png", "webp"].includes(metadata.format)) {
        throw new Error("Catalog reference must be a JPEG, PNG, or WebP image.");
      }
      const decoded = await sharp(bytes, options).raw().toBuffer({ resolveWithObject: true });
      if (decoded.data.byteLength === 0 || !decoded.info.width || !decoded.info.height) {
        throw new Error("Catalog image pixel decode returned no image data.");
      }
      return { width: metadata.width, height: metadata.height, format: metadata.format };
    },
  };
}

export async function verifyCatalogReferenceUrl(
  url: string,
  dependencies: CatalogReferenceVerificationDependencies,
): Promise<{ ok: true; url: string; bytes: Buffer } | { ok: false; failure: ReferenceFailure }> {
  const controller = new AbortController();
  try {
    const timeout = setTimeout(() => controller.abort(), dependencies.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const response = await dependencies.fetchImage(url, controller.signal);
      if (!response.ok || response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        return { ok: false, failure: "http_error" };
      }
      const contentLength = Number(response.headers.get("content-length"));
      const maxBytes = dependencies.maxBytes ?? DEFAULT_MAX_IMAGE_BYTES;
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        await response.body?.cancel().catch(() => {});
        return { ok: false, failure: "image_too_large" };
      }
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
            return { ok: false, failure: "image_too_large" };
          }
          chunks.push(chunk);
        }
        bytes = Buffer.concat(chunks, totalBytes);
      } else if (response.arrayBuffer) {
        bytes = Buffer.from(await response.arrayBuffer());
      } else {
        return { ok: false, failure: "empty_image" };
      }
      if (bytes.byteLength === 0) return { ok: false, failure: "empty_image" };
      if (bytes.byteLength > maxBytes) return { ok: false, failure: "image_too_large" };
      try {
        const decoded = await dependencies.decodeImage(bytes);
        if (!decoded.width || !decoded.height || !decoded.format) {
          return { ok: false, failure: "decode_failed" };
        }
        return { ok: true, url, bytes };
      } catch {
        return { ok: false, failure: "decode_failed" };
      }
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return { ok: false, failure: controller.signal.aborted ? "timeout" : "download_failed" };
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
    const failures = new Map<ReferenceFailure, number>();
    const recordFailure = (failure: ReferenceFailure) =>
      failures.set(failure, (failures.get(failure) ?? 0) + 1);
    for (const source of sources) {
      let url: string;
      try {
        if (source.storageKey) {
          url = await dependencies.signStorageKey(source.storageKey);
        } else if (source.url && /^https?:\/\//i.test(source.url)) {
          url = source.url;
        } else {
          recordFailure("invalid_url");
          continue;
        }
      } catch (error) {
        recordFailure(error instanceof Error && error.name === "ObjectNotFoundError"
          ? "storage_missing" : "signing_failed");
        continue;
      }
      const proof = await verifyCatalogReferenceUrl(url, dependencies);
      if (!proof.ok) {
        recordFailure(proof.failure);
        continue;
      }
      verified.push({
        url: proof.url,
        sourceHint: source.identity,
        primary: source.primary,
        sourceOrder: source.sourceOrder,
      });
    }
    const uniqueVerified = [...new Map(verified.map((entry) => [entry.url, entry])).values()];
    if (uniqueVerified.length === 0) {
      const details = [...failures].map(([failure, count]) => `${FAILURE_LABELS[failure]} (${count})`).join("; ");
      warn(`No current catalog image reference returned valid, decodable image bytes. ${details}.`);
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