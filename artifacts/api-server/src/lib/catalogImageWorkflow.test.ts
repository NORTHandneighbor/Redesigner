import { beforeAll, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import {
  inspectCatalogImages, uploadCatalogImage, verifyUploadedCatalogImage,
  validateCatalogImageOwnership, type CatalogUploadDependencies,
} from "./catalogImageWorkflow.js";
import { defaultCatalogReferenceVerificationDependencies } from "./catalogReferenceVerification.js";

const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const imageId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const key = `/objects/catalog/${owner}/${imageId}`;
let png: Buffer;
beforeAll(async () => {
  // Deterministic test pixels only; no image provider or real storage calls.
  png = await sharp({ create: { width: 128, height: 128, channels: 3, background: "#785634" } }).png().toBuffer();
});
function deps(bytes = () => png): CatalogUploadDependencies {
  return {
    upload: vi.fn(async (_bytes, _mime, productId, id) => `/objects/catalog/${productId}/${id}`),
    remove: vi.fn(async () => {}),
    references: {
      signStorageKey: vi.fn(async () => "https://mock.example/product.png"),
      fetchImage: vi.fn(async () => ({
        ok: true, status: 200,
        headers: { get: () => null },
        arrayBuffer: async () => Uint8Array.from(bytes()).buffer,
      })),
      decodeImage: defaultCatalogReferenceVerificationDependencies().decodeImage,
    },
  };
}
describe("reliable catalog image workflow", () => {
  it("decodes the uploaded pixels and verifies identical stored bytes before returning a product-scoped key", async () => {
    const d = deps();
    const result = await uploadCatalogImage(png, owner, d);
    expect(result).toMatchObject({ productId: owner, verified: true, previewUrl: "https://mock.example/product.png" });
    expect(result.storageKey).toMatch(new RegExp(`^/objects/catalog/${owner}/[0-9a-f-]{36}$`));
    expect(d.upload).toHaveBeenCalledWith(png, "image/png", owner, expect.any(String));
    expect(d.references.fetchImage).toHaveBeenCalledOnce();
    expect(d.remove).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty("generateToken");
  });
  it("rejects spoofed and truncated images before storage", async () => {
    const d = deps();
    await expect(uploadCatalogImage(Buffer.from("<html>not an image</html>"), owner, d)).rejects.toThrow("cannot be decoded");
    await expect(verifyUploadedCatalogImage(png.subarray(0, 80))).rejects.toThrow("cannot be decoded");
    expect(d.upload).not.toHaveBeenCalled();
  });
  it("does not acknowledge an upload when stored pixels are unreadable, and removes only its new unlinked object", async () => {
    const d = deps(() => Buffer.from("corrupt stored bytes"));
    await expect(uploadCatalogImage(png, owner, d)).rejects.toThrow("could not be saved and read back");
    expect(d.remove).toHaveBeenCalledWith(expect.stringContaining(`/objects/catalog/${owner}/`));
    expect(d.remove).toHaveBeenCalledOnce();
  });
  it("rejects even a decodable stored image if it is not the original uploaded bytes", async () => {
    const different = await sharp(png).jpeg().toBuffer();
    const d = deps(() => different);
    await expect(uploadCatalogImage(png, owner, d)).rejects.toThrow("could not be saved and read back");
    expect(d.remove).toHaveBeenCalledOnce();
  });
  it("keeps existing photos untouched on storage-write failure", async () => {
    const d = deps();
    d.upload = vi.fn(async () => { throw new Error("storage unavailable"); });
    await expect(uploadCatalogImage(png, owner, d)).rejects.toThrow("could not be saved and read back");
    expect(d.remove).not.toHaveBeenCalled();
    expect(d.references.fetchImage).not.toHaveBeenCalled();
  });
  it("requires new keys to belong to the exact product, and allows only retained legacy identities", () => {
    expect(validateCatalogImageOwnership({ imageStorageKey: key })).toBe(owner);
    expect(() => validateCatalogImageOwnership({ imageStorageKey: key }, other)).toThrow("different product");
    expect(() => validateCatalogImageOwnership({ imageStorageKey: "/objects/uploads/room-photo" }, owner)).toThrow("catalog");
    expect(validateCatalogImageOwnership(
      { imageStorageKey: "/objects/uploads/legacy-original" }, owner,
      { imageStorageKey: "/objects/uploads/legacy-original" },
    )).toBe(owner);
    expect(() => validateCatalogImageOwnership({
      imageStorageKey: key, extraImageKeys: JSON.stringify([`/objects/catalog/${other}/${imageId}`]),
    })).toThrow("different product");
  });
  it("retrieves and decodes current images and exposes missing extras without erasing their identities", async () => {
    const d = deps();
    d.references.signStorageKey = vi.fn(async storageKey => {
      if (storageKey === "/objects/uploads/missing") throw Object.assign(new Error("missing"), { name: "ObjectNotFoundError" });
      return "https://mock.example/product.png";
    });
    const result = await inspectCatalogImages({
      imageStorageKey: key, extraImageKeys: '["/objects/uploads/missing"]',
    }, d.references);
    expect(result.imageUrl).toBe("https://mock.example/product.png");
    expect(result.extraImageUrls).toEqual([null]);
    expect(result.imageVerification).toMatchObject({
      status: "failed", eligibleForRedesign: true,
      errors: ["Additional photo 1: Storage object not found."],
    });
  });
  it("never offers missing or corrupt product images as eligible for a redesign", async () => {
    const missing = await inspectCatalogImages({}, deps().references);
    expect(missing.imageVerification).toMatchObject({ status: "missing", eligibleForRedesign: false });
    const corrupt = await inspectCatalogImages({ imageStorageKey: key }, deps(() => Buffer.from("bad")).references);
    expect(corrupt.imageUrl).toBeNull();
    expect(corrupt.imageVerification).toMatchObject({ status: "failed", eligibleForRedesign: false });
    expect(corrupt.imageVerification.errors[0]).toContain("decoding failed");
  });
});