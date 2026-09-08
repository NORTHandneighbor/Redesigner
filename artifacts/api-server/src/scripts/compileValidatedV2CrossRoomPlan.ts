import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { catalogItems, db, restyleJobsTable } from "@workspace/db";
import { ObjectStorageService } from "../lib/objectStorage.js";
import type { DesignDirectorPlan } from "../lib/designDirectorPlanV2.js";
import {
  compileV2RendererInput,
  V2RendererPromptBudgetError,
  V2_RENDERER_SECTION_HEADINGS,
  V2_RENDERER_WORD_BUDGET,
  type V2RendererCompilation,
  type V2RendererCatalogCandidate,
} from "../lib/designDirectorRendererV2.js";

const STEP_4_REPORT =
  "reports/design-director-v2-step-4-1-revalidation-2026-09-08T22-27-28-091Z-9eca11c8-1de65c58050e.json";
const OFFICE_JOB_ID = "9eca11c8-d339-4de6-afc0-5aa260df06c0";
const SELECTED_IDS = [
  "b271278c-ba8c-430a-9011-6cbf8a639c39",
  "d9fb520c-81e2-4102-b502-5c80b140db22",
];
const CHANDELIER_ID = "f6b4bdc6-b8e8-412a-8f8e-65b583d16066";
const workspaceRoot = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();
const resolveWorkspacePath = (filePath: string) =>
  path.isAbsolute(filePath) ? filePath : path.resolve(workspaceRoot, filePath);
const sha256 = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const wordCount = (text: string) =>
  text.trim().split(/\s+/).filter(Boolean).length;

type Step4Report = {
  sourceJobId: string;
  sourceExperiment3Report: {
    path: string;
    sha256: string;
  };
  exactCorrectedPlan: {
    sha256: string;
    modifiedForRerun: boolean;
    plan: DesignDirectorPlan;
  };
  completeFinalValidationResult: {
    status: string;
  };
  selectedCatalogIds: string[];
  controls: {
    designDirectorCallCount: number;
    correctionCallCount: number;
    catalogCandidatesRegenerated: boolean;
    rendererCompilerInvoked: boolean;
    imageGenerationInvoked: boolean;
  };
};

type PlanCReport = {
  sourceJobId: string;
  eligibleCatalogCandidates: Array<{
    productId: string;
    name: string;
    category: string;
    productSubcategory: string | null;
    hasReferenceImage: boolean;
  }>;
};

const step4Bytes = await fs.readFile(resolveWorkspacePath(STEP_4_REPORT));
const step4 = JSON.parse(step4Bytes.toString("utf8")) as Step4Report;
if (
  step4.sourceJobId !== OFFICE_JOB_ID ||
  step4.completeFinalValidationResult.status !== "valid" ||
  step4.exactCorrectedPlan.modifiedForRerun ||
  step4.controls.designDirectorCallCount !== 0 ||
  step4.controls.correctionCallCount !== 0 ||
  step4.controls.catalogCandidatesRegenerated ||
  step4.controls.rendererCompilerInvoked ||
  step4.controls.imageGenerationInvoked
) {
  throw new Error("Step 4.1 must be the unchanged valid zero-call acceptance artifact");
}
const correctedPlanJson = JSON.stringify(step4.exactCorrectedPlan.plan);
if (sha256(correctedPlanJson) !== step4.exactCorrectedPlan.sha256) {
  throw new Error("Step 4.1 corrected Plan C hash mismatch");
}
if (
  step4.selectedCatalogIds.length !== SELECTED_IDS.length ||
  step4.selectedCatalogIds.some((id, index) => id !== SELECTED_IDS[index])
) {
  throw new Error("Step 4.1 selected catalog IDs drifted");
}

const planCBytes = await fs.readFile(
  resolveWorkspacePath(
    "reports/design-director-v2-cross-room-office-2026-09-08T21-54-50-809Z-9eca11c8-032448eb5d87.raw.json",
  ),
);
const planC = JSON.parse(planCBytes.toString("utf8")) as PlanCReport;
if (planC.sourceJobId !== OFFICE_JOB_ID) {
  throw new Error("Immutable Plan C source job mismatch");
}
const candidateFacts = planC.eligibleCatalogCandidates;
const remainingIds = new Set(
  candidateFacts
    .map((candidate) => candidate.productId)
    .filter((id) => id !== CHANDELIER_ID),
);
const selectedRows = await db.select().from(catalogItems)
  .where(inArray(catalogItems.id, SELECTED_IDS));
