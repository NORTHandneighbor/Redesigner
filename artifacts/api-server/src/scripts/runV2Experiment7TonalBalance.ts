import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import type { CatalogPromptItem, PipelineLogger } from "../lib/interiorRestyle.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";
import {
  buildDesignDirectorPlanJsonSchema,
  validateDesignDirectorPlan,
  type DesignDirectorPlan,
} from "../lib/designDirectorPlanV2.js";
import {
  buildDesignDirectorV2Prompt,
  designDirectorCatalogFacts,
  OPENAI_DESIGN_DIRECTOR_V2_MODEL,
} from "../lib/designDirectorProviderV2.js";
import {
  loadPrincipleExtractionExemplars,
} from "../lib/designDirectorV2PrincipleExtractionExperiment.js";

const OFFICE_JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const BASELINE_REPORT =
  "reports/design-director-v2-office-2026-09-08T03-14-17-050Z-9eca11c8.json";
const PLAN_E_REPORT =
  "reports/design-director-v2-experiment-5-recalibration-2026-09-09T00-27-57-902Z-9eca11c8-5d583eddc132.json";
const EXPERIMENT_6_REPORT =
  "reports/v2-experiment-6-relational-plan-e-2026-09-09T04-59-17-494Z-9eca11c8.json";
const workspaceRoot = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..") : process.cwd();
const resolveWorkspacePath = (value: string) => path.resolve(workspaceRoot, value);
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const responseText = (payload: unknown): string => {
  const content = (payload as { choices?: Array<{ message?: { content?: unknown } }> })
    .choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    return content.map((part) => typeof part === "string"
      ? part
      : part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
        ? String((part as { text: string }).text) : "").join("");
  }
  return String(content ?? "");
};

const baselineBytes = await fs.readFile(resolveWorkspacePath(BASELINE_REPORT));
const baseline = JSON.parse(baselineBytes.toString("utf8")) as {
  sourceJobId: string;
  eligibleCatalogCandidates: unknown[];
};
const planEBytes = await fs.readFile(resolveWorkspacePath(PLAN_E_REPORT));
const planEReport = JSON.parse(planEBytes.toString("utf8")) as {
  sourceJobId: string;
  planE: DesignDirectorPlan;
};
const experiment6Bytes = await fs.readFile(resolveWorkspacePath(EXPERIMENT_6_REPORT));
const experiment6 = JSON.parse(experiment6Bytes.toString("utf8")) as {
  controls: { imageGenerationCalls: number };
  qualitativeQuality: { explicitAnswers: { strongerRealizationOfSamePlanE: string } };
};
assert.equal(baseline.sourceJobId, OFFICE_JOB_ID);
assert.equal(planEReport.sourceJobId, OFFICE_JOB_ID);
assert.equal(experiment6.controls.imageGenerationCalls, 1);

const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, OFFICE_JOB_ID)).limit(1);
assert.ok(job && job.roomType === "home-office" && job.roomAnalysis);
const events: Array<{ message: string; fields: unknown }> = [];
const log: PipelineLogger = { info(fields, message) {
  events.push({ message, fields }); console.log(JSON.stringify({ message, fields }));
} };
const candidates = await matchCatalogItems(
  job.roomType, job.styleId ?? "earthy-modern", 500, log,
);
const catalogFacts = candidates.map(designDirectorCatalogFacts);
assert.deepStrictEqual(catalogFacts, baseline.eligibleCatalogCandidates);
const exemplars = await loadPrincipleExtractionExemplars(workspaceRoot);
assert.deepStrictEqual(exemplars.images.map((image) => image.imageNumber), [2, 3, 4]);
const storage = new (await import("../lib/objectStorage.js")).ObjectStorageService();
const sourceImageUrl = await storage.getSignedDownloadUrl(job.sourceStorageKey, 3600);

