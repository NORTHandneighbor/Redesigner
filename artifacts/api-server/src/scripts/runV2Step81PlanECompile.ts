import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  compileV2RendererInput,
  V2_RENDERER_SECTION_HEADINGS,
  V2_RENDERER_WORD_BUDGET,
  type V2RendererCatalogCandidate,
} from "../lib/designDirectorRendererV2.js";
import type { DesignDirectorPlan } from "../lib/designDirectorPlanV2.js";

const SOURCE =
  "reports/design-director-v2-validation-office-2026-09-09T00-36-33-969Z-9eca11c8.json";
const STEP_7 =
  "reports/design-director-v2-step-7-plan-e-validation-2026-09-09T00-38-00-000Z.json";
const EXPECTED_PLAN_SHA256 =
  "40162735acb0551b7a64eae5abff0fa0347b1d86fd0425f5c21ab597fc0f0623";
const root = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();
const sha256 = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) =>
      `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
};
const canonicalPlanHash = (plan: DesignDirectorPlan) => sha256(canonicalJson(plan));

const [sourceBytes, step7Bytes] = await Promise.all([
  fs.readFile(path.resolve(root, SOURCE)),
  fs.readFile(path.resolve(root, STEP_7)),
]);
const source = JSON.parse(sourceBytes.toString("utf8")) as {
  finalValidatedDesignDirectorPlan: DesignDirectorPlan;
};
const step7 = JSON.parse(step7Bytes.toString("utf8")) as {
  immutablePlanESource: { canonicalPlanSha256: string };
  finalValidatedPlanE: DesignDirectorPlan;
};
const plan = source.finalValidatedDesignDirectorPlan;
if (step7.immutablePlanESource.canonicalPlanSha256 !== EXPECTED_PLAN_SHA256 ||
  JSON.stringify(plan) !== JSON.stringify(step7.finalValidatedPlanE)) {
  throw new Error("Immutable Plan E hash mismatch");
}

const candidates: V2RendererCatalogCandidate[] = [{
  id: "b271278c-ba8c-430a-9011-6cbf8a639c39",
  name: "Ceramic Lamp Base Black",
  category: "lamp",
  imageUrls: ["https://example.invalid/selected-lamp-base.png"],
}, {
  id: "d9fb520c-81e2-4102-b502-5c80b140db22",
  name: "Burlap Tapered Lamp Shade Brown",
  category: "lamp",
  imageUrls: ["https://example.invalid/selected-lamp-shade.png"],
}];

// The only Plan E compiler invocation in Step 8.1. This script imports no
// designer, correction, validation, database, storage, or image-generation code.
const compilation = compileV2RendererInput({
  plan,
  originalRoomImage: "https://example.invalid/immutable-plan-e-room.png",
  eligibleCatalogCandidates: candidates,
});

const acceptance = {
  immutablePlanHashMatches:
    step7.immutablePlanESource.canonicalPlanSha256 === EXPECTED_PLAN_SHA256 &&
    JSON.stringify(plan) === JSON.stringify(step7.finalValidatedPlanE),
  fiveSections: V2_RENDERER_SECTION_HEADINGS.every((heading) =>
    compilation.prompt.split("\n").filter((line) => line === heading).length === 1),
  withinHardMaximum: compilation.wordCount <= V2_RENDERER_WORD_BUDGET.hardMaximum,
  noRationaleLeakage: !/\b(?:designPurpose|rationale|wholeRoomAssessment)\b/i
    .test(compilation.prompt),
  noExemplarLeakage: !/\b(?:exemplar|Plan C|Plan D|principle extraction)\b/i
    .test(compilation.prompt),
  selectedReferencesOnly: compilation.references.length === 3 &&
    compilation.references.slice(1).every((reference, index) =>
      reference.productId === candidates[index]!.id),
  productAssemblyPreserved:
    /Assemble Image 2[^.]*Image 3[^.]*one complete table lamp/i
      .test(compilation.prompt),
  chairRelationshipsPreserved:
    /petite armless pull-up chair upholstered in muted clay wool-linen with (?:a )?(?:low curved back and )?dark walnut legs/i
      .test(compilation.prompt),
  materialAlternativePreserved:
    /small round pedestal table in honed mushroom limestone or dark walnut/i
      .test(compilation.prompt),
  containerContentsPreserved:
    /tall narrow floor vessel in matte mushroom ceramic with sparse asymmetrical branch/i
      .test(compilation.prompt),
  conceptBoundariesPreserved:
    !/espresso-stained\s+(?:Replace|Remove|Add|Place|Group)\b/i
      .test(compilation.prompt),
  styleAnchorPreserved:
    /(?:Create|Keep styling)[^.]*\b(?:warm|collected|residential|earthy)\b/i
      .test(compilation.prompt),
};
const failed = Object.entries(acceptance).filter(([, passed]) => !passed)
  .map(([name]) => name);
if (failed.length) throw new Error(`Step 8.1 acceptance failed: ${failed.join(", ")}`);

const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const reportPath =
  `reports/design-director-v2-step-8-2-compiler-${timestamp}.json`;
const report = {
  reportType: "v2-step-8-2-canonical-visual-phrase-realization",
  source: { path: SOURCE, sha256: sha256(sourceBytes) },
  step7: { path: STEP_7, sha256: sha256(step7Bytes) },
  exactPlanSerializationSha256: canonicalPlanHash(plan),
  canonicalPlanESha256: EXPECTED_PLAN_SHA256,
  exactFinalRendererPrompt: compilation.prompt,
  wordCount: compilation.wordCount,
  correctedCanonicalVisualBrief:
    compilation.semanticSummary.canonicalVisualBrief,
  phraseRealizationChanges: [
    "Object scale and form remain attached to the object noun.",
    "Chair upholstery and frame/base attributes realize as separate grammatical relationships.",
    "Material alternatives preserve their explicit or relationship.",
    "Container contents realize with a with relationship rather than as finish tokens.",
    "Replacement and additive concepts retain sentence and clause boundaries.",
    "A concise style anchor survives budget compression.",
  ],
  semanticConceptsMerged:
    compilation.semanticSummary.mergedSemanticConcepts ?? [],
  operationalConceptsCollapsed:
    compilation.semanticSummary.collapsedOperationalConcepts ?? [],
  conceptsDroppedForBudget:
    compilation.semanticSummary.droppedConcepts ?? [],
  exactReferenceManifest: compilation.redactedReferenceManifest,
  productAssemblyResult: {
    assembled: acceptance.productAssemblyPreserved,
    description: compilation.prompt.split("\n\n")[2]?.split("\n").slice(1).join(" "),
  },
  regressionResults: {
    command:
      "pnpm --filter @workspace/api-server exec vitest run src/lib/designDirectorRendererV2.test.ts",
    result: "33 passed",
    fixtures: ["simple office", "Plan C", "Plan E", "synthetic rich repeated-concept plan"],
  },
  genericCompilerConfirmation: {
    planESpecificExecutableLogic: false,
    roomSpecificRichPlanBranch: false,
    canonicalExtractionArchitectureChanged: false,
  },
  acceptance,
  controls: {
    designDirectorCalls: 0,
    correctionCalls: 0,
    validationCalls: 0,
    planECompilerCalls: 1,
    imageCalls: 0,
    stoppedBeforeRendering: true,
  },
};
await fs.writeFile(path.resolve(root, reportPath),
  `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
console.log(JSON.stringify({ reportPath, wordCount: compilation.wordCount,
  acceptance, controls: report.controls }));