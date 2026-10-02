/**
 * One authorized, isolated live QC check. No server, job runner, DB mutation,
 * generation, SDK retry, or approval. All inputs come from saved local files.
 * Run only with explicit authorization and a new, predetermined receipt folder.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { gradePostRenderQuality } from "../src/lib/interiorRestyle.js";
import { evaluateFreshCatalogCompliance } from "../src/lib/designImageQuality.js";

const root = path.resolve(process.cwd(), "../..");
const stem = "5ef32973-0018-482e-8be7-65bd5055afd9";
const receiptFolder = process.argv[2];
if (!receiptFolder || !/^attached_assets\/live-grading-[a-zA-Z0-9_-]+$/.test(receiptFolder)) {
  throw new Error("Supply a predetermined attached_assets/live-grading-* receipt folder");
}
if (!process.env.AI_INTEGRATIONS_OPENAI_API_KEY || !process.env.AI_INTEGRATIONS_OPENAI_BASE_URL) {
  throw new Error("Managed vision configuration unavailable; no request made");
}
const destination = path.join(root, receiptFolder);
await mkdir(destination, { recursive: true });
const save = (name: string, value: unknown) =>
  writeFile(path.join(destination, name), JSON.stringify(value, null, 2), { flag: "wx" });
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const evidenceFile = `saved-plan-render-${stem}-evidence.json`;
const traceFile = `qc-audit-${stem}-trace.json`;
const sourceFile = `qc-audit-${stem}-source.png`;
const draftFile = `saved-plan-render-${stem}.png`;
const files = [evidenceFile, traceFile, sourceFile, draftFile,
  ...[3, 4, 5].map(n => `qc-audit-${stem}-catalog-${n}.png`)];
const originals = new Map<string, Buffer>();
for (const file of files) originals.set(file, await readFile(path.join(root, "attached_assets", file)));
const saved = JSON.parse(originals.get(evidenceFile)!.toString());
// Only selected product identities are read here. Audit conclusions never enter
// the request. Comparison with the audit happens after the response is saved.
const products = JSON.parse(originals.get(traceFile)!.toString()).selectedProducts as
  Array<{ id: string; name: string; category: string }>;
if (hash(originals.get(sourceFile)!) !== saved.sourceImageSha256 ||
    hash(originals.get(draftFile)!) !== saved.renderedImageSha256) {
  throw new Error("Saved room image hash mismatch; no request made");
}
const plan = saved.preflight.validation.plan;
if (products.length !== 3 || plan.catalogSelections.length !== products.length ||
    plan.catalogSelections.some((s: { productId: string }, i: number) => s.productId !== products[i]?.id)) {
  throw new Error("Saved reference order differs from accepted plan; no request made");
}
const dataUrl = (file: string) => `data:image/png;base64,${originals.get(file)!.toString("base64")}`;
const references = products.map((p, i) => ({
  productId: p.id, productName: p.name, requiredRole: p.category,
  prominent: true, url: dataUrl(`qc-audit-${stem}-catalog-${i + 3}.png`),
}));
// Accepted requirements, not diagnoses. Include exact placement requirements
// so the grader can independently assess intended spatial relationships.
const expectations = [
  ...plan.catalogSelections.map((s: { placementIntent: string }, i: number) => ({
    expectedDescription: `${products[i]!.name}: ${s.placementIntent}`,
  })),
  ...plan.designMoves.map((m: { instruction: string }) => ({ expectedDescription: m.instruction })),
];
const originalHashes = Object.fromEntries([...originals].map(([file, bytes]) => [file, hash(bytes)]));
await save("authorization-lock.json", {
  authorizedAt: new Date().toISOString(), maxRequests: 1,
  noRetry: true, noGeneration: true, noApproval: true,
  independentAssessment: true, auditConclusionsIncluded: false,
  evidenceHashChecks: originalHashes,
  expectationsSource: "accepted placements and design moves, not audit conclusions",
});
let attempts = 0;
const events: Array<{ metadata: unknown; message: string }> = [];
const nativeFetch = globalThis.fetch;
const expectedEndpoint = `${process.env.AI_INTEGRATIONS_OPENAI_BASE_URL!.replace(/\/$/, "")}/chat/completions`;
globalThis.fetch = async (input, init) => {
  if (String(input) !== expectedEndpoint || init?.method !== "POST" || attempts !== 0) {
    throw new Error("Network boundary: only one managed text-output grading request is permitted");
  }
  const exactBody = String(init.body);
  const body = JSON.parse(exactBody);
  if (body.model !== "gpt-5.4-mini" || body.response_format?.json_schema?.name !== "post_render_quality") {
    throw new Error("Unexpected grading request; request not sent");
  }
  const content = body.messages[1].content;
  const inputImages = content.filter((p: { type: string }) => p.type === "image_url");
  if (inputImages.length !== 5 || inputImages.some((p: { image_url: { url: string } }) =>
    !p.image_url.url.startsWith("data:image/jpeg;base64,"))) {
    throw new Error("Grading must use all five frozen image derivatives; request not sent");
  }
  await writeFile(path.join(destination, "request-body.json"), exactBody, { flag: "wx" });
  const derivativeHashes = [];
  for (let i = 0; i < inputImages.length; i++) {
    const bytes = Buffer.from(inputImages[i].image_url.url.split(",")[1], "base64");
    const file = `received-image-${i + 1}.jpg`;
    await writeFile(path.join(destination, file), bytes, { flag: "wx" });
    derivativeHashes.push({ imageNumber: i + 1, label: content[i * 2].text, file, sha256: hash(bytes) });
  }
  await save("request-receipt.json", {
    capturedAt: new Date().toISOString(), endpoint: "managed OpenAI /chat/completions",
    method: "POST", model: body.model, requestBodySha256: hash(exactBody),
    credentialHeadersOmitted: true, derivativeHashes, originalHashes,
    maxRequests: 1, retryDisabled: true, auditConclusionsIncluded: false,
  });
  attempts++;
  await save("request-dispatched.json", { at: new Date().toISOString(), attempt: attempts });
  // Native fetch only: no SDK retries, fallback or generation endpoint.
  const response = await nativeFetch(input, init);
  const raw = await response.clone().text();
  await writeFile(path.join(destination, "response-body.json"), raw, { flag: "wx" });
  await save("response-receipt.json", {
    receivedAt: new Date().toISOString(), httpStatus: response.status,
    providerRequestId: response.headers.get("x-request-id"),
    responseBodySha256: hash(raw), attempts,
  });
  return response;
};
try {
  const report = await gradePostRenderQuality(
    dataUrl(sourceFile), dataUrl(draftFile), "earthy-modern", expectations,
    { info: (metadata, message) => events.push({ metadata, message }) },
    references, true,
  );
  await save("parsed-result.json", {
    report, diagnostic: evaluateFreshCatalogCompliance(report, references),
    providerRequests: attempts, generatedImages: 0, approvals: 0, retries: 0,
    usedApplicationAdapter: true, draftStillUnapproved: true,
  });
} finally {
  globalThis.fetch = nativeFetch;
  await save("adapter-events.json", events);
  const unchanged = [];
  for (const [file, bytes] of originals) {
    unchanged.push({ file, sha256: hash(await readFile(path.join(root, "attached_assets", file))),
      originalSha256: hash(bytes) });
  }
  await save("completion-receipt.json", {
    finishedAt: new Date().toISOString(), providerRequests: attempts,
    generatedImages: 0, approvals: 0, retries: 0,
    originalsUnchanged: unchanged.every(x => x.sha256 === x.originalSha256), unchanged,
  });
  console.log(JSON.stringify({ receiptFolder, providerRequests: attempts, generatedImages: 0, approvals: 0, retries: 0 }));
}
// Do not keep an idle DB pool alive through transitive application imports.
process.exit(0);