const experimentGuidance = `
V2 EXPERIMENT 7 — TONAL BALANCE + ATMOSPHERIC DESIGN REASONING

This is a controlled planning experiment only. Generate exactly one new
DesignDirectorPlan named Plan F. Do not modify production V2, the schema,
catalog truth, validation, Shop the Look, architecture rules, model, settings,
source room, catalog snapshot, or references. Do not validate, correct, compile,
or render.

Preserve principle-first reasoning. Images 2–4 are design-quality exemplars with
zero source-room, object, category, catalog, layout, camera, or architecture
authority. Internally extract approximately 3–5 transferable compositional
principles as relationships, never object prescriptions.

TONAL BALANCE AND MATERIAL COUNTERBALANCE
Earthy Modern does not mean maximizing brown, walnut, espresso, tobacco, beige,
or other earth-colored materials. Evaluate the source room's existing tonal
weight before selecting new materials, and treat dominant existing materials as
part of the finished palette. When substantial dark or medium-dark wood already
exists, do not automatically repeat it across new casegoods, tables, seating
frames, and accessories. Consider counterbalancing with lighter or quieter tones
and materials such as warm cream, flax, parchment, oatmeal, mushroom, putty,
soft taupe, pale or medium natural wood, honed light stone, plaster-like texture,
woven natural fiber, muted upholstery, ceramic, and restrained aged or dark
metal. These are examples, not requirements or a checklist. Dark brown,
espresso, walnut, charcoal, and black remain valid when they intentionally
improve hierarchy, grounding, or contrast. Seek tonal range, not repetition.

CONTEMPORARY RATHER THAN AGED
Make the room current, relaxed, residential, and sophisticated—not rustic,
traditional executive-office, heavy transitional, farmhouse, or generically
brown. Favor clean softened silhouettes, tactile materials, quiet irregularity,
organic form, and contemporary proportion. Evaluate the combined effect of wood
tone, silhouette, leg style, upholstery, casegood mass, metal finish, and
accessory finish so individually reasonable traditional cues do not accumulate
into an older-looking room.

SOFT LUMINOUS ATMOSPHERE
Lighting direction is part of the design concept, not merely fixture selection.
Use the exemplars only for relationships such as soft natural daylight, warm
interior glow, gentle dimensional shadow, restrained highlights, warm-neutral
whites, tactile materials, and gradual light-to-shadow transitions. Avoid flat
uniform exposure, harsh contrast, cool gray ambient light, clinical brightness,
and isolated orange pools. Keep the result softly illuminated, naturally warm,
realistic, and photographic without inventing windows or lighting infrastructure.

WHOLE-ROOM AESTHETIC CHECK
Before returning Plan F, mentally view all proposed materials and furnishings
together. Ensure tonal range, intentional dark materials, contemporary combined
silhouettes and finishes, a soft whole-room atmosphere, and the character of a
North + Neighbor residential interior that happens to function as an office.
Do not solve lightness through sparseness, all-white furniture, beige minimalism,
lost residential layering, removed guest seating, removed organic forms, or lost
contrast. Preserve richness, softness, depth, and collected character.

Catalog products remain commercial opportunities, not the whole vocabulary. Do
not reject a valid product merely because it is dark. Supporting non-shoppable
design may counterbalance selected dark products.

Plan E is comparison evidence only, not an instruction:
${JSON.stringify(planEReport.planE)}

Compare Plan F directly with Plan E across overall tonal balance, perceived dark
mass, repeated dark wood, light-to-dark relationships, silhouettes,
contemporary-versus-traditional character, softness, freshness, material variety,
warmth without brown dominance, residential character, spatial layering,
richness, clutter risk, lighting concept, atmosphere, and catalog integration.
Identify every major dark material in Plan F, its compositional purpose, and its
counterbalance without calculating a quota.
`;

const eligibleIds = candidates.flatMap((candidate) => candidate.id ? [candidate.id] : []);
const comparisonDimensions = [
  "overallTonalBalance", "perceivedDarkVisualMass", "darkBrownWoodRepetition",
  "lightToDarkRelationships", "furnitureSilhouette", "contemporaryVsTraditional",
  "softness", "visualFreshness", "materialVariety", "warmthWithoutBrownDominance",
  "residentialCharacter", "spatialLayering", "richness", "clutterRisk",
  "lightingConcept", "wholeRoomAtmosphere", "catalogIntegration",
] as const;
const responseSchema = {
  type: "object", additionalProperties: false,
  required: ["extractedPrinciples", "planF", "comparison", "majorDarkMaterials", "explicitAnswers"],
  properties: {
    extractedPrinciples: { type: "array", minItems: 3, maxItems: 5, items: { type: "string" } },
    planF: buildDesignDirectorPlanJsonSchema(eligibleIds),
    comparison: {
      type: "object", additionalProperties: false, required: [...comparisonDimensions],
      properties: Object.fromEntries(comparisonDimensions.map((key) => [key, { type: "string" }])),
    },
    majorDarkMaterials: {
      type: "array", minItems: 1, maxItems: 12,
      items: {
        type: "object", additionalProperties: false,
        required: ["material", "compositionalPurpose", "counterbalance"],
        properties: {
          material: { type: "string" },
          compositionalPurpose: { type: "string" },
          counterbalance: { type: "string" },
        },
      },
    },
    explicitAnswers: {
      type: "object", additionalProperties: false,
      required: [
        "materiallyLighterAndMoreCurrent", "avoidsBrownCollection",
        "retainsDepthWarmthRichness", "functionsAsOffice",
        "softerWarmerWholeRoomLighting", "remainingTraditionalPull",
        "moreLikelyToApproachExemplarQuality",
      ],
      properties: Object.fromEntries([
        "materiallyLighterAndMoreCurrent", "avoidsBrownCollection",
        "retainsDepthWarmthRichness", "functionsAsOffice",
        "softerWarmerWholeRoomLighting", "remainingTraditionalPull",
        "moreLikelyToApproachExemplarQuality",
      ].map((key) => [key, { type: "string" }])),
    },
  },
};

