import { createHash } from "node:crypto";
import { verifyUploadedCatalogImage } from "./catalogImageWorkflow.js";
import { parseCatalogImageStrings } from "./catalogImageMetadata.js";
import { catalogReferenceStorageKeys } from "./catalogImageMetadata.js";
import {
  defaultCatalogReferenceVerificationDependencies,
  type CatalogReferenceIdentity,
  type CatalogReferenceVerificationDependencies,
} from "./catalogReferenceVerification.js";
import { preflightStorageReference } from "./catalogReferencePreflight.js";

export interface RecoveryProduct {
  id: string;
  name: string;
  imageStorageKey?: string | null;
  extraImageKeys?: string | null;
}
export interface OriginalPhotoReference {
  productId: string;
  productName: string;
  role: "primary" | "extra";
  /** Primary = 0; extra photos use their one-based catalog position. */
  index: number;
  storageKey: string;
}
export interface OriginalPhotoSource {
  productId: string;
  originalKey: string;
  provenance: "recorded-storage-version" | "trusted-original-backup";
  label: string;
  read(): Promise<Buffer>;
}
export interface OriginalPhotoProof {
  sha256: string;
  width: number;
  height: number;
  format: string;
}
export interface PhotoRecoveryResult extends OriginalPhotoReference {
  status: "available" | "restored" | "recoverable" | "needs_upload" | "unverified";
  reason: string;
  proof?: OriginalPhotoProof;
  source?: string;
}
export interface CatalogOriginalRecoveryDependencies {
  /** Null means confirmed not found, never a permissions/network error. */
  readLive(key: string): Promise<Buffer | null>;
  findOriginalSources(reference: OriginalPhotoReference): Promise<OriginalPhotoSource[]>;
  /** Must be create-only, targeting this exact original key, never overwriting. */
  writeMissing(reference: OriginalPhotoReference, bytes: Buffer, contentType: string): Promise<void>;
  isStillLinked(reference: OriginalPhotoReference): Promise<boolean>;
}

function references(products: RecoveryProduct[]): OriginalPhotoReference[] {
  return products.flatMap(product => [
    ...(product.imageStorageKey?.trim() ? [{
      productId: product.id, productName: product.name,
      role: "primary" as const, index: 0, storageKey: product.imageStorageKey.trim(),
    }] : []),
    ...parseCatalogImageStrings(product.extraImageKeys).map((storageKey, index) => ({
      productId: product.id, productName: product.name,
      role: "extra" as const, index: index + 1, storageKey,
    })),
  ]);
}

async function prove(bytes: Buffer): Promise<OriginalPhotoProof> {
  const pixels = await verifyUploadedCatalogImage(bytes);
  return { ...pixels, sha256: createHash("sha256").update(bytes).digest("hex") };
}

/**
 * Recover only exact catalog originals with recorded identity/provenance.
 * Dry run is the default. No catalog rows, jobs, or image/planning APIs are
 * accessible through this dependency surface.
 */
