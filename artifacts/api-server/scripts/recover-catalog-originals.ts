import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { GetFilesOptions } from "@google-cloud/storage";
import { count, eq, inArray } from "drizzle-orm";
import { catalogItems, db, pool, restyleJobsTable } from "@workspace/db";
import type { File } from "@google-cloud/storage";
import {
  ObjectNotFoundError,
  ObjectStorageService,
  objectStorageClient,
} from "../src/lib/objectStorage.js";
import {
  recoverCatalogOriginals,
  type OriginalPhotoSource,
  type PhotoRecoveryResult,
} from "../src/lib/catalogOriginalRecovery.js";

const MAX_OBJECT_BYTES = 12 * 1024 * 1024;
const REPORT_ROOT = join(process.cwd(), "recovery", "catalog-originals");
const RUN_ID = `${new Date().toISOString().replace(/[-:.]/g, "")}-${randomUUID().slice(0, 8)}`;
const REPORT_DIR = join(REPORT_ROOT, `run-${RUN_ID}`);
const applying = process.argv.slice(2).includes("--apply");
const sourceDiscoveryCounts = {
  recordedStorageVersions: 0,
  publicCanonicalCurrentObjects: 0,
};

type Product = {
  id: string;
  name: string;
  imageStorageKey: string | null;
  extraImageKeys: string | null;
};

type StorageRoot = {
  bucketName: string;
  prefix: string;
  isPublic: boolean;
};

const storage = new ObjectStorageService();

function parseExtraKeys(value: string | null): string[] {
  if (value === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("A catalog item's extra-image key list is not valid JSON");
  }
  if (!Array.isArray(parsed) || parsed.some((key) => typeof key !== "string")) {
    throw new Error("A catalog item's extra-image key list is not a string array");
  }
  return parsed;
}

function roots(): StorageRoot[] {
  const privatePath = storage.getPrivateObjectDir();
  const publicPaths = storage.getPublicObjectSearchPaths();
  const paths = [...new Set([privatePath, ...publicPaths])];
  return paths.map((rawPath) => {
    const [bucketName, ...prefixParts] = rawPath.replace(/^\/+/, "").split("/");
    if (!bucketName) throw new Error("Configured object-storage root is invalid");
    return {
      bucketName,
      prefix: prefixParts.join("/").replace(/\/$/, ""),
      isPublic: publicPaths.includes(rawPath),
    };
  });
}

function objectNameFor(root: StorageRoot, canonicalKey: string): string {
  if (!canonicalKey.startsWith("/objects/") || canonicalKey.includes("..")) {
    throw new Error("Catalog storage key is not a canonical object path");
  }
  const relative = canonicalKey.slice("/objects/".length);
  return `${root.prefix ? `${root.prefix}/` : ""}${relative}`;
}

async function readBounded(file: File): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  const stream = file.createReadStream();
  try {
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > MAX_OBJECT_BYTES) {
        stream.destroy();
        throw new Error(`Object exceeds the ${MAX_OBJECT_BYTES}-byte recovery limit`);
      }
      chunks.push(buffer);
    }
  } finally {
    stream.destroy();
  }
  return Buffer.concat(chunks, size);
}

async function fileForCanonicalKey(canonicalKey: string): Promise<File> {
  return storage.getObjectEntityFile(canonicalKey);
}

async function isStillLinked(ref: {
  productId: string;
  role: "primary" | "extra";
  index: number;
  storageKey: string;
}): Promise<boolean> {
  const [product] = await db.select({
    imageStorageKey: catalogItems.imageStorageKey,
    extraImageKeys: catalogItems.extraImageKeys,
  }).from(catalogItems).where(eq(catalogItems.id, ref.productId)).limit(1);
  if (!product) return false;
  if (ref.role === "primary") return product.imageStorageKey === ref.storageKey;
  return parseExtraKeys(product.extraImageKeys)[ref.index - 1] === ref.storageKey;
}

