import { createHash } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
  preflightCatalogStorage,
  preflightStorageReference,
} from "./catalogReferencePreflight.js";
import {
  defaultCatalogReferenceVerificationDependencies,
  type CatalogReferenceIdentity,
  type CatalogReferenceVerificationDependencies,
} from "./catalogReferenceVerification.js";

const primaryKey = "/objects/catalog/chair/primary";
const extraKey = "/objects/catalog/chair/extra";
const signedUrl = (key: string) => `https://storage.test/${encodeURIComponent(key)}?token=private`;

function objectNotFound() {
  return Object.assign(new Error("missing"), { name: "ObjectNotFoundError" });
}

function imageResponse(bytes: Buffer, status = 200) {
  const copy = Buffer.from(bytes);
  return {
    ok: status === 200,
    status,
    headers: { get: (name: string) => name.toLowerCase() === "content-length" ? String(copy.length) : null },
    arrayBuffer: async () => copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength),
  };
}

function createStorage(initial: Record<string, Buffer> = {}) {
  const objects = new Map(Object.entries(initial).map(([key, bytes]) => [key, Buffer.from(bytes)]));
  const signStorageKey = vi.fn(async (key: string) => {
    if (!objects.has(key)) throw objectNotFound();
    return signedUrl(key);
  });
  const fetchImage = vi.fn(async (url: string) => {
    const key = [...objects.keys()].find(candidate => signedUrl(candidate) === url);
    if (!key) return imageResponse(Buffer.alloc(0), 404);
    return imageResponse(objects.get(key)!);
  });
  const dependencies: CatalogReferenceVerificationDependencies = {
    signStorageKey,
    fetchImage,
    decodeImage: defaultCatalogReferenceVerificationDependencies().decodeImage,
  };
  return { objects, dependencies, signStorageKey, fetchImage };
}

async function genuinePng() {
  return sharp({
    create: {
      width: 36,
      height: 28,
      channels: 3,
      background: { r: 69, g: 111, b: 147 },
    },
  }).png().toBuffer();
}

const rows: CatalogReferenceIdentity[] = [
  {
    id: "chair-a",
    name: "Chair A",
    category: "chair",
    imageStorageKey: primaryKey,
    extraImageKeys: JSON.stringify([extraKey, primaryKey, ` ${extraKey} `]),
  },
  {
    id: "chair-b",
    name: "Chair B",
    category: "chair",
    imageStorageKey: extraKey,
    extraImageKeys: JSON.stringify([primaryKey]),
  },
];

describe("catalog storage reference preflight", () => {
  it("deduplicates primary and extra object checks while preserving each row's reference role", async () => {
    const bytes = await genuinePng();
    const storage = createStorage({ [primaryKey]: bytes, [extraKey]: bytes });

    const report = await preflightCatalogStorage(rows, storage.dependencies);

    expect(storage.signStorageKey).toHaveBeenCalledTimes(2);
    expect(storage.signStorageKey).toHaveBeenCalledWith(primaryKey);
    expect(storage.signStorageKey).toHaveBeenCalledWith(extraKey);
    expect(storage.fetchImage).toHaveBeenCalledTimes(2);
    expect(report).toMatchObject({
      uniqueObjects: 2,
      availableObjects: 2,
      missingObjects: 0,
      products: [
        {
          productId: "chair-a",
          availableStoredReferences: 2,
          references: [
            { kind: "primary", storageKey: primaryKey, available: true },
            { kind: "extra", storageKey: extraKey, available: true },
          ],
        },
        {
          productId: "chair-b",
          availableStoredReferences: 2,
          references: [
            { kind: "primary", storageKey: extraKey, available: true },
            { kind: "extra", storageKey: primaryKey, available: true },
          ],
        },
      ],
    });
    for (const reference of report.products.flatMap(product => product.references)) {
      expect(reference.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    }
  });

  it("returns only safe proof fields, never signed URLs or signing credentials", async () => {
    const bytes = await genuinePng();
    const storage = createStorage({ [primaryKey]: bytes });

    const report = await preflightCatalogStorage([rows[0]!], storage.dependencies);
    const serialized = JSON.stringify(report);

    expect(serialized).not.toContain("https://");
    expect(serialized).not.toContain("token=private");
    expect(serialized).not.toContain("url");
    expect(report.products[0]?.references[0]).toMatchObject({
      storageKey: primaryKey,
      kind: "primary",
      available: true,
    });
  });

  it("reports missing, signing, HTTP, and pixel-decode failures without exposing signed URLs", async () => {
    const bytes = await genuinePng();
    const storage = createStorage();
    const missing = await preflightStorageReference("/objects/missing", storage.dependencies);
    expect(missing).toEqual({
      storageKey: "/objects/missing",
      available: false,
      failure: "storage_missing",
    });

    storage.dependencies.signStorageKey = vi.fn(async () => {
      throw new Error("private-token-signing-failure");
    });
    const signing = await preflightStorageReference(primaryKey, storage.dependencies);
    expect(signing).toMatchObject({ available: false, failure: "signing_failed" });

    const httpStorage = createStorage({ [primaryKey]: bytes });
    httpStorage.dependencies.fetchImage = vi.fn(async () => imageResponse(bytes, 503));
    const http = await preflightStorageReference(primaryKey, httpStorage.dependencies);
    expect(http).toMatchObject({ available: false, failure: "http_error" });

    const corrupt = Buffer.from("genuine but corrupt image bytes");
    const corruptStorage = createStorage({ [primaryKey]: corrupt });
    const decode = await preflightStorageReference(primaryKey, corruptStorage.dependencies);
    expect(decode).toMatchObject({ available: false, failure: "decode_failed" });

    expect(JSON.stringify([missing, signing, http, decode])).not.toContain("https://");
    expect(JSON.stringify([missing, signing, http, decode])).not.toContain("private-token");
  });
});