if (selectedRows.length !== SELECTED_IDS.length) {
  throw new Error("Both selected catalog records are required");
}
const selectedRowsById = new Map(selectedRows.map((row) => [row.id, row]));
const storage = new ObjectStorageService();
const selectedReferences = new Map<string, string>();
for (const productId of SELECTED_IDS) {
  const row = selectedRowsById.get(productId);
  if (!row) throw new Error(`Missing selected catalog record ${productId}`);
  const reference = row.imageStorageKey
    ? await storage.getSignedDownloadUrl(row.imageStorageKey, 3600)
    : row.externalImageUrl;
  if (!reference) {
    throw new Error(`Selected catalog record has no reference image ${productId}`);
  }
  selectedReferences.set(productId, reference);
}

const candidates: V2RendererCatalogCandidate[] = candidateFacts
  .filter((candidate) => remainingIds.has(candidate.productId))
  .map((candidate) => {
    const row = selectedRowsById.get(candidate.productId);
    const reference = selectedReferences.get(candidate.productId);
    return {
      id: candidate.productId,
      name: row?.name ?? candidate.name,
      category: row?.category ?? candidate.category,
      ...(reference ? { imageUrls: [reference] } : {}),
    };
  });
const [job] = await db.select().from(restyleJobsTable)
  .where(eq(restyleJobsTable.id, OFFICE_JOB_ID))
  .limit(1);
if (!job || job.roomType !== "home-office") {
  throw new Error("Persisted source office job is required");
}
const sourceImageUrl = await storage.getSignedDownloadUrl(
  job.sourceStorageKey,
  3600,
).catch(() => undefined);
if (!sourceImageUrl) {
  throw new Error("The persisted source room reference could not be resolved");
}

let compilerFailure: {
  name: string;
  message: string;
  hardMaximum: number;
} | null = null;
let compilation: V2RendererCompilation;
try {
  compilation = compileV2RendererInput({
    plan: step4.exactCorrectedPlan.plan,
    originalRoomImage: sourceImageUrl,
    eligibleCatalogCandidates: candidates,
  });
} catch (error) {
  if (!(error instanceof V2RendererPromptBudgetError)) throw error;
  compilerFailure = {
    name: error.name,
    message: error.message,
    hardMaximum: V2_RENDERER_WORD_BUDGET.hardMaximum,
  };
  const references: V2RendererCompilation["references"] = [{
    imageNumber: 1,
    kind: "original-room",
    source: sourceImageUrl,
    label: "Original room authority",
  }, ...SELECTED_IDS.map((productId, index) => {
    const candidate = candidates.find((item) => item.id === productId);
    const source = selectedReferences.get(productId);
    if (!candidate || !source) {
      throw new Error(`Missing frozen selected reference ${productId}`);
    }
    return {
      imageNumber: index + 2,
      kind: "selected-catalog-product" as const,
      source,
      productId,
      label: candidate.name,
    };
  })];
  compilation = {
    prompt: error.draftPrompt,
    wordCount: error.wordCount,
    references,
    redactedReferenceManifest: references.map(
      ({ imageNumber, kind, label }) => ({ imageNumber, kind, label }),
    ),
    semanticSummary: {
      includedMajorVisualTransformations: [],
      omittedOperationalDetails: [],
      compressionSteps: [],
    },
  };
}
const prompt = compilation.prompt;
const promptWordCount = wordCount(prompt);
const promptHeadings = prompt.split("\n").filter((line) =>
  (V2_RENDERER_SECTION_HEADINGS as readonly string[]).includes(line),
);
const selectedReferenceIds = compilation.references.flatMap((reference) =>
  reference.productId ? [reference.productId] : []);
const rejectedNamesPresent = candidateFacts
  .filter((candidate) => !SELECTED_IDS.includes(candidate.productId))
  .map((candidate) => candidate.name)
  .filter((name) => prompt.toLowerCase().includes(name.toLowerCase()));
const forbiddenExemplarTerms = [
  "reference 02", "reference 03", "reference 04", "exemplar",
  "design-quality", "visual reference",
];
const exemplarTermsPresent = forbiddenExemplarTerms.filter((term) =>
  prompt.toLowerCase().includes(term));
const forbiddenMetadataTerms = [
  "productId", "catalogDecisions", "validation", "objective conflict",
  "evidence", "normalized", "coordinate", "schema", "RoomProgram",
];
const metadataTermsPresent = forbiddenMetadataTerms.filter((term) =>
  prompt.toLowerCase().includes(term.toLowerCase()));