async function findOriginalSources(ref: {
  productId: string;
  productName: string;
  role: "primary" | "extra";
  index: number;
  storageKey: string;
}): Promise<OriginalPhotoSource[]> {
  const sources: OriginalPhotoSource[] = [];
  const seen = new Set<string>();
  for (const root of roots()) {
    const bucket = objectStorageClient.bucket(root.bucketName);
    const objectName = objectNameFor(root, ref.storageKey);
    const liveFile = bucket.file(objectName);
    let liveGeneration: string | undefined;
    try {
      const [metadata] = await liveFile.getMetadata();
      liveGeneration = metadata.generation === undefined ? undefined : String(metadata.generation);
    } catch (error) {
      if ((error as { code?: number }).code !== 404) throw error;
    }

    let query: GetFilesOptions | undefined = {
      prefix: objectName,
      autoPaginate: false,
      maxResults: 1000,
      versions: true,
    };
    do {
      const [files, next]: [File[], GetFilesOptions | undefined, unknown] = await bucket.getFiles(query);
      for (const file of files) {
        const metadata = file.metadata;
        const generation = metadata.generation;
        if (file.name !== objectName || !generation) continue;
        if (metadata.softDeleteTime) continue;
        const currentPublicCanonical = Boolean(
          liveGeneration && generation === liveGeneration && root.isPublic,
        );
        const noncurrent = liveGeneration
          ? generation !== liveGeneration || currentPublicCanonical
          : Boolean(metadata.timeDeleted);
        if (!noncurrent) continue;
        const identity = `${root.bucketName}/${objectName}#${generation}`;
        if (seen.has(identity)) continue;
        seen.add(identity);
        const version = bucket.file(objectName, { generation });
        if (currentPublicCanonical) {
          sourceDiscoveryCounts.publicCanonicalCurrentObjects += 1;
        } else {
          sourceDiscoveryCounts.recordedStorageVersions += 1;
        }
        sources.push({
          productId: ref.productId,
          originalKey: ref.storageKey,
          provenance: "recorded-storage-version",
          label: currentPublicCanonical
            ? `Configured public canonical object generation ${generation}`
            : `GCS recorded version generation ${generation}`,
          read: () => readBounded(version),
        });
      }
      query = next ?? undefined;
    } while (query);
  }
  return sources;
}

