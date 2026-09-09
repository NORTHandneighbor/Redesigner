import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { validateGeneratedImage } from "../lib/technicalImageQuality.js";

const RUN_ID = "2026-09-09T16-32-24-110Z-9eca11c8";
const prefix = `reports/v2-experiment-10-composite-authority-${RUN_ID}`;
const imagePath = `${prefix}.png`;
const receiptPath = `${prefix}.receipt.json`;
const reportPath = `${prefix}.json`;
const manifestPath = `${prefix}.manifest.json`;
const attemptPath = "reports/v2-experiment-10-composite-authority-attempt-e7f363ee19fc15284ca6fba256d13de45cf475d13fd1315853635dca5e26b3aa.json";
const root = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..") : process.cwd();
const resolvePath = (value: string) => path.resolve(root, value);
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const asDataUrl = (bytes: Buffer) => `data:image/jpeg;base64,${bytes.toString("base64")}`;
const evaluationCopy = (bytes: Buffer) => sharp(bytes)
  .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
  .jpeg({ quality: 78, chromaSubsampling: "4:2:0" })
  .toBuffer();

type Attempt = {
  runId: string;
  prompt: string;
  promptSha256: string;
  referenceManifest: Array<{
    imageNumber: number;
    filename: string;
    sha256: string;
    authority: string;
    contentType: string;
  }>;
  plannedImagePath: string;
  controls: Record<string, unknown>;
};
type Receipt = {
  runId: string;
  image: { path: string; sha256: string };
  promptSha256: string;
  controls: Record<string, unknown>;
};
const attemptBytes = await fs.readFile(resolvePath(attemptPath));
const receiptBytes = await fs.readFile(resolvePath(receiptPath));
const attempt = JSON.parse(attemptBytes.toString("utf8")) as Attempt;
const receipt = JSON.parse(receiptBytes.toString("utf8")) as Receipt;
assert.equal(attempt.runId, RUN_ID);
assert.equal(receipt.runId, RUN_ID);
assert.equal(attempt.plannedImagePath, imagePath);
assert.equal(receipt.image.path, imagePath);
assert.equal(attempt.promptSha256, sha256(attempt.prompt));
assert.equal(receipt.promptSha256, attempt.promptSha256);
assert.deepStrictEqual(attempt.referenceManifest.map((entry) => entry.imageNumber), [1, 2, 3, 4, 5]);

const imageBytes = await fs.readFile(resolvePath(imagePath));
assert.equal(sha256(imageBytes), receipt.image.sha256);
const referenceBytes = await Promise.all(attempt.referenceManifest.map(async (entry) => {
  const bytes = await fs.readFile(resolvePath(entry.filename));
  assert.equal(sha256(bytes), entry.sha256);
  return bytes;
}));
const [sourceEval, layoutEval, lightingEval, candidateEval] = await Promise.all([
  evaluationCopy(referenceBytes[0]!),
  evaluationCopy(referenceBytes[1]!),
  evaluationCopy(referenceBytes[2]!),
  evaluationCopy(imageBytes),
]);
console.log(JSON.stringify({
  event: "experiment_10_evaluation_payload",
  copies: [
    { role: "source", bytes: sourceEval.byteLength },
    { role: "layout", bytes: layoutEval.byteLength },
    { role: "lighting", bytes: lightingEval.byteLength },
    { role: "candidate", bytes: candidateEval.byteLength },
  ],
  generationCalls: 0,
}));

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
      content: "Evaluate actual pixels. Each gate is independent. Image 1 is source authority, Image 2 layout benchmark, Image 3 lighting benchmark, and Image 4 the candidate. Do not let success in one gate compensate for another.",
    }, {
      role: "user",
      content: [
        { type: "text", text: "Image 1 — authoritative original customer room." },
        { type: "image_url", image_url: { url: asDataUrl(sourceEval), detail: "high" } },
        { type: "text", text: "Image 2 — layout benchmark only." },
        { type: "image_url", image_url: { url: asDataUrl(layoutEval), detail: "high" } },
        { type: "text", text: "Image 3 — lighting and photographic-atmosphere benchmark only." },
        { type: "image_url", image_url: { url: asDataUrl(lightingEval), detail: "high" } },
        { type: "text", text: "Image 4 — Experiment 10 composite-authority candidate." },
        { type: "image_url", image_url: { url: asDataUrl(candidateEval), detail: "high" } },
        { type: "text", text: "For desk-closer-than-previous-V2, conservatively compare against the layout benchmark as the strongest supplied prior desk rendition. Return strict JSON." },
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
const technicalQuality = await validateGeneratedImage(imageBytes);
const controls = {
  ...attempt.controls,
  evaluationImageCopies: "1024px JPEG quality 78, evaluation only",
  evaluationCalls: 1,
  stoppedAfterReporting: true,
};
const report = {
  reportType: "v2-experiment-10-composite-visual-authority-benchmark",
  runId: RUN_ID,
  imageModel: "gpt-image-2",
  resolution: "2048x2048",
  quality: "high",
  exactExperimentalPrompt: attempt.prompt,
  experimentalPromptSha256: attempt.promptSha256,
  experimentalPromptWordCount: attempt.prompt.split(/\s+/).filter(Boolean).length,
  exactReferenceManifest: attempt.referenceManifest,
  generatedImage: { path: imagePath, sha256: receipt.image.sha256 },
  technicalQuality,
  comparison,
  evaluationRecovery: {
    initialFailure: "Full-resolution evaluator payload returned HTTP 413 after generation completed.",
    recovery: "Evaluation-only 1024px JPEG copies; preserved references and candidate were not modified.",
    additionalImageGenerationCalls: 0,
  },
  controls,
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolvePath(reportPath), serialized, { flag: "wx" });
const reportSha256 = sha256(serialized);
await fs.writeFile(resolvePath(manifestPath), `${JSON.stringify({
  references: attempt.referenceManifest,
  image: { path: imagePath, sha256: receipt.image.sha256 },
  report: { path: reportPath, sha256: reportSha256 },
  receipt: receiptPath,
  attempt: { path: attemptPath, sha256: sha256(attemptBytes) },
  controls,
}, null, 2)}\n`, { flag: "wx" });
await fs.writeFile(resolvePath(receiptPath), `${JSON.stringify({
  runId: RUN_ID,
  state: "complete",
  image: { path: imagePath, sha256: receipt.image.sha256 },
  report: { path: reportPath, sha256: reportSha256 },
  controls,
}, null, 2)}\n`);
await Promise.all([reportPath, manifestPath, receiptPath].map((filePath) =>
  fs.chmod(resolvePath(filePath), 0o444)));
console.log(JSON.stringify({
  event: "v2_experiment_10_finalized",
  imagePath,
  imageSha256: receipt.image.sha256,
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
  controls,
}));