const visualPriorityChecks = {
  originalRoomAuthority: /Image 1's camera, crop, perspective, room geometry, openings, ceiling and permanent architecture exactly/i.test(prompt),
  existingDeskMonitorArm: /substantial wood desk, monitor and monitor arm/i.test(prompt),
  tailoredDarkTaskChair: /(?:replace|replacing)[^.]*task chair[^.]*ergonomic/i.test(prompt) &&
    /mushroom|camel|charcoal|dark/i.test(prompt),
  compactGuestReadingVignette: /guest chair|guest vignette|reading/i.test(prompt),
  clayGuestChair: /clay|tobacco/i.test(prompt) && /guest chair|chair/i.test(prompt),
  compactPedestalTable: /round|pedestal|travertine|walnut/i.test(prompt) && /table/i.test(prompt),
  assembledSelectedLamp: /assemble Image 2.*Image 3.*one lamp/i.test(prompt),
  oliveTree: /olive tree/i.test(prompt),
  largeAbstractArtwork: /large.*abstract|abstract.*large/i.test(prompt),
  pluginDeskTaskLamp: /plug-in|task lamp/i.test(prompt),
  tealWallVisible: /teal.*(?:visible|exposed)|paneling exposed|exposed.*panel/i.test(prompt),
  openCirculation: /open.*carpet|clear.*circulation|circulation/i.test(prompt),
  restrainedTextiles: /textile|textured|wool|linen|upholstery/i.test(prompt),
  earthyModernRelationships: /Earthy Modern|tactile|clay|walnut|ceramic/i.test(prompt),
  layeredPluginLighting: /plug-in|ambient.*light|task lamp/i.test(prompt),
  residentialCharacter: /residential|collected/i.test(prompt),
};
const acceptance = {
  sourceValidationStatusValid: step4.completeFinalValidationResult.status === "valid",
  exactPlanUnchanged: sha256(correctedPlanJson) === step4.exactCorrectedPlan.sha256,
  allFiveSectionsPresent: promptHeadings.length === 5 &&
    V2_RENDERER_SECTION_HEADINGS.every((heading) =>
      promptHeadings.filter((actual) => actual === heading).length === 1),
  promptWordCountInTargetRange:
    promptWordCount >= V2_RENDERER_WORD_BUDGET.targetMinimum &&
    promptWordCount <= V2_RENDERER_WORD_BUDGET.targetMaximum,
  promptWithinHardMaximum: promptWordCount <= V2_RENDERER_WORD_BUDGET.hardMaximum,
  onlySelectedCatalogReferences:
    selectedReferenceIds.length === SELECTED_IDS.length &&
    selectedReferenceIds.every((id, index) => id === SELECTED_IDS[index]),
  rejectedProductsAbsent: rejectedNamesPresent.length === 0 &&
    !prompt.includes(CHANDELIER_ID),
  designExemplarsAbsentFromReferences:
    compilation.references.every((reference) =>
      reference.kind === "original-room" || reference.kind === "selected-catalog-product"),
  designExemplarsAbsentFromPrompt: exemplarTermsPresent.length === 0,
  supportingDesignNonShoppable:
    compilation.references.filter((reference) =>
      reference.kind === "selected-catalog-product")
      .every((reference) =>
        Boolean(reference.productId && SELECTED_IDS.includes(reference.productId))),
  metadataAbsent: metadataTermsPresent.length === 0,
  ...visualPriorityChecks,
  designDirectorCallCount: step4.controls.designDirectorCallCount === 0,
  correctionCallCount: step4.controls.correctionCallCount === 0,
  imageGenerationCallCount: step4.controls.imageGenerationInvoked === false,
  stoppedBeforeImageGeneration: true,
};
const failedChecks = Object.entries(acceptance)
  .filter(([, passed]) => passed !== true)
  .map(([name]) => name);