const providerInput = {
  sourceImageUrl,
  roomAnalysis: job.roomAnalysis as RoomAnalysis,
  roomType: job.roomType,
  customerRequest: "Create the strongest finished North + Neighbor home office.",
  moodId: job.moodId,
  eligibleCatalogCandidates: candidates as CatalogPromptItem[],
};
const referenceManifest: unknown[] = [{
  imageNumber: 1, kind: "original-room", role: "authoritative-original-room",
  exactPath: job.sourceStorageKey, authority: "sole-source-room-authority",
}, ...exemplars.manifest];
const userContent: unknown[] = [
  { type: "text", text: "IMAGE 1 is the authoritative original room and sole source-room, camera, crop, perspective, and architecture authority." },
  { type: "image_url", image_url: { url: sourceImageUrl, detail: "high" } },
];
for (const exemplar of exemplars.images) {
  userContent.push({ type: "text", text: `IMAGE ${exemplar.imageNumber} is a design-quality exemplar with no source-room, object, category, catalog, camera, layout, or architecture authority.` });
  userContent.push({ type: "image_url", image_url: { url: exemplar.dataUrl, detail: "high" } });
}
let imageNumber = 5;
for (const candidate of candidates) {
  const imageUrl = candidate.primaryReferenceImage?.url ?? candidate.imageUrls?.[0];
  if (!candidate.id || !imageUrl) continue;
  userContent.push({ type: "text", text: `IMAGE ${imageNumber} is catalog candidate product identity only: productId=${candidate.id}; name=${candidate.name}; category=${candidate.category}.` });
  userContent.push({ type: "image_url", image_url: { url: imageUrl, detail: "high" } });
  referenceManifest.push({
    imageNumber, kind: "catalog-candidate", role: "catalog-candidate-reference",
    productId: candidate.id, label: candidate.name, authority: "product-identity-only",
  });
  imageNumber += 1;
}
userContent.push({ type: "text", text: "Generate exactly one original Plan F and return the strict Experiment 7 JSON envelope only." });

const startedAt = new Date().toISOString();
const lockBasis = JSON.stringify({
  experiment: "v2-experiment-7-tonal-balance-atmosphere",
  sourceJobId: OFFICE_JOB_ID,
  baselineSha256: sha256(baselineBytes),
  planESha256: sha256(planEBytes),
  experiment6Sha256: sha256(experiment6Bytes),
  exemplarHashes: exemplars.manifest.map((item) => item.sha256),
});
const experimentKey = sha256(lockBasis);
const lockPath = resolveWorkspacePath(`reports/.locks/v2-experiment-7-${experimentKey}.lock.json`);
await fs.mkdir(path.dirname(lockPath), { recursive: true });
await fs.writeFile(lockPath, `${JSON.stringify({
  experiment: "v2-experiment-7-tonal-balance-atmosphere",
  designDirectorCallReservedAt: startedAt,
  maximumDesignDirectorCalls: 1,
  correctionAuthorized: false,
  deterministicValidationAuthorized: false,
  rendererCompilationAuthorized: false,
  imageGenerationAuthorized: false,
}, null, 2)}\n`, { flag: "wx" });

