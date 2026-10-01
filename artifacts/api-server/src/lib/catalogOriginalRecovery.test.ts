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