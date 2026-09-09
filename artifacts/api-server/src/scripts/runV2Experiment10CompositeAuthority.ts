import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import type { PipelineLogger } from "../lib/interiorRestyle.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { editRoomWithReferences, OPENAI_IMAGE_MODEL } from "../lib/openaiImage.js";
import { validateGeneratedImage } from "../lib/technicalImageQuality.js";

const JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const LAYOUT_REFERENCE = "reports/benchmark-references/experiment-10-layout-reference.png";
const LIGHTING_REFERENCE = "reports/benchmark-references/experiment-10-lighting-reference.png";
const EXPECTED_LAYOUT_SHA256 = "3de267513d1d0b0fa88ab4224a549a9c65ea0c96552571aaa4deb50123c4b990";
const EXPECTED_LIGHTING_SHA256 = "41dc6ae24c1cc3ce951a908d73d0ddc350ddb6a88758b522c834ed59b548ad20";
const CATALOG_PRODUCTS = [
  {
    id: "b271278c-ba8c-430a-9011-6cbf8a639c39",
    name: "Ceramic Lamp Base Black",
    file: "reports/benchmark-references/experiment-10-catalog-lamp-base",
  },
  {
    id: "d9fb520c-81e2-4102-b502-5c80b140db22",
    name: "Burlap Tapered Lamp Shade Brown",
    file: "reports/benchmark-references/experiment-10-catalog-lamp-shade",
  },
] as const;
const root = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..") : process.cwd();
const resolvePath = (value: string) => path.resolve(root, value);
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const dataUrl = (contentType: string, bytes: Buffer) =>
  `data:${contentType};base64,${bytes.toString("base64")}`;
