import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pool } from "@workspace/db";
import { preflightCatalogStorage, preflightStorageReference } from "../lib/catalogReferencePreflight.js";

// Standalone: imports neither the server/cleanup scheduler nor any provider.
const root = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..") : process.cwd();
const client = await pool.connect();
try {
  await client.query("BEGIN READ ONLY");
  const { rows } = await client.query(`
    SELECT id, name, category, image_storage_key AS "imageStorageKey",
      extra_image_keys AS "extraImageKeys", room_types AS "roomTypes"
    FROM catalog_items ORDER BY id
  `);
  const { rows: jobs } = await client.query(`
    SELECT id, source_storage_key AS "sourceStorageKey", created_at AS "createdAt",
      room_type AS "roomType"
    FROM restyle_jobs WHERE pipeline_version = 'v2-fresh' AND status = 'failed'
    ORDER BY created_at DESC LIMIT 1
  `);
  await client.query("COMMIT");
  const catalog = await preflightCatalogStorage(rows);
  const job = jobs[0];
  const source = job ? await preflightStorageReference(job.sourceStorageKey) : null;
  const compatibleRows = job ? rows.filter(row => {
    try {
      const rooms = JSON.parse(row.roomTypes || "[]");
      return Array.isArray(rooms) && (!rooms.length || rooms.includes(job.roomType));
    } catch { return false; }
  }) : [];
  const compatibleIds = new Set(compatibleRows.map(row => row.id));
  const compatibleProducts = catalog.products.filter(product => compatibleIds.has(product.productId));
  const compatibleReferences = compatibleProducts.flatMap(product => product.references);
  const report = {
    checkedAt: new Date().toISOString(),
    scope: "Current development catalog storage; no external replacement URLs",
    readOnly: true, providersCalled: false, jobsChanged: false,
    latestFailedFreshJob: job ? { id: job.id, createdAt: job.createdAt, roomType: job.roomType } : null,
    source,
    failedRoomAvailability: {
      compatibleProducts: compatibleProducts.length,
      primaryReferences: compatibleReferences.filter(reference => reference.kind === "primary").length,
      extraReferences: compatibleReferences.filter(reference => reference.kind === "extra").length,
      availableReferences: compatibleReferences.filter(reference => reference.available).length,
      missingReferences: compatibleReferences.filter(reference => reference.failure === "storage_missing").length,
      productIds: compatibleProducts.map(product => product.productId),
    },
    ...catalog,
  };
  await mkdir(path.resolve(root, "reports"), { recursive: true });
  const reportPath = `reports/catalog-reference-preflight-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.json`;
  await writeFile(path.resolve(root, reportPath), JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  const manifestPath = reportPath.replace(".json", "-missing-originals.csv");
  const csv = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const lines = [
    "product_id,product_name,photo_role,original_storage_key",
    ...compatibleProducts.flatMap(product => product.references
      .filter(reference => !reference.available)
      .map(reference => [
        product.productId, product.productName, reference.kind, reference.storageKey,
      ].map(csv).join(","))),
  ];
  await writeFile(path.resolve(root, manifestPath), lines.join("\n") + "\n", { flag: "wx" });
  console.log(JSON.stringify({ reportPath, manifestPath, ...report }, null, 2));
} finally {
  client.release();
  await pool.end();
}