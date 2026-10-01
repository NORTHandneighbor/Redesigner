import { writeFile } from "node:fs/promises";
import type { File, GetFilesOptions } from "@google-cloud/storage";
import { ObjectStorageService, objectStorageClient } from "../src/lib/objectStorage.js";

const service = new ObjectStorageService();
const response = await fetch(`https://${process.env.REPLIT_DEV_DOMAIN}/api/catalog`);
if (!response.ok) throw new Error("Catalog snapshot unavailable");
const products = await response.json() as Array<{
  id: string; name: string; imageStorageKey?: string | null; extraImageStorageKeys?: string[];
}>;
const keys = new Set(products.flatMap(row => [
  ...(row.imageStorageKey ? [row.imageStorageKey] : []), ...(row.extraImageStorageKeys ?? []),
]));
const roots = [...new Set([service.getPrivateObjectDir(), ...service.getPublicObjectSearchPaths()])];
const report: Array<Record<string, unknown>> = [];
for (const [rootIndex, root] of roots.entries()) {
  const [bucketName, ...prefixParts] = root.replace(/^\/+/, "").split("/");
  const prefix = prefixParts.join("/").replace(/\/$/, "") + "/";
  const bucket = objectStorageClient.bucket(bucketName!);
  try {
    const [metadata] = await bucket.getMetadata();
    report.push({
      rootIndex, kind: "bucket-policy",
      versioningEnabled: metadata.versioning?.enabled === true,
      softDeletePolicy: Boolean(metadata.softDeletePolicy),
    });
  } catch (error) {
    report.push({ rootIndex, kind: "bucket-policy", errorCode: (error as { code?: number }).code ?? "unavailable" });
  }
  for (const kind of ["live", "versions", "soft-deleted"] as const) {
    try {
      let query: GetFilesOptions | undefined = {
        prefix, autoPaginate: false, maxResults: 1000,
        ...(kind === "versions" ? { versions: true } : {}),
        ...(kind === "soft-deleted" ? { softDeleted: true } : {}),
      };
      let scanned = 0;
      const matches: Array<Record<string, unknown>> = [];
      do {
        const [files, next]: [File[], GetFilesOptions | undefined, unknown] = await bucket.getFiles(query);
        scanned += files.length;
        for (const file of files) {
          const relative = file.name.slice(prefix.length);
          const key = `/objects/${relative}`;
          if (!keys.has(key)) continue;
          matches.push({
            key, generation: file.metadata.generation, size: file.metadata.size,
            contentType: file.metadata.contentType,
            deleted: Boolean(file.metadata.timeDeleted || file.metadata.softDeleteTime),
          });
        }
        query = next ?? undefined;
      } while (query);
      report.push({ rootIndex, kind, scanned, matches });
    } catch (error) {
      report.push({ rootIndex, kind, errorCode: (error as { code?: number }).code ?? "unavailable" });
    }
  }
}
const result = {
  products: products.length, primaryReferences: products.filter(p => p.imageStorageKey).length,
  extraReferences: products.reduce((sum, p) => sum + (p.extraImageStorageKeys?.length ?? 0), 0),
  inventory: report,
};
await writeFile("/tmp/catalog-original-preflight.json", JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));