const runStartedAt = new Date().toISOString();
const runId = `${runStartedAt.replace(/[:.]/g, "-")}-${OFFICE_JOB_ID.slice(0, 8)}`;
const reportPath = `reports/design-director-v2-step-5-renderer-compilation-${runId}.json`;
const report = {
  reportType: "v2-step-5-renderer-compilation",
  pipelineVersion: "v2",
  acceptanceStage: "renderer_compilation_only",
  runStartedAt,
  sourceValidationReport: {
    path: STEP_4_REPORT,
    sha256: sha256(step4Bytes),
    status: step4.completeFinalValidationResult.status,
  },
  sourcePlanC: {
    path: "reports/design-director-v2-cross-room-office-2026-09-08T21-54-50-809Z-9eca11c8-032448eb5d87.raw.json",
    sha256: sha256(planCBytes),
  },
  exactCorrectedPlanSha256: step4.exactCorrectedPlan.sha256,
  compilerResult: compilerFailure
    ? "rejected_over_hard_word_maximum"
    : "compiled",
  compilerFailure,
  exactRendererPromptOutput: prompt,
  promptAcceptedByCompiler: compilerFailure === null,
  rendererPromptWordCount: promptWordCount,
  rendererSections: V2_RENDERER_SECTION_HEADINGS,
  imageReferenceManifest: compilation.redactedReferenceManifest,
  selectedCatalogIdsRepresented: selectedReferenceIds,
  rejectedProductsAbsent: rejectedNamesPresent.length === 0,
  rejectedProductNamesPresent: rejectedNamesPresent,
  chandelier: {
    productId: CHANDELIER_ID,
    appearsInPrompt: prompt.includes(CHANDELIER_ID),
    appearsInReferences: compilation.references.some((reference) =>
      reference.productId === CHANDELIER_ID),
  },
  designQualityExemplars: {
    sentToRenderer: false,
    presentInReferenceManifest: false,
    termsPresentInPrompt: exemplarTermsPresent,
  },
  supportingDesign: {
    nonShoppable: true,
    productReferences: compilation.references.filter((reference) =>
      reference.kind === "selected-catalog-product").map((reference) => reference.label),
  },
  semanticCompressionDecisions: {
    includedMajorVisualTransformations:
      compilation.semanticSummary.includedMajorVisualTransformations,
    omittedOperationalDetails: compilation.semanticSummary.omittedOperationalDetails,
    compressionSteps: compilation.semanticSummary.compressionSteps,
    intentionallyOmittedReasoning: [
      "catalog rejection rationales and rejected-product metadata",
      "validation diagnostics and quantitative-geometry uncertainty",
      "catalog IDs and schema/internal evidence terminology",
      "Design Director exemplar images and qualitative comparison reasoning",
      "cable trays, power strips, cord sleeves, and other invisible hardware",
    ],
    intentionallyMerged: compilerFailure
      ? []
      : [
          "The selected ceramic base and burlap shade are compiled as one assembled lamp while retaining two exact product references.",
        ],
    observedFailure: compilerFailure
      ? [
          "The compiler retained too many overlapping supportingDesign, redesignExisting, designMove, negativeDirection, and organization instructions.",
          "The selected base and shade were not merged as one lamp because the corrected shade role says 'textured shade' rather than the compiler's narrower 'lamp shade' role pattern.",
          "Visible implementation language still consumed prompt space, including outlet and cord-routing clauses.",
          "No raw truncation occurred; the compiler correctly failed closed instead.",
        ]
      : [],
  },
  visualPriorityChecks,
  controls: {
    designDirectorCallCount: 0,
    correctionCallCount: 0,
    rendererCompilerInvocationCountThisReport: 1,
    priorFailedHarnessCompilerInvocationCount: 1,
    totalRendererCompilerInvocationsThisTask: 2,
    imageGenerationCallCount: 0,
    rendererReferencesSentToImageModel: false,
  },
  acceptance,
  failedChecks,
  stoppedBeforeImageGeneration: true,
};
const serialized = `${JSON.stringify(report, null, 2)}\n`;
await fs.mkdir(path.dirname(resolveWorkspacePath(reportPath)), { recursive: true });
await fs.writeFile(resolveWorkspacePath(reportPath), serialized, { flag: "wx" });
await fs.chmod(resolveWorkspacePath(reportPath), 0o444);
console.log(JSON.stringify({
  event: failedChecks.length === 0
    ? "design_director_v2_step_5_renderer_compilation_complete"
    : "design_director_v2_step_5_renderer_compilation_failed",
  reportPath,
  reportSha256: sha256(serialized),
  rendererPromptWordCount: promptWordCount,
  imageReferenceManifest: compilation.redactedReferenceManifest,
  selectedCatalogIdsRepresented: selectedReferenceIds,
  failedChecks,
  controls: report.controls,
}));
if (failedChecks.length > 0) process.exitCode = 1;