import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import {
  defaultCatalogReferenceVerificationDependencies,
  hydrateAndVerifyCatalogReferences,
  verifyCatalogReferenceUrl,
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

describe("rejected reference response cleanup", () => {
  it.each([
    { status: 404, contentLength: "4", failure: "http_error" },
    { status: 200, contentLength: "999999999", failure: "image_too_large" },
  ])("cancels rejected bodies for $failure", async ({ status, contentLength, failure }) => {
    const cancel = vi.fn(async () => {});
    const body = new ReadableStream<Uint8Array>({ cancel });
    const deps = dependencies(async () => ({
      ok: status === 200, status, headers: { get: () => contentLength }, body,
    }));
    expect(await verifyCatalogReferenceUrl("https://mock.example/image.png", deps))
      .toEqual({ ok: false, failure });
    expect(cancel).toHaveBeenCalledOnce();
  });
});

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
  it("distinguishes missing stored objects from decoding errors without fetching or replacing products", async () => {
    const deps = dependencies(async () => imageResponse({}));
    deps.signStorageKey = vi.fn(async () => {
      throw Object.assign(new Error("missing"), { name: "ObjectNotFoundError" });
    });
    const result = await hydrateAndVerifyCatalogReferences(
      [candidate], [{ ...currentRow, extraImageKeys: '["/objects/catalog/extra"]' }], deps,
    );
    expect(result.candidates).toEqual([]);
    expect(result.warnings[0]).toMatchObject({
      productId: candidate.id,
      reason: "No current catalog image reference returned valid, decodable image bytes. Storage object not found (2).",
    });
    expect(deps.fetchImage).not.toHaveBeenCalled();
    expect(deps.decodeImage).not.toHaveBeenCalled();
  });

  it("resolves only a verified extra reference of the same current product when its primary is missing", async () => {
    const deps = dependencies(async () => imageResponse({}));
    deps.signStorageKey = vi.fn(async key => {
      if (key === currentRow.imageStorageKey) {
        throw Object.assign(new Error("missing"), { name: "ObjectNotFoundError" });
      }
      return "https://signed.example/exact-product-extra";
    });
    const result = await hydrateAndVerifyCatalogReferences(
      [candidate],
      [{ ...currentRow, extraImageKeys: '[" /objects/catalog/extra ", "/objects/catalog/extra"]' }],
      deps,
    );
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      id: candidate.id, name: candidate.name,
      imageUrls: ["https://signed.example/exact-product-extra"],
    });
    expect(deps.signStorageKey).toHaveBeenCalledTimes(2);
    expect(deps.signStorageKey).toHaveBeenLastCalledWith("/objects/catalog/extra");
    expect(result.warnings).toEqual([]);
  });

  it("normalizes and deduplicates identical storage references without losing primary provenance", async () => {
    const deps = dependencies(async () => imageResponse({}));
    const result = await hydrateAndVerifyCatalogReferences([candidate], [{
      ...currentRow, imageStorageKey: ` ${currentRow.imageStorageKey} `,
      extraImageKeys: JSON.stringify([currentRow.imageStorageKey]),
    }], deps);
    expect(deps.signStorageKey).toHaveBeenCalledOnce();
    expect(deps.signStorageKey).toHaveBeenCalledWith(currentRow.imageStorageKey);
    expect(result.candidates[0]?.imageUrls).toEqual(["https://signed.example/objects/catalog/current-chair?fresh=1"]);
    expect(result.candidates[0]?.primaryReferenceImage?.url).toBe("https://signed.example/objects/catalog/current-chair?fresh=1");
  });

  it("distinguishes HTTP, empty-byte, and signing failures without leaking signed URLs", async () => {
    const http = await hydrateAndVerifyCatalogReferences([candidate], [currentRow],
      dependencies(async () => imageResponse({ status: 403 })));
    expect(http.warnings[0]?.reason).toContain("HTTP error (1)");
    const empty = await hydrateAndVerifyCatalogReferences([candidate], [currentRow],
      dependencies(async () => imageResponse({ bytes: [] })));
    expect(empty.warnings[0]?.reason).toContain("no bytes (1)");
    const deps = dependencies(async () => imageResponse({}));
    deps.signStorageKey = vi.fn(async () => { throw new Error("private signed URL must not leak"); });
    const signing = await hydrateAndVerifyCatalogReferences([candidate], [currentRow], deps);
    expect(signing.warnings[0]?.reason).toContain("Storage lookup or signing failed (1)");
    expect(JSON.stringify(signing.warnings)).not.toContain("private signed URL");
  });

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
      reason: "No current catalog image reference returned valid, decodable image bytes. Image pixel decoding failed (1).",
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