async function snapshotJobs(): Promise<{ failedFingerprint: string; activeCount: number }> {
  const failed = await db.select().from(restyleJobsTable)
    .where(eq(restyleJobsTable.status, "failed"))
    .orderBy(restyleJobsTable.id);
  const [active] = await db.select({ value: count() }).from(restyleJobsTable)
    .where(inArray(restyleJobsTable.status, ["queued", "running"]));
  return {
    failedFingerprint: createHash("sha256").update(JSON.stringify(failed)).digest("hex"),
    activeCount: Number(active?.value ?? 0),
  };
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function proofExtension(result: PhotoRecoveryResult): "png" | "jpeg" | "webp" | null {
  const format = result.proof?.format.toLowerCase();
  if (format === "png") return "png";
  if (format === "jpeg" || format === "jpg") return "jpeg";
  if (format === "webp") return "webp";
  return null;
}

async function saveVerifiedBackup(
  product: Product,
  result: PhotoRecoveryResult,
): Promise<{ path: string; sha256: string } | undefined> {
  const extension = proofExtension(result);
  if (!extension || !result.proof) return undefined;
  const filename = result.role === "primary"
    ? `${product.id}-primary.${extension}`
    : `${product.id}-extra${result.index}.${extension}`;
  const bytes = await readBounded(await fileForCanonicalKey(result.storageKey));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== result.proof.sha256) {
    throw new Error(`Backup verification failed for product ${product.id}`);
  }
  const path = join(REPORT_DIR, filename);
  try {
    const existing = await readFile(path);
    if (!existing.equals(bytes)) {
      throw new Error(`An existing recovery backup differs for product ${product.id}`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await writeFile(path, bytes, { flag: "wx" });
  }
  return { path: `recovery/catalog-originals/run-${RUN_ID}/${filename}`, sha256 };
}

function safeResult(result: PhotoRecoveryResult, backup?: { path: string; sha256: string }) {
  return {
    productId: result.productId,
    productName: result.productName,
    role: result.role,
    index: result.index,
    storageKey: result.storageKey,
    status: result.status,
    reason: result.reason,
    proof: result.proof,
    source: result.source,
    backup,
  };
}

async function main(): Promise<void> {
  if (process.argv.slice(2).some((argument) => argument !== "--apply")) {
    throw new Error("Usage: recover-catalog-originals [--apply]");
  }
  const products = await db.select({
    id: catalogItems.id,
    name: catalogItems.name,
    imageStorageKey: catalogItems.imageStorageKey,
    extraImageKeys: catalogItems.extraImageKeys,
  }).from(catalogItems).orderBy(catalogItems.name, catalogItems.id) as Product[];

  const jobsBefore = await snapshotJobs();
  const helperProducts = products.map((product) => ({
    ...product,
    extraImageKeys: product.extraImageKeys,
  }));
  const results = await recoverCatalogOriginals(helperProducts, {
    readLive: async (key) => {
      try {
        return await readBounded(await fileForCanonicalKey(key));
      } catch (error) {
        if (error instanceof ObjectNotFoundError) return null;
        throw error;
      }
    },
    findOriginalSources,
    writeMissing: async (ref, bytes, contentType) => {
      if (!ref.storageKey.startsWith("/objects/") ||
          ref.storageKey.includes("..") ||
          !(await isStillLinked(ref))) {
        throw new Error("Catalog image key changed before safe restoration");
      }
      const privateRoot = roots()[0]!;
      const objectName = objectNameFor(privateRoot, ref.storageKey);
      await objectStorageClient.bucket(privateRoot.bucketName).file(objectName).save(bytes, {
        contentType,
        resumable: false,
        validation: "crc32c",
        preconditionOpts: { ifGenerationMatch: 0 },
      });
    },
    isStillLinked,
  }, { apply: applying });

  await mkdir(REPORT_DIR, { recursive: true });
  const byProduct = new Map(products.map((product) => [product.id, product]));
  const backups: Array<{ result: PhotoRecoveryResult; backup?: { path: string; sha256: string } }> = [];
  for (const result of results) {
    if (result.status !== "available" && result.status !== "restored") continue;
    const product = byProduct.get(result.productId);
    if (!product) continue;
    backups.push({
      result,
      backup: await saveVerifiedBackup(product, result),
    });
  }
  const backupMap = new Map(backups.map(({ result, backup }) => [`${result.productId}:${result.role}:${result.index}`, backup]));
  const jobSnapshotAfter = await snapshotJobs();
  if (jobsBefore.failedFingerprint !== jobSnapshotAfter.failedFingerprint ||
      jobsBefore.activeCount !== jobSnapshotAfter.activeCount) {
    throw new Error("Restyle-job fingerprint or active-job count changed during recovery; refusing to certify the run");
  }

  const summary = {
    productCount: products.length,
    referenceCount: results.length,
    missingCount: results.filter((result) =>
      result.status === "needs_upload" || result.status === "unverified" ||
      result.status === "recoverable").length,
    restoredCount: results.filter((result) => result.status === "restored").length,
    availableCount: results.filter((result) => result.status === "available").length,
    archivedCount: backups.filter(({ backup }) => backup !== undefined).length,
  };
  const report = {
    generatedAt: new Date().toISOString(),
    runId: RUN_ID,
    mode: applying ? "apply" : "read-only",
    summary,
    sourceCounts: {
      discoveredRecordedStorageVersions: sourceDiscoveryCounts.recordedStorageVersions,
      discoveredPublicCanonicalCurrentObjects: sourceDiscoveryCounts.publicCanonicalCurrentObjects,
      verifiedLiveOriginals: results.filter((result) =>
        result.status === "available" && result.source === "recorded-live-key").length,
      selectedRecoverySources: results.filter((result) =>
        result.source && (result.status === "recoverable" || result.status === "restored")).length,
      archivedVerifiedOriginals: backups.filter(({ backup }) => backup !== undefined).length,
    },
    jobInvariant: {
      failedJobsFingerprint: jobsBefore.failedFingerprint,
      activeJobCount: jobsBefore.activeCount,
      unchanged: true,
    },
    results: results.map((result) => safeResult(
      result,
      backupMap.get(`${result.productId}:${result.role}:${result.index}`),
    )),
  };
  const reportPath = join(REPORT_DIR, "report.json");
  const checklistPath = join(REPORT_DIR, "upload-checklist.csv");
  const readmePath = join(REPORT_DIR, "README.md");
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
  const csv = [
    ["productId", "productName", "role", "index", "storageKey", "status", "reason", "sha256", "width", "height", "format", "backupPath", "backupSha256"],
    ...results.map((result) => {
      const backup = backupMap.get(`${result.productId}:${result.role}:${result.index}`);
      return [
        result.productId, result.productName, result.role, result.index, result.storageKey,
        result.status, result.reason, result.proof?.sha256, result.proof?.width,
        result.proof?.height, result.proof?.format, backup?.path, backup?.sha256,
      ];
    }),
  ].map((row) => row.map(csvCell).join(",")).join("\n");
  await writeFile(checklistPath, `${csv}\n`, { flag: "wx" });

  const productLines = products.map((product) => {
    const refs = results.filter((result) => result.productId === product.id);
    const missing = refs.filter((result) =>
      result.status === "needs_upload" || result.status === "unverified" ||
      result.status === "recoverable").length;
    const primary = refs.find((result) => result.role === "primary");
    const extraCount = refs.filter((result) => result.role === "extra").length;
    const roleSummary = [
      primary ? `primary: ${primary.status}` : "primary: none",
      `extra photos: ${extraCount}`,
    ].join("; ");
    return `- **${product.name}** (${product.id}) — ${roleSummary}; missing/unverified count: ${missing}.`;
  });
  const missingLines = results.filter((result) =>
    result.status === "needs_upload" || result.status === "unverified" ||
    result.status === "recoverable").map((result) =>
    `- **${result.productName}** — ${result.role}${result.role === "extra" ? ` photo ${result.index}` : ""}: ${result.status} (${result.reason})`,
  );
  const readme = [
    "# Catalog original recovery report",
    "",
    `Mode: **${applying ? "apply" : "read-only"}**. Products: **${products.length}**; photo references: **${results.length}**; missing, recoverable, or unverified references: **${summary.missingCount}**; restored: **${summary.restoredCount}**; already available: **${summary.availableCount}**.`,
    "",
    "Only exact catalog-key GCS object versions are accepted as recovery sources. No provider calls, image re-encoding, database/job writes, or object deletions are performed. Available verified originals are backed up as their original bytes; backup SHA-256 values and source proof are in `report.json`.",
    "",
    "## Products and photo roles",
    "",
    ...productLines,
    "",
    `## Missing or recoverable references (${missingLines.length})`,
    "",
    ...(missingLines.length ? missingLines : ["- None."]),
    "",
    "The CSV is the upload checklist. No retailer URLs or signed storage URLs are included.",
    "",
  ].join("\n");
  await writeFile(readmePath, readme, { flag: "wx" });
  console.log(JSON.stringify({
    report: `recovery/catalog-originals/run-${RUN_ID}/report.json`,
    checklist: `recovery/catalog-originals/run-${RUN_ID}/upload-checklist.csv`,
    readme: `recovery/catalog-originals/run-${RUN_ID}/README.md`,
    summary,
  }, null, 2));
}

async function runCli(): Promise<void> {
  let failed = false;
  try {
    await main();
  } catch (error) {
    failed = true;
    process.stderr.write(`Catalog-original recovery failed (${error instanceof Error ? error.name : "unknown error"}).\n`);
  } finally {
    try {
      await pool.end();
    } catch {
      failed = true;
      process.stderr.write("Catalog-original recovery database pool shutdown failed.\n");
    }
  }
  if (failed) process.exitCode = 1;
}

await runCli();