export async function recoverCatalogOriginals(
  products: RecoveryProduct[],
  dependencies: CatalogOriginalRecoveryDependencies,
  options: { apply?: boolean } = {},
): Promise<PhotoRecoveryResult[]> {
  const results: PhotoRecoveryResult[] = [];
  for (const reference of references(products)) {
    const result = (status: PhotoRecoveryResult["status"], reason: string,
      extra: Partial<Pick<PhotoRecoveryResult, "proof" | "source">> = {}) =>
      results.push({ ...reference, status, reason, ...extra });
    let live: Buffer | null;
    try {
      live = await dependencies.readLive(reference.storageKey);
    } catch {
      result("unverified", "Storage lookup failed; absence could not be established. No file was written or replaced.");
      continue;
    }
    if (live !== null) {
      try {
        result("available", "Original at the recorded catalog key was fully pixel-decoded.", {
          proof: await prove(live), source: "recorded-live-key",
        });
      } catch {
        result("needs_upload", "The recorded object exists but cannot be decoded. Upload the original through this product's catalog editor; existing bytes were not overwritten.");
      }
      continue;
    }

    let sources: OriginalPhotoSource[];
    try {
      sources = await dependencies.findOriginalSources(reference);
    } catch {
      result("unverified", "Original-source lookup could not be completed. No replacement was attempted.");
      continue;
    }
    const trusted = sources.filter(source =>
      source.productId === reference.productId &&
      source.originalKey === reference.storageKey &&
      ["recorded-storage-version", "trusted-original-backup"].includes(source.provenance));
    const valid: Array<{ source: OriginalPhotoSource; bytes: Buffer; proof: OriginalPhotoProof }> = [];
    for (const source of trusted) {
      try {
        const bytes = await source.read();
        valid.push({ source, bytes, proof: await prove(bytes) });
      } catch {
        // An unreadable backup is not an original we can safely restore.
      }
    }
    if (!valid.length) {
      result("needs_upload", "Recorded original is missing and no readable, identity-matched original backup was found.");
      continue;
    }
    if (new Set(valid.map(entry => entry.proof.sha256)).size > 1) {
      result("needs_upload", "Original backups contain different image bytes; the original is ambiguous. Upload the correct original rather than choosing a replacement.");
      continue;
    }
    const original = valid[0]!;
    if (!options.apply) {
      result("recoverable", "A fully decoded original is available; read-only preflight made no storage changes.", {
        proof: original.proof, source: original.source.label,
      });
      continue;
    }
    try {
      if (!await dependencies.isStillLinked(reference)) {
        result("unverified", "Catalog reference changed during recovery. No file was written.");
        continue;
      }
      // Recheck absence before the adapter's mandatory create-only write.
      const current = await dependencies.readLive(reference.storageKey);
      if (current !== null) {
        const currentProof = await prove(current);
        result("available", "A readable original appeared during recovery; it was retained without overwrite.", {
          proof: currentProof, source: "recorded-live-key",
        });
        continue;
      }
      await dependencies.writeMissing(reference, original.bytes, `image/${original.proof.format}`);
      const stored = await dependencies.readLive(reference.storageKey);
      if (stored === null) throw new Error("Restored object is still missing");
      const storedProof = await prove(stored);
      if (storedProof.sha256 !== original.proof.sha256) throw new Error("Restored bytes differ from original");
      if (!await dependencies.isStillLinked(reference)) throw new Error("Catalog reference changed after write");
      result("restored", "Verified original restored to its exact recorded key and pixel-decoded again after readback.", {
        proof: storedProof, source: original.source.label,
      });
    } catch {
      result("unverified", "Restoration could not be verified. No catalog/job row was changed and no existing file was deleted; inspect the original key before retrying.");
    }
  }
  return results;
}

export interface OriginalPhotoBackup {
  productId: string;
  storageKey: string;
  /** SHA-256 from a trusted, pre-existing backup receipt, not a new guess. */
  sha256: string;
  provenance: string;
  bytes: Buffer;
}

export interface OriginalRecoveryDependencies {
  references: CatalogReferenceVerificationDependencies;
  restore(bytes: Buffer, contentType: string, storageKey: string): Promise<void>;
}

/**
 * Original bytes only, exact identity/key binding, absent objects only.
 * No catalog or restyle writes; post-write proof must match the backup receipt.
 */
export async function restoreCatalogOriginal(
  row: CatalogReferenceIdentity,
  backup: OriginalPhotoBackup,
  dependencies: OriginalRecoveryDependencies = {
    references: defaultCatalogReferenceVerificationDependencies(),
    restore: async (bytes, contentType, key) => {
      const { ObjectStorageService } = await import("./objectStorage.js");
      await new ObjectStorageService().restoreOriginalBuffer(bytes, contentType, key);
    },
  },
) {
  if (row.id !== backup.productId || !catalogReferenceStorageKeys(row).includes(backup.storageKey)) {
    throw new Error("Backup does not belong to this exact catalog identity and recorded key.");
  }
  const digest = createHash("sha256").update(backup.bytes).digest("hex");
  if (!backup.provenance.trim() || !/^[a-f0-9]{64}$/.test(backup.sha256) || digest !== backup.sha256) {
    throw new Error("Original backup provenance or byte hash is invalid.");
  }
  if (!backup.bytes.length || backup.bytes.length > 12 * 1024 * 1024) {
    throw new Error("Original exceeds the image byte limit or is empty.");
  }
  const decoded = await dependencies.references.decodeImage(backup.bytes);
  if (!decoded.width || !decoded.height || !decoded.format ||
      !["jpeg", "png", "webp"].includes(decoded.format)) {
    throw new Error("Original backup is not a decodable supported image.");
  }
  const before = await preflightStorageReference(backup.storageKey, dependencies.references);
  if (before.available) {
    if (before.sha256 !== backup.sha256) throw new Error("Existing object differs; refusing to overwrite.");
    return { restored: false, proof: before };
  }
  if (before.failure !== "storage_missing") {
    throw new Error("Storage absence is unproven; refusing restoration.");
  }
  await dependencies.restore(backup.bytes, `image/${decoded.format}`, backup.storageKey);
  const after = await preflightStorageReference(backup.storageKey, dependencies.references);
  if (!after.available || after.sha256 !== backup.sha256) {
    // Retain the original rather than deleting possibly concurrently-owned bytes.
    throw new Error("Original restoration read-back failed; reference availability is not confirmed.");
  }
  return { restored: true, proof: after };
}
