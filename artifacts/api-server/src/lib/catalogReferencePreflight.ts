import { createHash } from "node:crypto";
import { catalogReferenceStorageKeys } from "./catalogImageMetadata.js";
import {
  defaultCatalogReferenceVerificationDependencies,
  verifyCatalogReferenceUrl,
  type CatalogReferenceIdentity,
  type CatalogReferenceVerificationDependencies,
  type ReferenceFailure,
} from "./catalogReferenceVerification.js";

export interface StorageReferenceProof {
  storageKey: string;
  available: boolean;
  failure?: ReferenceFailure;
  byteLength?: number;
  sha256?: string;
}

/** Read-only byte proof. Never returns signed URLs or changes a catalog/job. */
export async function preflightStorageReference(
  storageKey: string,
  dependencies: CatalogReferenceVerificationDependencies = defaultCatalogReferenceVerificationDependencies(),
): Promise<StorageReferenceProof> {
  let url: string;
  try {
    url = await dependencies.signStorageKey(storageKey);
  } catch (error) {
    return {
      storageKey, available: false,
      failure: error instanceof Error && error.name === "ObjectNotFoundError"
        ? "storage_missing" : "signing_failed",
    };
  }
  const proof = await verifyCatalogReferenceUrl(url, dependencies);
  if (!proof.ok) return { storageKey, available: false, failure: proof.failure };
  return {
    storageKey, available: true, byteLength: proof.bytes.length,
    sha256: createHash("sha256").update(proof.bytes).digest("hex"),
  };
}

export async function preflightCatalogStorage(
  rows: CatalogReferenceIdentity[],
  dependencies: CatalogReferenceVerificationDependencies = defaultCatalogReferenceVerificationDependencies(),
) {
  const proofs = new Map<string, StorageReferenceProof>();
  const products = [];
  for (const row of rows) {
    const references = [];
    for (const key of catalogReferenceStorageKeys(row)) {
      let proof = proofs.get(key);
      if (!proof) {
        proof = await preflightStorageReference(key, dependencies);
        proofs.set(key, proof);
      }
      references.push({
        kind: key === row.imageStorageKey?.trim() ? "primary" : "extra",
        ...proof,
      });
    }
    products.push({
      productId: row.id, productName: row.name, references,
      availableStoredReferences: references.filter(reference => reference.available).length,
    });
  }
  return {
    products,
    uniqueObjects: proofs.size,
    availableObjects: [...proofs.values()].filter(proof => proof.available).length,
    missingObjects: [...proofs.values()].filter(proof => proof.failure === "storage_missing").length,
  };
}