import { beforeAll, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import {
  recoverCatalogOriginals,
  type CatalogOriginalRecoveryDependencies,
  type OriginalPhotoSource,
} from "./catalogOriginalRecovery.js";

const product = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "Exact catalog product",
  imageStorageKey: "/objects/uploads/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  extraImageKeys: "[]",
};
let png: Buffer;
beforeAll(async () => {
  png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#123456" } }).png().toBuffer();
});
function source(bytes = () => png): OriginalPhotoSource {
  return {
    productId: product.id, originalKey: product.imageStorageKey,
    provenance: "recorded-storage-version", label: "recorded original storage generation",
    read: vi.fn(async () => bytes()),
  };
}
function dependencies(live: Buffer | null = null): CatalogOriginalRecoveryDependencies {
  let stored = live;
  return {
    readLive: vi.fn(async () => stored),
    findOriginalSources: vi.fn(async () => [source()]),
    writeMissing: vi.fn(async (_reference, bytes) => { stored = bytes; }),
    isStillLinked: vi.fn(async () => true),
  };
}
describe("exact original catalog-photo recovery", () => {
  it("fully decodes an available original without rewriting or looking for replacements", async () => {
    const d = dependencies(png);
    const [result] = await recoverCatalogOriginals([product], d, { apply: true });
    expect(result).toMatchObject({
      status: "available", source: "recorded-live-key", proof: { width: 40, height: 30, format: "png" },
    });
    expect(result!.proof!.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(d.writeMissing).not.toHaveBeenCalled();
    expect(d.findOriginalSources).not.toHaveBeenCalled();
  });
  it("preflights a readable original backup without changing storage by default", async () => {
    const d = dependencies();
    expect((await recoverCatalogOriginals([product], d))[0]?.status).toBe("recoverable");
    expect(d.writeMissing).not.toHaveBeenCalled();
  });
  it("restores only the exact original key, checks the link, and verifies bytes after readback", async () => {
    const d = dependencies();
    const [result] = await recoverCatalogOriginals([product], d, { apply: true });
    expect(result?.status).toBe("restored");
    expect(d.writeMissing).toHaveBeenCalledWith(
      expect.objectContaining({ productId: product.id, role: "primary", storageKey: product.imageStorageKey }),
      png, "image/png",
    );
    expect(d.readLive).toHaveBeenCalledTimes(3);
    expect(d.isStillLinked).toHaveBeenCalledTimes(2);
  });
  it("reports primary and extra originals independently, retaining their product/angle identities", async () => {
    const d = dependencies(png);
    d.readLive = vi.fn(async key => key === product.imageStorageKey ? png : null);
    d.findOriginalSources = vi.fn(async () => []);
    const results = await recoverCatalogOriginals([{
      ...product, extraImageKeys: '["/objects/uploads/missing-extra"]',
    }], d);
    expect(results.map(r => [r.role, r.index, r.status])).toEqual([
      ["primary", 0, "available"], ["extra", 1, "needs_upload"],
    ]);
    expect(d.writeMissing).not.toHaveBeenCalled();
  });
  it("requests originals when no backups exist rather than inventing images or substituting products", async () => {
    const d = dependencies();
    d.findOriginalSources = vi.fn(async () => []);
    expect((await recoverCatalogOriginals([product], d, { apply: true }))[0]?.status).toBe("needs_upload");
    expect(d.writeMissing).not.toHaveBeenCalled();
  });
  it("rejects wrong-product, wrong-key, and unrecorded provenance sources", async () => {
    const d = dependencies();
    d.findOriginalSources = vi.fn(async () => [
      { ...source(), productId: "other-product" },
      { ...source(), originalKey: "/objects/uploads/other-photo" },
      { ...source(), provenance: "scraped-replacement" as OriginalPhotoSource["provenance"] },
    ]);
    expect((await recoverCatalogOriginals([product], d, { apply: true }))[0]?.status).toBe("needs_upload");
    expect(d.writeMissing).not.toHaveBeenCalled();
  });
  it("does not pick among different backup photos for the same identity", async () => {
    const jpeg = await sharp(png).jpeg().toBuffer();
    const d = dependencies();
    d.findOriginalSources = vi.fn(async () => [source(), source(() => jpeg)]);
    const [result] = await recoverCatalogOriginals([product], d, { apply: true });
    expect(result).toMatchObject({ status: "needs_upload", reason: expect.stringContaining("ambiguous") });
    expect(d.writeMissing).not.toHaveBeenCalled();
  });
  it("rejects unreadable backups and leaves an unreadable live file untouched", async () => {
    const d = dependencies();
    d.findOriginalSources = vi.fn(async () => [source(() => Buffer.from("not pixels"))]);
    expect((await recoverCatalogOriginals([product], d, { apply: true }))[0]?.status).toBe("needs_upload");
    const existing = dependencies(Buffer.from("corrupt existing image"));
    expect((await recoverCatalogOriginals([product], existing, { apply: true }))[0]?.status).toBe("needs_upload");
    expect(existing.findOriginalSources).not.toHaveBeenCalled();
    expect(existing.writeMissing).not.toHaveBeenCalled();
  });
  it("does not mistake denied storage access for a missing original", async () => {
    const d = dependencies();
    d.readLive = vi.fn(async () => { throw new Error("403"); });
    expect((await recoverCatalogOriginals([product], d, { apply: true }))[0]?.status).toBe("unverified");
    expect(d.findOriginalSources).not.toHaveBeenCalled();
    expect(d.writeMissing).not.toHaveBeenCalled();
  });
  it("does not restore when the catalog identity changed during the operation", async () => {
    const d = dependencies();
    d.isStillLinked = vi.fn(async () => false);
    expect((await recoverCatalogOriginals([product], d, { apply: true }))[0]?.status).toBe("unverified");
    expect(d.writeMissing).not.toHaveBeenCalled();
  });
  it("retains a concurrently restored readable original instead of overwriting it", async () => {
    const d = dependencies();
    d.readLive = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(png);
    expect((await recoverCatalogOriginals([product], d, { apply: true }))[0]?.status).toBe("available");
    expect(d.writeMissing).not.toHaveBeenCalled();
  });
  it("does not claim recovery after a failed write or mismatched readback", async () => {
    const d = dependencies();
    d.writeMissing = vi.fn(async () => { throw new Error("precondition conflict"); });
    expect((await recoverCatalogOriginals([product], d, { apply: true }))[0]?.status).toBe("unverified");
    const different = await sharp(png).jpeg().toBuffer();
    const altered = dependencies();
    altered.readLive = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(different);
    expect((await recoverCatalogOriginals([product], altered, { apply: true }))[0]?.status).toBe("unverified");
  });
});
import { createHash } from "node:crypto";
import {
  restoreCatalogOriginal,
  type OriginalPhotoBackup,
} from "./catalogOriginalRecovery.js";
import {
  defaultCatalogReferenceVerificationDependencies,
  type CatalogReferenceIdentity,
  type CatalogReferenceVerificationDependencies,
} from "./catalogReferenceVerification.js";
import { preflightStorageReference } from "./catalogReferencePreflight.js";

const row: CatalogReferenceIdentity = {
  id: "catalog-chair-17",
  name: "Oak lounge chair",
  category: "chair",
  imageStorageKey: "/objects/catalog/chair-17/original",
  extraImageKeys: "[]",
};

const key = row.imageStorageKey!;
const signedUrl = (storageKey: string) => `https://storage.test/${encodeURIComponent(storageKey)}?token=private`;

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
  const objects = new Map(Object.entries(initial).map(([storageKey, bytes]) => [storageKey, Buffer.from(bytes)]));
  const signStorageKey = vi.fn(async (storageKey: string) => {
    if (!objects.has(storageKey)) throw objectNotFound();
    return signedUrl(storageKey);
  });
  const fetchImage = vi.fn(async (url: string) => {
    const storageKey = [...objects.keys()].find(candidate => signedUrl(candidate) === url);
    if (!storageKey) return imageResponse(Buffer.alloc(0), 404);
    return imageResponse(objects.get(storageKey)!);
  });
  const references: CatalogReferenceVerificationDependencies = {
    signStorageKey,
    fetchImage,
    decodeImage: defaultCatalogReferenceVerificationDependencies().decodeImage,
  };
  return { objects, references, signStorageKey, fetchImage };
}

