// Read-only investigation: no grading, generation, job updates, or approval.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { db, pool, restyleJobsTable, catalogItems } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { ObjectStorageService } from "../lib/objectStorage.js";

const root = "../../";
const jobId = "5ef32973-0018-482e-8be7-65bd5055afd9";
const prefix = `${root}attached_assets/qc-audit-${jobId}`;
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const storage = new ObjectStorageService();
const [job] = await db.select().from(restyleJobsTable).where(eq(restyleJobsTable.id, jobId));
if (!job) throw new Error("Saved job not found; no new execution is allowed.");
const evidence = JSON.parse(await readFile(`${root}attached_assets/saved-plan-render-${jobId}-evidence.json`, "utf8"));
const master = await readFile(`${root}attached_assets/saved-plan-render-${jobId}.png`);
if (hash(master) !== evidence.renderedImageSha256) throw new Error("Output evidence hash differs.");
const sourceResponse = await fetch(await storage.getSignedDownloadUrl(job.sourceStorageKey));
if (!sourceResponse.ok) throw new Error(`Source retrieval failed: ${sourceResponse.status}`);
const source = Buffer.from(await sourceResponse.arrayBuffer());
if (hash(source) !== evidence.sourceImageSha256) throw new Error("Source evidence hash differs.");
await writeFile(`${prefix}-source.png`, source);
const derivative = async (bytes: Buffer) => sharp(bytes).rotate().resize({
  width: 1024, height: 1024, fit: "inside", withoutEnlargement: true,
}).flatten({ background: "#ffffff" }).jpeg({ quality: 80 }).toBuffer();
const sourceJpeg = await derivative(source), outputJpeg = await derivative(master);
await writeFile(`${prefix}-source-grader.jpg`, sourceJpeg);
await writeFile(`${prefix}-output-grader.jpg`, outputJpeg);
const plan = job.designDirectorPlan as { catalogSelections: Array<{ productId: string }> };
const products = job.products as Array<{ id: string; name: string; [key: string]: unknown }>;
const selected = plan.catalogSelections.map(s => products.find(p => p.id === s.productId)!);
const rows = await db.select().from(catalogItems).where(inArray(catalogItems.id, selected.map(p => p.id)));
const references = [];
for (const [index, product] of selected.entries()) {
  const row = rows.find(r => r.id === product.id)!;
  if (!row.imageStorageKey) throw new Error(`No stable reference key for ${product.id}`);
  const response = await fetch(await storage.getSignedDownloadUrl(row.imageStorageKey));
  if (!response.ok) throw new Error(`Reference fetch failed: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const primary = product.primaryReferenceImage as { url?: string } | undefined;
  const storedReference = primary?.url ?? (product.imageUrls as string[] | undefined)?.[0];
  let storedReferenceRetrieval = "not recorded";
  let storedReferenceHash: string | null = null;
  if (storedReference) {
    const historicalReferenceResponse = await fetch(storedReference);
    storedReferenceRetrieval = `HTTP ${historicalReferenceResponse.status}`;
    if (historicalReferenceResponse.ok) storedReferenceHash = hash(Buffer.from(await historicalReferenceResponse.arrayBuffer()));
  }
  const file = `${prefix}-catalog-${index + 3}.png`;
  await writeFile(file, bytes);
  references.push({ imageNumber: index + 3, productId: product.id, productName: product.name,
    currentReferenceHash: hash(bytes), file: file.replace(root, ""),
    storedReferenceRetrieval, storedReferenceHash,
    storedReferenceMatchesCurrent: storedReferenceHash === hash(bytes),
    historicalByteIdentityVerified: false });
}
const safeProducts = selected.map(p => Object.fromEntries(Object.entries(p).filter(([k,v]) =>
  !/url|token|referenceImage/i.test(k) && !(typeof v === "string" && v.startsWith("http")))));
const audit: Record<string, unknown> = {
  jobId, status: job.status, outputHash: hash(master), sourceHash: hash(source),
  derivativeHashes: { source: hash(sourceJpeg), output: hash(outputJpeg) },
  selectedProducts: safeProducts, structuralGrade: job.structuralGrade,
  originalValidation: job.designDirectorValidation,
  providerHistory: [], currentCatalogReferences: references,
};
const history: unknown[] = [];
// Inspect existing provider predictions only. Do not POST or invoke a model.
let url: string | null = "https://api.replicate.com/v1/predictions";
for (let page = 0; url && page < 12; page++) {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${process.env.REPLICATE_API_TOKEN}` } });
  if (!response.ok) { audit.providerHistoryError = `HTTP ${response.status}`; break; }
  const payload = await response.json() as { next: string | null; results: Array<any> };
  console.log(JSON.stringify({ event: "PROVIDER_HISTORY_PAGE", page,
    count: payload.results.length, newest: payload.results[0]?.created_at,
    oldest: payload.results.at(-1)?.created_at,
    retainedMessages: payload.results.filter(p => p.input?.messages).length }));
  for (const prediction of payload.results) {
    const created = Date.parse(prediction.created_at);
    if (created < Date.parse("2026-10-02T05:19:00Z") || created > Date.parse("2026-10-02T05:23:00Z")) continue;
    const detailResponse = await fetch(`https://api.replicate.com/v1/predictions/${prediction.id}`, {
      headers: { Authorization: `Bearer ${process.env.REPLICATE_API_TOKEN}` },
    });
    const detail = detailResponse.ok ? await detailResponse.json() as any : prediction;
    const messages = detail.input?.messages;
    if (!messages) {
      history.push({ id: prediction.id, createdAt: prediction.created_at,
        status: prediction.status, model: prediction.model, detailHttpStatus: detailResponse.status,
        dataRemoved: detail.data_removed, retainedInput: Boolean(detail.input && Object.keys(detail.input).length),
        retainedOutput: Boolean(detail.output), exactPayloadVerification: "unavailable" });
      continue;
    }
    const imageSlots: unknown[] = [];
    for (const message of messages) {
      if (!Array.isArray(message.content)) continue;
      for (const part of message.content) {
        if (part.type === "text") imageSlots.push({ type: "label", text: part.text });
        if (part.type !== "image_url") continue;
        const value = part.image_url?.url;
        if (typeof value !== "string") continue;
        let bytes: Buffer | null = null;
        if (value.startsWith("data:")) bytes = Buffer.from(value.split(",")[1], "base64");
        else {
          const imageResponse = await fetch(value);
          if (imageResponse.ok) bytes = Buffer.from(await imageResponse.arrayBuffer());
        }
        const sha256 = bytes ? hash(bytes) : null;
        const number = imageSlots.filter((s: any) => s.type === "image").length + 1;
        if (bytes) await writeFile(`${prefix}-${prediction.id}-image-${number}.png`, bytes);
        imageSlots.push({ type: "image", number, sha256,
          matchesSourceDerivative: sha256 === hash(sourceJpeg),
          matchesOutputDerivative: sha256 === hash(outputJpeg),
          retrieval: bytes ? "available" : "unavailable",
          inputKind: value.startsWith("data:") ? "inline" : "remote" });
      }
    }
    history.push({ id: prediction.id, createdAt: prediction.created_at, status: prediction.status,
      model: prediction.model, systemPrompt: messages.find((m: any) => m.role === "system")?.content,
      imageSlots, originalOutput: prediction.output });
  }
  const oldest = payload.results.at(-1)?.created_at;
  if (oldest && Date.parse(oldest) < Date.parse("2026-10-02T05:19:00Z")) break;
  url = payload.next;
}
audit.providerHistory = history;
await writeFile(`${prefix}-trace.json`, JSON.stringify(audit, null, 2));
console.log(JSON.stringify({ event: "AUDIT_SAVED", file: `${prefix}-trace.json`, providerPredictions: history }));
await pool.end();