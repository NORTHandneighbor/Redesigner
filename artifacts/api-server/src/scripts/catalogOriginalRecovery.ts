import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pool } from "@workspace/db";
import { ObjectStorageService, objectStorageClient } from "../lib/objectStorage.js";
import { catalogReferenceStorageKeys } from "../lib/catalogImageMetadata.js";
import { restoreCatalogOriginal } from "../lib/catalogOriginalRecovery.js";
import { defaultCatalogReferenceVerificationDependencies } from "../lib/catalogReferenceVerification.js";

// Never executes experiment scripts or their provider imports.
// Dry-run by default. --restore writes ONLY proven originals to missing keys.
const restore = process.argv.includes("--restore");
const root = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..") : process.cwd();
const resolvePath = (file: string) => path.resolve(root, file);
const storage = new ObjectStorageService();
const decoder = defaultCatalogReferenceVerificationDependencies();
const receiptPath = "reports/v2-experiment-10-composite-authority-attempt-e7f363ee19fc15284ca6fba256d13de45cf475d13fd1315853635dca5e26b3aa.json";
const backups = [
  { productId: "b271278c-ba8c-430a-9011-6cbf8a639c39", originalName: "Ceramic Lamp Base Black", filename: "reports/benchmark-references/experiment-10-catalog-lamp-base.png" },
  { productId: "d9fb520c-81e2-4102-b502-5c80b140db22", originalName: "Burlap Tapered Lamp Shade Brown", filename: "reports/benchmark-references/experiment-10-catalog-lamp-shade.png" },
];
const client = await pool.connect();
try {
  await client.query("BEGIN READ ONLY");
  const { rows } = await client.query(`
    SELECT id, name, category, image_storage_key AS "imageStorageKey", extra_image_keys AS "extraImageKeys"
    FROM catalog_items ORDER BY id
  `);
  const { rows: historical } = await client.query(`
    SELECT products, candidate_snapshot AS "candidateSnapshot"
    FROM restyle_jobs
  `);
  await client.query("COMMIT");
  const receipt = JSON.parse(await readFile(resolvePath(receiptPath), "utf8"));
  const snapshots = historical.flatMap(job => [
    ...(Array.isArray(job.products) ? job.products : []),
    ...(Array.isArray(job.candidateSnapshot) ? job.candidateSnapshot : []),
    ...(Array.isArray(job.candidateSnapshot?.requirements)
      ? job.candidateSnapshot.requirements.flatMap((requirement: { alternatives?: unknown[] }) =>
        Array.isArray(requirement.alternatives) ? requirement.alternatives : [])
      : []),
  ]);
  const evidence = [];
  for (const backup of backups) {
    const row = rows.find(row => row.id === backup.productId);
    const item = receipt.referenceManifest.find((item: { filename: string }) => item.filename === backup.filename);
    if (!row || !item) throw new Error("Backup product or original receipt is missing.");
    const bytes = await readFile(resolvePath(backup.filename));
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (hash !== item.sha256) throw new Error("Backup bytes differ from historical receipt.");
    const decoded = await decoder.decodeImage(bytes);
    // These are retained original catalog downloads, not experiment outputs:
    // runV2Experiment10CompositeAuthority.ts maps these exact UUIDs to files
    // and writes downloaded bytes unchanged before its image-provider call.
    // The pre-existing receipt binds each product authority to its byte hash.
    const trustedProductBackup = item.authority === `exact selected product appearance only — ${backup.originalName}` &&
      row.name.startsWith(backup.originalName);
    if (!trustedProductBackup) throw new Error("Original backup product authority no longer matches.");
    // Canonical source-key evidence is independent of the trusted backup.
    // Frozen jobs may have empty URLs; do not backfill them to recover assets.
    const candidate = snapshots.find(candidate => candidate.id === backup.productId && candidate.imageUrls?.length);
    const historicalFirstUrl = candidate?.imageUrls?.[0];
    const originalKey = typeof historicalFirstUrl === "string"
      ? storage.normalizeObjectEntityPath(historicalFirstUrl) : null;
    const proven = originalKey === row.imageStorageKey?.trim();
    // Restore the exact product's trusted original at its missing recorded
    // primary key. No product substitution, transcoding, or DB changes.
    const result = restore ? await restoreCatalogOriginal(row, {
      productId: row.id, storageKey: row.imageStorageKey!.trim(), sha256: hash,
      provenance: receiptPath, bytes,
    }) : null;
    evidence.push({
      productId: row.id, productName: row.name, filename: backup.filename,
      sha256: hash, decoded, recordedPrimaryKey: row.imageStorageKey,
      trustedProductBackup, canonicalKeyMatches: proven, restoration: result,
      historicalFirstReference: typeof historicalFirstUrl === "string" ? {
        scheme: historicalFirstUrl.split(":")[0],
        matchesPrimaryObjectId: historicalFirstUrl.includes(row.imageStorageKey?.split("/").at(-1)),
        matchesAnyRecordedObjectId: catalogReferenceStorageKeys(row)
          .some(key => historicalFirstUrl.includes(key.split("/").at(-1)!)),
      } : null,
    });
  }
  const dirParts = storage.getPrivateObjectDir().replace(/^\/|\/$/g, "").split("/");
  const bucket = objectStorageClient.bucket(dirParts.shift()!);
  const prefix = dirParts.join("/") + "/uploads/";
  const expectedNames = new Set(rows.flatMap(row => catalogReferenceStorageKeys(row))
    .map(key => dirParts.join("/") + "/" + key.slice("/objects/".length)));
  // Inspect only previously recorded storage.googleapis.com upload provenance,
  // bound to the SAME product and object UUID. Never fetch retailer pages.
  const canonicalProvenance = [];
  const seenCanonical = new Set<string>();
  for (const row of rows) {
    for (const candidate of snapshots.filter(candidate => candidate.id === row.id)) {
      const urls = [
        ...(Array.isArray(candidate.imageUrls) ? candidate.imageUrls : []),
        candidate.primaryReferenceImage?.url, candidate.heroReferenceImage?.url,
      ].filter((url): url is string => typeof url === "string");
      for (const rawUrl of urls) {
        let url: URL;
        try { url = new URL(rawUrl); } catch { continue; }
        if (url.protocol !== "https:" || url.hostname !== "storage.googleapis.com") continue;
        const pathParts = decodeURIComponent(url.pathname).replace(/^\//, "").split("/");
        const canonicalBucket = pathParts.shift();
        const canonicalName = pathParts.join("/");
        if (!canonicalBucket) continue;
        const key = catalogReferenceStorageKeys(row).find(key =>
          canonicalName.endsWith("/" + key.slice("/objects/".length)));
        if (!key) continue;
        const identity = `${row.id}:${canonicalBucket}:${canonicalName}`;
        if (seenCanonical.has(identity)) continue;
        seenCanonical.add(identity);
        const configuredNamespace = canonicalBucket === bucket.name &&
          canonicalName === dirParts.join("/") + "/" + key.slice("/objects/".length);
        if (configuredNamespace) {
          canonicalProvenance.push({ productId: row.id, storageKey: key, configuredNamespace: true });
          continue; // Already checked by the byte preflight and backup inventory.
        }
        const file = objectStorageClient.bucket(canonicalBucket).file(canonicalName);
        try {
          const [exists] = await file.exists();
          if (!exists) {
            canonicalProvenance.push({ productId: row.id, storageKey: key, configuredNamespace: false, available: false });
            continue;
          }
          const chunks: Buffer[] = [];
          let total = 0;
          const stream = file.createReadStream();
          const timer = setTimeout(() => stream.destroy(new Error("Original download timeout")), 8000);
          try {
            for await (const chunk of stream) {
              const bytes = Buffer.from(chunk);
              total += bytes.length;
              if (total > 12 * 1024 * 1024) {
                stream.destroy();
                throw new Error("Original exceeds byte limit");
              }
              chunks.push(bytes);
            }
          } finally { clearTimeout(timer); }
          const bytes = Buffer.concat(chunks);
          await decoder.decodeImage(bytes);
          const hash = createHash("sha256").update(bytes).digest("hex");
          const result = restore ? await restoreCatalogOriginal(row, {
            productId: row.id, storageKey: key, sha256: hash,
            provenance: "Previously recorded canonical object linked to the exact product and object identity",
            bytes,
          }) : null;
          canonicalProvenance.push({
            productId: row.id, storageKey: key, configuredNamespace: false,
            available: true, sha256: hash, restoration: result,
          });
        } catch {
          canonicalProvenance.push({ productId: row.id, storageKey: key, configuredNamespace: false, lookupFailed: true });
        }
      }
    }
  }
  const backupInventory = [];
  for (const mode of ["versions", "softDeleted"] as const) {
    try {
      const [files] = await bucket.getFiles({ prefix, [mode]: true });
      const matches = files.filter(file => expectedNames.has(file.name));
      backupInventory.push({
        mode, matchingOriginals: matches.length,
        objects: matches.map(file => ({
          storageKey: "/objects/" + file.name.slice(dirParts.join("/").length + 1),
          generation: file.metadata.generation,
        })),
      });
    } catch {
      backupInventory.push({ mode, lookupFailed: true });
    }
  }
  const report = {
    checkedAt: new Date().toISOString(), mode: restore ? "restore-proven-originals" : "read-only",
    providersCalled: false, jobsChanged: false, evidence, backupInventory, canonicalProvenance,
  };
  await mkdir(resolvePath("reports"), { recursive: true });
  const reportPath = `reports/catalog-original-recovery-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  await writeFile(resolvePath(reportPath), JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ reportPath, ...report }, null, 2));
} finally {
  client.release();
  await pool.end();
}