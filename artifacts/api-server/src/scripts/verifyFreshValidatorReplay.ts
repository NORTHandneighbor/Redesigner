import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { db, pool, catalogItems, restyleJobsTable } from "@workspace/db";
import {
  replayFreshValidator,
  savedFreshValidationInput,
} from "../lib/freshValidatorReplay.js";
import type { V2ObjectiveConflict } from "../lib/designDirectorValidationV2.js";

const sourceId = process.argv[2];
if (!sourceId || !/^[a-f0-9-]{36}$/i.test(sourceId)) throw new Error("An exact saved job UUID is required.");
async function fingerprints() {
  const jobs = await pool.query("SELECT count(*)::int AS count, md5(COALESCE(string_agg(md5(row_to_json(j)::text), '' ORDER BY id),'')) AS hash FROM restyle_jobs j");
  const catalog = await pool.query("SELECT count(*)::int AS count, md5(COALESCE(string_agg(md5(row_to_json(c)::text), '' ORDER BY id),'')) AS hash FROM catalog_items c");
  return { jobs: jobs.rows[0], catalog: catalog.rows[0] };
}
const before = await fingerprints();
const [job] = await db.select().from(restyleJobsTable).where(eq(restyleJobsTable.id, sourceId));
if (!job || !Array.isArray(job.products)) throw new Error("Saved failed job unavailable.");
const ids = job.products.flatMap(product =>
  product && typeof product === "object" && typeof (product as {id?: unknown}).id === "string"
    ? [(product as {id: string}).id] : []);
const rows = await db.select().from(catalogItems).where(inArray(catalogItems.id, ids));
const records = rows.map(row => ({
  id: row.id, name: row.name, category: row.category,
  widthIn: row.widthIn, depthIn: row.depthIn, heightIn: row.heightIn,
  referenceImageAvailable: Boolean(row.imageStorageKey || row.externalImageUrl ||
    JSON.parse(row.extraImageKeys).length || JSON.parse(row.externalImageUrls).length),
  available: true,
}));
const input = savedFreshValidationInput(job, records);
const historical = job.designDirectorConflicts as V2ObjectiveConflict[];
if (process.argv.includes("--export-fixture")) {
  // Preserve plan/analysis semantics while removing signed catalog capabilities.
  const sanitized = JSON.parse(JSON.stringify({ input, historical }, (_key, value) =>
    typeof value === "string" && /^https?:\/\//i.test(value)
      ? "https://catalog.invalid/verified-reference.png" : value));
  const fixtureIndex = process.argv.indexOf("--fixture-path");
  const fixture = fixtureIndex >= 0 ? process.argv[fixtureIndex + 1] :
    "artifacts/api-server/src/lib/__fixtures__/fresh-validator-failed-plan.json";
  if (!fixture || !/^artifacts\/api-server\/src\/lib\/__fixtures__\/[a-z0-9-]+\.json$/.test(fixture)) {
    throw new Error("Fixture exports must use a named JSON file in the validator fixture directory.");
  }
  await mkdir(dirname(fixture), { recursive: true });
  await writeFile(fixture, JSON.stringify(sanitized, null, 2));
  console.log(JSON.stringify({ fixture, historicalConflicts: historical.length }));
} else {
  const report = replayFreshValidator(input, historical);
  const after = await fingerprints();
  const unchanged = JSON.stringify(before) === JSON.stringify(after);
  const result = { ...report, sourceJobId: job.id, storedStatus: job.status,
    fingerprints: { before, after, unchanged } };
  const path = `/tmp/fresh-validator-replay-${job.id}.json`;
  await writeFile(path, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  if (!report.allPassed || !unchanged) process.exitCode = 1;
}
await pool.end();