const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
assert.ok(token && baseUrl, "Managed Design Director provider is not configured");
const systemPrompt = [
  buildDesignDirectorV2Prompt(providerInput),
  experimentGuidance,
  "Return an object with extractedPrinciples, planF, comparison, majorDarkMaterials, and explicitAnswers. planF must use exactly the existing DesignDirectorPlan schema.",
].join("\n");
const callStarted = Date.now();
const response = await fetch(`${baseUrl!.replace(/\/$/, "")}/chat/completions`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    model: OPENAI_DESIGN_DIRECTOR_V2_MODEL,
    messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userContent }],
    response_format: { type: "json_schema", json_schema: { name: "design_director_v2_experiment_7", strict: true, schema: responseSchema } },
    max_completion_tokens: 8_000,
  }),
  signal: AbortSignal.timeout(180_000),
});
if (!response.ok) throw new Error(`Experiment 7 provider unavailable (${response.status}): ${(await response.text()).slice(0, 2000)}`);
const raw = responseText(await response.json()).replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
const parsed = JSON.parse(raw) as {
  extractedPrinciples: string[];
  planF: unknown;
  comparison: Record<(typeof comparisonDimensions)[number], string>;
  majorDarkMaterials: Array<{ material: string; compositionalPurpose: string; counterbalance: string }>;
  explicitAnswers: Record<string, string>;
};
// Schema/type parsing only; deterministic plan validation is deliberately not invoked.
const planF = validateDesignDirectorPlan(parsed.planF, eligibleIds);
const latencyMs = Date.now() - callStarted;
const runId = `${startedAt.replace(/[:.]/g, "-")}-${OFFICE_JOB_ID.slice(0, 8)}-${experimentKey.slice(0, 12)}`;
const reportPath = `reports/v2-experiment-7-tonal-balance-plan-f-${runId}.json`;
const report = {
  experiment: "v2-experiment-7-tonal-balance-atmosphere",
  pipelineVersion: "v2",
  sourceJobId: OFFICE_JOB_ID,
  sourceInputs: {
    baselineReport: { path: BASELINE_REPORT, sha256: sha256(baselineBytes) },
    immutablePlanEReport: { path: PLAN_E_REPORT, sha256: sha256(planEBytes), planSha256: sha256(JSON.stringify(planEReport.planE)) },
    experiment6Report: { path: EXPERIMENT_6_REPORT, sha256: sha256(experiment6Bytes) },
    catalogCandidateCount: catalogFacts.length,
    catalogSnapshotRegenerated: false,
    roomAnalysisReloadedFromExactJob: true,
  },
  provider: `openai/${OPENAI_DESIGN_DIRECTOR_V2_MODEL}`,
  modelSettings: { maxCompletionTokens: 8_000, timeoutMs: 180_000 },
  designDirectorCallCount: 1,
  designDirectorLatencyMs: latencyMs,
  exactMultimodalReferenceManifest: referenceManifest,
  experimentalGuidance: experimentGuidance,
  extractedTransferablePrinciples: parsed.extractedPrinciples,
  exactPlanF: planF,
  supportingDesign: planF.supportingDesign,
  catalogSelections: planF.catalogSelections,
  materialDirection: planF.materialDirection,
  lightingDirection: planF.lightingDirection,
  wholeRoomAssessment: planF.wholeRoomAssessment,
  planFvsPlanEComparison: parsed.comparison,
  majorDarkMaterials: parsed.majorDarkMaterials,
  explicitAnswers: parsed.explicitAnswers,
  controls: {
    designDirectorCalls: 1, correctionCalls: 0, deterministicValidationCalls: 0,
    compilerCalls: 0, imageCalls: 0, stoppedBeforeDeterministicValidation: true,
    stoppedBeforeCompilation: true, stoppedBeforeRendering: true,
    productionV2Modified: false, schemaModified: false,
  },
  events,
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.writeFile(resolveWorkspacePath(reportPath), serialized, { flag: "wx" });
await Promise.all([reportPath, lockPath].map((value) => fs.chmod(resolveWorkspacePath(value), 0o444)));
console.log(JSON.stringify({
  event: "v2_experiment_7_plan_f_complete",
  reportPath, reportSha256: sha256(serialized), planFSha256: sha256(JSON.stringify(planF)),
  callCount: 1, latencyMs, correctionInvoked: false, deterministicValidationInvoked: false,
  compilerInvoked: false, imageGenerationInvoked: false,
  explicitAnswers: parsed.explicitAnswers,
}));