import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import {
  defaultCatalogReferenceVerificationDependencies,
  hydrateAndVerifyCatalogReferences,
  type CatalogReferenceVerificationDependencies,
} from "./catalogReferenceVerification.js";

function imageResponse(options: {
  status?: number;
  bytes?: number[];
  contentLength?: string | null;
}) {
  const bytes = Uint8Array.from(options.bytes ?? [1, 2, 3, 4]);
  return {
    ok: (options.status ?? 200) === 200,
    status: options.status ?? 200,
    headers: { get: () => options.contentLength ?? String(bytes.byteLength) },
    arrayBuffer: async () => bytes.buffer,
  };
}

const candidate = {
  id: "catalog-1",
  name: "Exact Oak Lounge Chair",
  category: "chair",
  imageUrls: ["https://expired.example/old-chair.jpg"],
  primaryReferenceImage: {
    url: "https://expired.example/old-chair.jpg",
    score: 100,
    reasons: ["stale"],
  },
};

const currentRow = {
  id: "catalog-1",
  name: "Exact Oak Lounge Chair",
  category: "chair",
  imageStorageKey: "/objects/catalog/current-chair",
  extraImageKeys: "[]",
  externalImageUrl: null,
  externalImageUrls: "[]",
  referenceImagePreference: "auto",
};

function dependencies(
  fetchImage: CatalogReferenceVerificationDependencies["fetchImage"],
  decodeImage: CatalogReferenceVerificationDependencies["decodeImage"] = async () =>
    ({ width: 1200, height: 900, format: "jpeg" }),
): CatalogReferenceVerificationDependencies {
  return {
    signStorageKey: vi.fn(async (key) => `https://signed.example/${key.slice(1)}?fresh=1`),
    fetchImage: vi.fn(fetchImage),
    decodeImage: vi.fn(decodeImage),
  };
}

describe("catalog reference byte verification", () => {
  it("requires Sharp to decode bounded PNG pixels, not only accept image metadata", async () => {
    const validPng = await sharp({
      create: {
        width: 128,
        height: 128,
        channels: 3,
        background: { r: 128, g: 64, b: 24 },
      },
    }).png().toBuffer();
    const decodeImage = defaultCatalogReferenceVerificationDependencies().decodeImage;
    expect(await decodeImage(validPng)).toMatchObject({
      width: 128,
      height: 128,
      format: "png",
    });

    const truncatedPng = validPng.subarray(0, 80);
    await expect(sharp(truncatedPng).metadata()).resolves.toMatchObject({
      width: 128,
      height: 128,
      format: "png",
    });
    await expect(decodeImage(truncatedPng)).rejects.toThrow();
  });

  it("refreshes references from the exact current catalog row and verifies image bytes", async () => {
    const deps = dependencies(async (url) => {
      expect(url).toContain("catalog/current-chair");
      return imageResponse({});
    });
    const result = await hydrateAndVerifyCatalogReferences(
      [candidate], [currentRow], deps,
    );
    expect(result.warnings).toEqual([]);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      id: currentRow.id,
      name: currentRow.name,
      imageUrls: ["https://signed.example/objects/catalog/current-chair?fresh=1"],
      primaryReferenceImage: {
        url: "https://signed.example/objects/catalog/current-chair?fresh=1",
      },
    });
    expect(deps.decodeImage).toHaveBeenCalledOnce();
    expect(deps.fetchImage).toHaveBeenCalledOnce();
  });

  it("omits missing, expired, empty, corrupt, and oversized image references with visible warnings", async () => {
    const expiredRow = {
      ...currentRow,
      imageStorageKey: null,
      externalImageUrl: "https://catalog.example/expired.jpg",
      extraImageKeys: "[]",
    };
    const expired = await hydrateAndVerifyCatalogReferences(
      [candidate], [expiredRow],
      dependencies(async () => imageResponse({ status: 410 })),
    );
    expect(expired.candidates).toEqual([]);
    expect(expired.warnings).toMatchObject([{
      productId: currentRow.id,
      productName: currentRow.name,
      stage: "planning",
    }]);

    const empty = await hydrateAndVerifyCatalogReferences(
      [candidate], [currentRow],
      dependencies(async () => imageResponse({ bytes: [] })),
    );
    expect(empty.candidates).toEqual([]);
    expect(empty.warnings[0]?.reason).toContain("valid, decodable image bytes");

    const corrupt = await hydrateAndVerifyCatalogReferences(
      [candidate], [currentRow],
      dependencies(async () => imageResponse({}), async () => {
        throw new Error("decode failure");
      }),
    );
    expect(corrupt.candidates).toEqual([]);
    expect(corrupt.warnings).toMatchObject([{
      productId: currentRow.id,
      productName: currentRow.name,
      reason: "No current catalog image reference returned valid, decodable image bytes.",
      stage: "planning",
    }]);

    const oversized = await hydrateAndVerifyCatalogReferences(
      [candidate], [currentRow],
      dependencies(async () => imageResponse({ contentLength: String(100_000_000) })),
    );
    expect(oversized.candidates).toEqual([]);
    expect(oversized.warnings).toHaveLength(1);
  });

  it("does not trust stale metadata, signed URLs, changed identities, or absent references", async () => {
    const fetchImage = vi.fn(async () => imageResponse({}));
    const deps = dependencies(fetchImage);
    const result = await hydrateAndVerifyCatalogReferences(
      [candidate, { ...candidate, id: "changed-name", name: "Old Catalog Name" }],
      [{ ...currentRow, imageStorageKey: null, externalImageUrl: null }],
      deps,
    );
    expect(result.candidates).toEqual([]);
    expect(result.warnings).toHaveLength(2);
    expect(fetchImage).not.toHaveBeenCalled();
    expect(result.warnings[0]?.productId).toBe(currentRow.id);
    expect(result.warnings[1]?.productId).toBe("changed-name");
  });

  it("warns explicitly and performs no fetch when the current row has no image metadata", async () => {
    const fetchImage = vi.fn(async () => imageResponse({}));
    const result = await hydrateAndVerifyCatalogReferences(
      [candidate],
      [{
        ...currentRow,
        imageStorageKey: null,
        extraImageKeys: "[]",
        externalImageUrl: null,
        externalImageUrls: "[]",
      }],
      dependencies(fetchImage),
    );
    expect(result.candidates).toEqual([]);
    expect(result.warnings).toMatchObject([{
      productId: candidate.id,
      productName: candidate.name,
      reason: "The current catalog product has no image-reference metadata.",
      stage: "planning",
    }]);
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("keeps exclusions empty and succeeds safely when no candidates exist", async () => {
    const fetchImage = vi.fn(async () => imageResponse({}));
    const result = await hydrateAndVerifyCatalogReferences(
      [], [], dependencies(fetchImage),
    );
    expect(result).toEqual({ candidates: [], warnings: [] });
    expect(fetchImage).not.toHaveBeenCalled();
  });
});