const extensionFor = (contentType: string) => {
  if (contentType.includes("png")) return ".png";
  if (contentType.includes("webp")) return ".webp";
  if (contentType.includes("jpeg") || contentType.includes("jpg")) return ".jpg";
  throw new Error(`Unsupported benchmark image content type: ${contentType}`);
};
const writeImmutable = async (filePath: string, bytes: Buffer) => {
  try {
    await fs.writeFile(resolvePath(filePath), bytes, { flag: "wx" });
    await fs.chmod(resolvePath(filePath), 0o444);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const existing = await fs.readFile(resolvePath(filePath));
    assert.equal(sha256(existing), sha256(bytes), `Immutable reference conflict: ${filePath}`);
  }
};
const fetchImage = async (url: string) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Reference download failed (${response.status})`);
  const contentType = response.headers.get("content-type")?.split(";")[0] ?? "";
  assert.match(contentType, /^image\//);
  return { bytes: Buffer.from(await response.arrayBuffer()), contentType };
};

const [layoutBytes, lightingBytes] = await Promise.all([
  fs.readFile(resolvePath(LAYOUT_REFERENCE)),
  fs.readFile(resolvePath(LIGHTING_REFERENCE)),
]);
assert.equal(sha256(layoutBytes), EXPECTED_LAYOUT_SHA256);
assert.equal(sha256(lightingBytes), EXPECTED_LIGHTING_SHA256);

const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, JOB_ID)).limit(1);
assert.ok(job && job.roomType === "home-office");
const events: Array<{ message: string; fields: unknown }> = [];
const log: PipelineLogger = {
  info(fields, message) {
    events.push({ message, fields });
    console.log(JSON.stringify({ message, fields }));
  },
};
const candidates = await matchCatalogItems(
  job.roomType,
  job.styleId ?? "earthy-modern",
  500,
  log,
);
const storage = new ObjectStorageService();
const sourceSignedUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);
const original = await fetchImage(sourceSignedUrl);
const originalPath = `reports/benchmark-references/experiment-10-original-customer-room${extensionFor(original.contentType)}`;
await writeImmutable(originalPath, original.bytes);

const catalogReferences = await Promise.all(CATALOG_PRODUCTS.map(async (product) => {
  const candidate = candidates.find((item) => item.id === product.id);
  const url = candidate?.imageUrls?.[0];
  assert.ok(url, `Frozen catalog reference unavailable: ${product.name}`);
  const downloaded = await fetchImage(url);
  const filePath = `${product.file}${extensionFor(downloaded.contentType)}`;
  await writeImmutable(filePath, downloaded.bytes);
  return {
    productId: product.id,
    productName: product.name,
    filePath,
    bytes: downloaded.bytes,
    contentType: downloaded.contentType,
  };
}));

const prompt = [
  "Create the finished redesign of the original room using the assigned visual authorities below. One authority must not override another outside its assigned dimension.",
  "IMAGE 1 — SOURCE AUTHORITY. Preserve Image 1's camera, crop, perspective, permanent architecture, wall and ceiling geometry, teal-panel proportions and spacing, and natural wood-cap geometry.",
  "The desk in Image 1 is existing source content, not a design reference or furniture category to regenerate. Preserve its visible tabletop outline, thickness, width/depth proportion, panel-leg geometry, support count and spacing, orientation, position and wood appearance as closely as image editing permits. Apply the same source authority to the monitor and monitor arm. Do not borrow desk, monitor or arm geometry from Images 2 or 3.",
  "IMAGE 2 — COMPOSITION AUTHORITY ONLY. Match its successful furniture scale, layout balance, open circulation, negative space, visual-weight distribution and foreground/middle/background relationships. Do not copy its camera, architecture, desk, monitor, lighting treatment, materials or product appearance.",
  "IMAGE 3 — LIGHTING AUTHORITY ONLY. Match its soft warm-neutral illumination, luminosity, gentle dimensional shadows, natural exposure and gradual highlight-to-shadow transitions. Do not copy its camera, architecture, desk, furniture arrangement, materials or products.",
  "PLAN F DESIGN. Treat the existing dark wood desk as the primary brown anchor. Counterbalance it with flax, mushroom, putty, pale stone, parchment and restrained muted natural tones. Use a petite flax wool-linen guest chair, pale mushroom limestone pedestal table, mushroom task chair, putty-oak equipment cabinet, light vertical abstract artwork, compact blackened-metal task light and sparse branches. Preserve open center-right circulation and a lighter contemporary Earthy Modern residential character.",
  "IMAGES 4–5 — CATALOG AUTHORITY ONLY. Assemble Image 4's Ceramic Lamp Base Black with Image 5's Burlap Tapered Lamp Shade Brown as one complete lamp on the guest-side table. Match their visible proportions, materials, texture, finish and construction exactly; do not borrow their scene context.",
  "PHOTOGRAPHY. Render a clean, crisp, optically clear high-resolution neutral digital photograph. Physical materials retain realistic texture. The photograph itself has no film grain, digital grain, noise, haze, diffusion filter, texture overlay, matte-film treatment, faded blacks, vintage processing or heavy color grading. Do not use hyper-sharpness or HDR.",
].join("\n\n");
assert.ok(prompt.split(/\s+/).filter(Boolean).length <= 390);
const promptChecks = {
  sourceAuthority: /IMAGE 1 — SOURCE AUTHORITY/.test(prompt),
  deskIsSourceContent: /existing source content, not a design reference or furniture category to regenerate/.test(prompt),
  deskGeometry: /tabletop outline, thickness, width\/depth proportion, panel-leg geometry, support count and spacing, orientation, position and wood appearance/.test(prompt),
  monitorAuthority: /same source authority to the monitor and monitor arm/.test(prompt),
  noBorrowedDesk: /Do not borrow desk, monitor or arm geometry from Images 2 or 3/.test(prompt),
  layoutOnly: /IMAGE 2 — COMPOSITION AUTHORITY ONLY/.test(prompt),
  lightingOnly: /IMAGE 3 — LIGHTING AUTHORITY ONLY/.test(prompt),
  planFMaterials: /dark wood desk as the primary brown anchor/.test(prompt),
  catalogOnly: /IMAGES 4–5 — CATALOG AUTHORITY ONLY/.test(prompt),
  cleanDigitalPhoto: /clean, crisp, optically clear high-resolution neutral digital photograph/.test(prompt),
  allProcessingProhibitions: [
    "film grain", "digital grain", "noise", "haze", "diffusion filter",
    "texture overlay", "matte-film treatment", "faded blacks",
    "vintage processing", "heavy color grading",
  ].every((phrase) => prompt.includes(phrase)),
  noHdr: /Do not use hyper-sharpness or HDR/.test(prompt),
};
assert.deepStrictEqual(Object.entries(promptChecks).filter(([, passed]) => !passed), []);

const manifest = [
  {
    imageNumber: 1,
    filename: originalPath,
    sha256: sha256(original.bytes),
    authority: "camera, crop, perspective, permanent architecture, exact existing desk, monitor and monitor arm",
    contentType: original.contentType,
  },
  {
    imageNumber: 2,
    filename: LAYOUT_REFERENCE,
    sha256: sha256(layoutBytes),
    authority: "furniture layout, spatial composition, scale relationships, circulation, negative space and foreground/middle/background organization only",
    contentType: "image/png",
  },
  {
    imageNumber: 3,
    filename: LIGHTING_REFERENCE,
    sha256: sha256(lightingBytes),
    authority: "lighting quality, warmth, softness, luminosity, shadow character and photographic atmosphere only",
    contentType: "image/png",
  },
  ...catalogReferences.map((reference, index) => ({
    imageNumber: index + 4,
    filename: reference.filePath,
    sha256: sha256(reference.bytes),
    authority: `exact selected product appearance only — ${reference.productName}`,
    contentType: reference.contentType,
  })),
];
assert.deepStrictEqual(manifest.map((entry) => entry.imageNumber), [1, 2, 3, 4, 5]);
assert.equal(manifest[1]!.sha256, EXPECTED_LAYOUT_SHA256);
assert.equal(manifest[2]!.sha256, EXPECTED_LIGHTING_SHA256);
console.log(JSON.stringify({ event: "experiment_10_resolved_reference_manifest", manifest }, null, 2));

const runStartedAt = new Date().toISOString();
const runId = `${runStartedAt.replace(/[:.]/g, "-")}-${JOB_ID.slice(0, 8)}`;
const prefix = `reports/v2-experiment-10-composite-authority-${runId}`;
const imagePath = `${prefix}.png`;
const reportPath = `${prefix}.json`;
const manifestPath = `${prefix}.manifest.json`;
const receiptPath = `${prefix}.receipt.json`;
const attemptPath = `reports/v2-experiment-10-composite-authority-attempt-${sha256(
  `${sha256(prompt)}:${manifest.map((entry) => entry.sha256).join(":")}`,
)}.json`;
const controls = {
  designDirectorCalls: 0,
  validationCalls: 0,
  correctionCalls: 0,
  productionCompilerModifications: 0,
  imageCalls: 1,
  candidates: 1,
  restorationPasses: 0,
  regeneration: false,
  automaticRepair: false,
};
await fs.writeFile(resolvePath(attemptPath), `${JSON.stringify({
  runId,
  prompt,
  promptSha256: sha256(prompt),
  referenceManifest: manifest,
  plannedImagePath: imagePath,
  controls,
}, null, 2)}\n`, { flag: "wx" });
await fs.chmod(resolvePath(attemptPath), 0o444);

const generated = await editRoomWithReferences(
  dataUrl(original.contentType, original.bytes),
  [
    dataUrl("image/png", layoutBytes),
    dataUrl("image/png", lightingBytes),
    ...catalogReferences.map((reference) => dataUrl(reference.contentType, reference.bytes)),
  ],
  prompt,
  "2048x2048",
);
const imageSha256 = sha256(generated.buffer);
await fs.writeFile(resolvePath(imagePath), generated.buffer, { flag: "wx" });
await fs.chmod(resolvePath(imagePath), 0o444);
await fs.writeFile(resolvePath(receiptPath), `${JSON.stringify({
  runId,
  image: { path: imagePath, sha256: imageSha256 },
  promptSha256: sha256(prompt),
  controls,
}, null, 2)}\n`, { flag: "wx" });

const technicalQuality = await validateGeneratedImage(generated.buffer);
const candidateDataUrl = dataUrl(generated.contentType, generated.buffer);
const comparisonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["gate1Layout", "gate2Lighting", "gate3SourceFidelity", "crossAuthorityContamination", "explicitAnswers"],
  properties: {
    gate1Layout: {
      type: "object", additionalProperties: false,
      required: ["furnitureScale", "guestZoneScale", "openCirculation", "negativeSpace", "depthOrganization", "visualWeightDistribution", "clutter", "gatePassed"],
      properties: {
        ...Object.fromEntries(["furnitureScale", "guestZoneScale", "openCirculation", "negativeSpace", "depthOrganization", "visualWeightDistribution", "clutter"].map((key) => [key, { type: "string" }])),
        gatePassed: { type: "boolean" },
      },
    },
    gate2Lighting: {
      type: "object", additionalProperties: false,
      required: ["warmth", "softness", "luminosity", "shadowTransitions", "exposure", "grain", "haze", "globalFiltering", "materialClarity", "gatePassed"],
      properties: {
        ...Object.fromEntries(["warmth", "softness", "luminosity", "shadowTransitions", "exposure", "grain", "haze", "globalFiltering", "materialClarity"].map((key) => [key, { type: "string" }])),
        gatePassed: { type: "boolean" },
      },
    },
    gate3SourceFidelity: {
      type: "object", additionalProperties: false,
      required: ["camera", "crop", "architecture", "deskTabletopGeometry", "deskSupportGeometry", "deskPlacement", "monitor", "monitorArm", "gatePassed"],
      properties: {
        ...Object.fromEntries(["camera", "crop", "architecture", "deskTabletopGeometry", "deskSupportGeometry", "deskPlacement", "monitor", "monitorArm"].map((key) => [key, { type: "string" }])),
        gatePassed: { type: "boolean" },
      },
    },
    crossAuthorityContamination: {
      type: "object", additionalProperties: false,
      required: ["detected", "evidence"],
      properties: { detected: { type: "boolean" }, evidence: { type: "string" } },
    },
    explicitAnswers: {
      type: "object", additionalProperties: false,
      required: ["layoutAtLeastAsSuccessful", "lightingAtLeastAsSuccessful", "cleanlinessBetterThanBoth", "deskCloserThanPreviousV2", "borrowedWrongAuthority", "convergenceVerdict"],
      properties: Object.fromEntries(["layoutAtLeastAsSuccessful", "lightingAtLeastAsSuccessful", "cleanlinessBetterThanBoth", "deskCloserThanPreviousV2", "borrowedWrongAuthority", "convergenceVerdict"].map((key) => [key, { type: "string" }])),
    },
  },
};
const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
assert.ok(token && baseUrl);
const evaluationResponse = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    model: "gpt-5.6-terra",
    messages: [{
      role: "system",
      content: "Evaluate actual pixels. The three gates are independent; success in one cannot compensate for failure in another. Image 1 is source authority, Image 2 layout benchmark, Image 3 lighting benchmark, and Image 4 the Experiment 10 candidate.",
    }, {
      role: "user",
      content: [
        { type: "text", text: "Image 1 — authoritative original customer room." },
        { type: "image_url", image_url: { url: dataUrl(original.contentType, original.bytes), detail: "high" } },
        { type: "text", text: "Image 2 — layout benchmark only." },
        { type: "image_url", image_url: { url: dataUrl("image/png", layoutBytes), detail: "high" } },
        { type: "text", text: "Image 3 — lighting and photographic-atmosphere benchmark only." },
        { type: "image_url", image_url: { url: dataUrl("image/png", lightingBytes), detail: "high" } },
        { type: "text", text: "Image 4 — Experiment 10 composite-authority candidate." },
        { type: "image_url", image_url: { url: candidateDataUrl, detail: "high" } },
        { type: "text", text: "For desk-closer-than-previous-V2, compare conservatively against the layout benchmark as the strongest supplied prior desk rendition. Return strict JSON." },
      ],
    }],
    response_format: {
      type: "json_schema",
      json_schema: { name: "v2_experiment_10_composite_authority", strict: true, schema: comparisonSchema },
    },
    max_completion_tokens: 8_000,
  }),
  signal: AbortSignal.timeout(180_000),
});
if (!evaluationResponse.ok) throw new Error(`Experiment 10 evaluator unavailable (${evaluationResponse.status})`);
const evaluationPayload = await evaluationResponse.json() as {
  choices?: Array<{ message?: { content?: string } }>;
};
const comparison = JSON.parse(evaluationPayload.choices?.[0]?.message?.content ?? "{}");
const report = {
  reportType: "v2-experiment-10-composite-visual-authority-benchmark",
  runId,
  runStartedAt,
  imageModel: OPENAI_IMAGE_MODEL,
  resolution: "2048x2048",
  quality: "high",
  exactExperimentalPrompt: prompt,
  experimentalPromptSha256: sha256(prompt),
  experimentalPromptWordCount: prompt.split(/\s+/).filter(Boolean).length,
  promptChecks,
  exactReferenceManifest: manifest,
  generatedImage: { path: imagePath, sha256: imageSha256 },
  technicalQuality,
  comparison,
  events,
  controls: { ...controls, stoppedAfterReporting: true },
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolvePath(reportPath), serialized, { flag: "wx" });
const reportSha256 = sha256(serialized);
await fs.writeFile(resolvePath(manifestPath), `${JSON.stringify({
  references: manifest,
  image: { path: imagePath, sha256: imageSha256 },
  report: { path: reportPath, sha256: reportSha256 },
  receipt: receiptPath,
  attempt: attemptPath,
  controls: report.controls,
}, null, 2)}\n`, { flag: "wx" });
await Promise.all([reportPath, manifestPath, receiptPath].map((filePath) =>
  fs.chmod(resolvePath(filePath), 0o444)));
console.log(JSON.stringify({
  event: "v2_experiment_10_complete",
  imagePath,
  imageSha256,
  reportPath,
  reportSha256,
  manifestPath,
  technicalQuality,
  gates: {
    layout: comparison.gate1Layout?.gatePassed,
    lighting: comparison.gate2Lighting?.gatePassed,
    sourceFidelity: comparison.gate3SourceFidelity?.gatePassed,
  },
  explicitAnswers: comparison.explicitAnswers,
  controls: report.controls,
}));