async function genuinePng() {
  return sharp({
    create: {
      width: 48,
      height: 32,
      channels: 3,
      background: { r: 132, g: 95, b: 61 },
    },
  }).png().toBuffer();
}

function backupFor(bytes: Buffer, overrides: Partial<OriginalPhotoBackup> = {}): OriginalPhotoBackup {
  return {
    productId: row.id,
    storageKey: key,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    provenance: "trusted-backup-receipt:archive-2024-11",
    bytes,
    ...overrides,
  };
}

describe("restoreCatalogOriginal", () => {
  it("restores a missing original to the exact recorded key and proves the same bytes without changing identity", async () => {
    const bytes = await genuinePng();
    const beforeRow = structuredClone(row);
    const storage = createStorage();
    const restore = vi.fn(async (restoredBytes: Buffer, contentType: string, storageKey: string) => {
      expect(contentType).toBe("image/png");
      storage.objects.set(storageKey, Buffer.from(restoredBytes));
    });

    const result = await restoreCatalogOriginal(row, backupFor(bytes), {
      references: storage.references,
      restore,
    });

    expect(restore).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledWith(bytes, "image/png", key);
    expect([...storage.objects.keys()]).toEqual([key]);
    expect(storage.objects.get(key)).toEqual(bytes);
    expect(row).toEqual(beforeRow);
    expect(result).toMatchObject({
      restored: true,
      proof: {
        storageKey: key,
        available: true,
        byteLength: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      },
    });
    await expect(preflightStorageReference(key, storage.references)).resolves.toMatchObject({
      storageKey: key,
      available: true,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  });

  it("rejects a mismatched product, unrecorded key, hash, or provenance before any write", async () => {
    const bytes = await genuinePng();
    const storage = createStorage();
    const restore = vi.fn(async () => {});
    const dependencies = { references: storage.references, restore };

    await expect(restoreCatalogOriginal(row, backupFor(bytes, { productId: "different-product" }), dependencies))
      .rejects.toThrow(/exact catalog identity and recorded key/);
    await expect(restoreCatalogOriginal(row, backupFor(bytes, { storageKey: "/objects/other-product/photo" }), dependencies))
      .rejects.toThrow(/exact catalog identity and recorded key/);
    await expect(restoreCatalogOriginal(row, backupFor(bytes, { sha256: "a".repeat(64) }), dependencies))
      .rejects.toThrow(/provenance or byte hash is invalid/);
    await expect(restoreCatalogOriginal(row, backupFor(bytes, { provenance: "  " }), dependencies))
      .rejects.toThrow(/provenance or byte hash is invalid/);

    expect(restore).not.toHaveBeenCalled();
    expect(storage.objects.size).toBe(0);
  });

  it("is idempotent for an existing matching object and refuses to replace different bytes", async () => {
    const bytes = await genuinePng();
    const storage = createStorage({ [key]: bytes });
    const restore = vi.fn(async () => {});

    await expect(restoreCatalogOriginal(row, backupFor(bytes), {
      references: storage.references,
      restore,
    })).resolves.toMatchObject({ restored: false, proof: { available: true } });
    expect(restore).not.toHaveBeenCalled();

    const different = await sharp({
      create: { width: 48, height: 32, channels: 3, background: { r: 1, g: 2, b: 3 } },
    }).png().toBuffer();
    const differentStorage = createStorage({ [key]: different });
    const refusal = vi.fn(async () => {});
    await expect(restoreCatalogOriginal(row, backupFor(bytes), {
      references: differentStorage.references,
      restore: refusal,
    })).rejects.toThrow(/Existing object differs; refusing to overwrite/);
    expect(refusal).not.toHaveBeenCalled();
    expect(differentStorage.objects.get(key)).toEqual(different);
  });

  it("never overwrites when signing, HTTP retrieval, or genuine image decoding fails", async () => {
    const bytes = await genuinePng();
    const backup = backupFor(bytes);

    const signing = createStorage();
    signing.references.signStorageKey = vi.fn(async () => { throw new Error("private signing failure"); });
    const signingRestore = vi.fn(async () => {});
    await expect(restoreCatalogOriginal(row, backup, {
      references: signing.references, restore: signingRestore,
    })).rejects.toThrow(/Storage absence is unproven/);
    expect(signingRestore).not.toHaveBeenCalled();

    const http = createStorage({ [key]: bytes });
    http.references.fetchImage = vi.fn(async () => imageResponse(bytes, 503));
    const httpRestore = vi.fn(async () => {});
    await expect(restoreCatalogOriginal(row, backup, {
      references: http.references, restore: httpRestore,
    })).rejects.toThrow(/Storage absence is unproven/);
    expect(httpRestore).not.toHaveBeenCalled();

    const corrupt = Buffer.from("not an image");
    const corruptStorage = createStorage({ [key]: corrupt });
    const decodeRestore = vi.fn(async () => {});
    await expect(restoreCatalogOriginal(row, backup, {
      references: corruptStorage.references, restore: decodeRestore,
    })).rejects.toThrow(/Storage absence is unproven/);
    expect(decodeRestore).not.toHaveBeenCalled();

    const invalidBackupRestore = vi.fn(async () => {});
    await expect(restoreCatalogOriginal(row, backupFor(corrupt), {
      references: createStorage().references, restore: invalidBackupRestore,
    })).rejects.toThrow();
    expect(invalidBackupRestore).not.toHaveBeenCalled();
  });

  it("reports an unconfirmed read-back when the attempted restore cannot be observed", async () => {
    const bytes = await genuinePng();
    const storage = createStorage();
    const restore = vi.fn(async () => {
      // Simulate a successful write request whose object is not readable afterward.
    });

    await expect(restoreCatalogOriginal(row, backupFor(bytes), {
      references: storage.references,
      restore,
    })).rejects.toThrow(/read-back failed; reference availability is not confirmed/);
    expect(restore).toHaveBeenCalledOnce();
    expect(storage.objects.size).toBe(0);
  });
});
