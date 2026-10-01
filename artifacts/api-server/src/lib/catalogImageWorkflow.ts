import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { ObjectStorageService } from "./objectStorage.js";
import { parseCatalogImageStrings, catalogReferenceStorageKeys } from "./catalogImageMetadata.js";
import {
  defaultCatalogReferenceVerificationDependencies, verifyCatalogReferenceUrl, FAILURE_LABELS,
  type CatalogReferenceIdentity, type CatalogReferenceVerificationDependencies,
} from "./catalogReferenceVerification.js";

export const CATALOG_IMAGE_MAX_BYTES = 12 * 1024 * 1024;
const storage = new ObjectStorageService();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const catalogKey = /^\/objects\/catalog\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/i;

export class CatalogImageError extends Error {
  constructor(public status: number, message: string, public imageErrors: string[] = [message]) {
    super(message);
  }
}

export async function verifyUploadedCatalogImage(bytes: Buffer) {
  if (!bytes.length || bytes.length > CATALOG_IMAGE_MAX_BYTES) {
    throw new CatalogImageError(422, "Image is empty or exceeds the 12 MB limit.");
  }
  try {
    const options = { failOn: "error" as const, limitInputPixels: 20_000_000 };
    const metadata = await sharp(bytes, options).metadata();
    if (!metadata.format || !["jpeg", "png", "webp"].includes(metadata.format)) {
      throw new Error("unsupported image format");
    }
    const decoded = await sharp(bytes, options).raw().toBuffer({ resolveWithObject: true });
    if (!decoded.data.length || !decoded.info.width || !decoded.info.height) throw new Error("empty pixels");
    return { format: metadata.format, width: decoded.info.width, height: decoded.info.height };
  } catch {
    throw new CatalogImageError(422, "Image cannot be decoded. Upload a complete JPEG, PNG, or WebP image (maximum 20 million pixels).");
  }
}

/** Keys supplied on an edit must belong to that product, not another form's upload. */
export function validateCatalogImageOwnership(
  row: Pick<CatalogReferenceIdentity, "imageStorageKey" | "extraImageKeys">,
  targetProductId?: string,
  existing?: Pick<CatalogReferenceIdentity, "imageStorageKey" | "extraImageKeys">,
): string | undefined {
  const retained = new Set(existing ? catalogReferenceStorageKeys(existing) : []);
  let owner = targetProductId?.toLowerCase();
  for (const key of catalogReferenceStorageKeys(row)) {
    if (retained.has(key)) continue; // Existing legacy identities are not rewritten.
    const match = key.match(catalogKey);
    if (!match || !uuid.test(match[1]!) || !uuid.test(match[2]!)) {
      throw new CatalogImageError(422, "Upload this image through the catalog; room-upload keys cannot be linked to new products.");
    }
    owner ??= match[1]!.toLowerCase();
    if (match[1]!.toLowerCase() !== owner) throw new CatalogImageError(422, "This uploaded image belongs to a different product. Upload it again in this product's editor.");
  }
  return owner;
}

export async function inspectCatalogImages(
  row: Pick<CatalogReferenceIdentity, "imageStorageKey" | "extraImageKeys" | "externalImageUrl" | "externalImageUrls">,
  dependencies: CatalogReferenceVerificationDependencies = {
    ...defaultCatalogReferenceVerificationDependencies(), decodeImage: verifyUploadedCatalogImage,
  },
) {
  const errors: string[] = [];
  let verifiedCount = 0;
  let sourceCount = 0;
  const resolve = async (identity: string, stored: boolean, label: string): Promise<string | null> => {
    sourceCount++;
    let url: string;
    try {
      if (stored) url = await dependencies.signStorageKey(identity);
      else {
        const parsed = new URL(identity);
        if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error("invalid URL");
        url = identity;
      }
    } catch (error) {
      const reason = error instanceof Error && error.name === "ObjectNotFoundError"
        ? FAILURE_LABELS.storage_missing : stored ? FAILURE_LABELS.signing_failed : FAILURE_LABELS.invalid_url;
      errors.push(`${label}: ${reason}.`);
      return null;
    }
    const proof = await verifyCatalogReferenceUrl(url, dependencies);
    if (!proof.ok) {
      errors.push(`${label}: ${FAILURE_LABELS[proof.failure]}.`);
      return null;
    }
    verifiedCount++;
    return proof.url;
  };
  const primaryKey = row.imageStorageKey?.trim();
  const primaryExternal = row.externalImageUrl?.trim();
  let imageUrl = primaryKey ? await resolve(primaryKey, true, "Primary photo") : null;
  if (primaryExternal) imageUrl = await resolve(primaryExternal, false, "Primary external photo") ?? imageUrl;
  const extraImageUrls: Array<string | null> = [];
  for (const [index, key] of parseCatalogImageStrings(row.extraImageKeys).entries()) {
    extraImageUrls.push(await resolve(key, true, `Additional photo ${index + 1}`));
  }
  for (const [index, url] of parseCatalogImageStrings(row.externalImageUrls).entries()) {
    await resolve(url, false, `Additional external photo ${index + 1}`);
  }
  if (!sourceCount) errors.push("No product photo is attached. Upload an original photo for this product.");
  return {
    imageUrl, extraImageUrls,
    imageVerification: {
      status: (sourceCount === 0 ? "missing" : errors.length ? "failed" : "verified") as "missing" | "failed" | "verified",
      eligibleForRedesign: verifiedCount > 0,
      errors,
    },
  };
}

export interface CatalogUploadDependencies {
  upload(bytes: Buffer, contentType: string, productId: string, imageId: string): Promise<string>;
  remove(key: string): Promise<void>;
  references: CatalogReferenceVerificationDependencies;
}
export async function uploadCatalogImage(
  bytes: Buffer, productId: string = randomUUID(),
  dependencies: CatalogUploadDependencies = {
    upload: (bytes, contentType, owner, imageId) => storage.uploadCatalogBuffer(bytes, contentType, owner, imageId),
    remove: key => storage.deleteObjectEntity(key),
    references: { ...defaultCatalogReferenceVerificationDependencies(), decodeImage: verifyUploadedCatalogImage },
  },
) {
  if (!uuid.test(productId)) throw new CatalogImageError(400, "Invalid product identity.");
  productId = productId.toLowerCase();
  const decoded = await verifyUploadedCatalogImage(bytes);
  const imageId = randomUUID();
  const key = `/objects/catalog/${productId}/${imageId}`;
  let saved = false;
  try {
    const savedKey = await dependencies.upload(bytes, `image/${decoded.format}`, productId, imageId);
    saved = true;
    if (savedKey !== key) throw new Error("storage identity mismatch");
    const previewUrl = await dependencies.references.signStorageKey(key);
    const proof = await verifyCatalogReferenceUrl(previewUrl, dependencies.references);
    if (!proof.ok) throw new Error(FAILURE_LABELS[proof.failure]);
    const digest = (value: Buffer) => createHash("sha256").update(value).digest("hex");
    if (digest(proof.bytes) !== digest(bytes)) throw new Error("stored bytes do not match upload");
    return { storageKey: key, previewUrl, productId, verified: true as const };
  } catch {
    if (saved) {
      try { await dependencies.remove(key); } catch { /* Only this new unlinked object; never a product's old photos. */ }
    }
    throw new CatalogImageError(422, "Catalog image could not be saved and read back as a decodable image. Nothing was linked to the product; please upload the original again.");
  }
}