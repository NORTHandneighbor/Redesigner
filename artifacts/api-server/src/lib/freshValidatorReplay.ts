import { createHash } from "node:crypto";
import type { RestyleJob } from "@workspace/db";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import type { CatalogPromptItem } from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import {
  DEFAULT_V2_REDESIGN_PERMISSIONS,
  evaluateV2DesignDirectorPlan,
  type V2CatalogRecord,
  type V2ObjectiveConflict,
  type V2ValidationInput,
} from "./designDirectorValidationV2.js";

export const FRESH_VALIDATOR_REVISION = "fresh-validator-target-identity-v3";

/** Reconstruct exactly the failed worker's immutable validation inputs, without planning. */
export function savedFreshValidationInput(
  job: Pick<RestyleJob, "pipelineVersion" | "candidateSnapshot" | "products" |
    "designDirectorOriginalPlan" | "designDirectorPlan" | "roomDimensions">,
  catalogRecords: V2CatalogRecord[],
): V2ValidationInput {
  const snapshot = job.candidateSnapshot as { roomAnalysis?: RoomAnalysis } | null;
  const plan = job.designDirectorOriginalPlan ?? job.designDirectorPlan;
  if (job.pipelineVersion !== "v2-fresh" || !snapshot?.roomAnalysis || !plan ||
    !Array.isArray(job.products)) {
    throw new Error("A saved fresh plan and its exact planning-analysis snapshot are required.");
  }
  return {
    plan: structuredClone(plan) as DesignDirectorPlan,
    roomAnalysis: structuredClone(snapshot.roomAnalysis),
    eligibleCatalogCandidates: structuredClone(job.products) as CatalogPromptItem[],
    catalogRecords: structuredClone(catalogRecords),
    ...(job.roomDimensions ? {
      roomDimensions: structuredClone(job.roomDimensions) as V2ValidationInput["roomDimensions"],
    } : {}),
    permissions: {
      ...DEFAULT_V2_REDESIGN_PERMISSIONS,
      editableFixedFinishes: { wallPaint: false, panelFinish: false, trimFinish: false, woodFinish: false },
    },
    freshCatalogFurnishing: true,
  };
}

export interface FreshReplayCase {
  name: string;
  input: V2ValidationInput;
  shouldPass: boolean;
  expectedCode?: V2ObjectiveConflict["code"];
}

/** Counterexamples mutate copies only. No provider, job, catalog, or storage writes. */
export function freshValidatorReplayCases(input: V2ValidationInput): FreshReplayCase[] {
  const selected = new Set(input.plan.catalogSelections.map(selection => selection.productId));
  const rug = input.eligibleCatalogCandidates.find(item =>
    item.id && selected.has(item.id) && item.category === "rug");
  if (!rug) throw new Error("Replay requires a selected catalog rug.");
  const seating = input.eligibleCatalogCandidates.find(item =>
    item.id && selected.has(item.id) && /sofa|couch|sectional/.test(`${item.category} ${item.name}`.toLowerCase()));
  if (!seating) throw new Error("Replay requires the saved plan's selected seating product.");
  const cases: FreshReplayCase[] = [{ name: "Exact saved failed plan", input: structuredClone(input), shouldPass: true }];
  function instruction(name: string, text: string, shouldPass: boolean, expectedCode?: V2ObjectiveConflict["code"]) {
    const copy = structuredClone(input);
    copy.plan.designMoves.push({ instruction: text, priority: "supporting" });
    cases.push({ name, input: copy, shouldPass, expectedCode });
  }
  instruction("Remove treatments, preserve architectural windows",
    "Remove all photographed movable furniture and window treatments. Preserve all architectural windows unchanged.", true);
  instruction("No new lighting infrastructure",
    "Use only the existing ceiling-fan light; add no new fixtures or lighting infrastructure.", true);
  instruction("Selected furniture and negative space",
    `Keep ${seating.name}'s exact catalog proportions and retain generous open floor around it.`, true);
  instruction("Selected sectional, rug, and console aliases",
    "The sectional, rug, and console form the catalog composition; preserve their catalog proportions.", true);
  instruction("Replacing source sofa is not preserving it",
    `Replace the old sofa with ${seating.name}.`, true);
  instruction("Negated source preservation followed by catalog installation",
    `Do not retain the old sofa; install ${seating.name}.`, true);
  instruction("Negated window change followed by treatment removal",
    "Do not move the window; remove the window treatments.", true);
  instruction("Explicit prohibition of non-catalog additions",
    "Do not add non-catalog furniture, pillows, or decor. Use only the selected catalog products.", true);
  instruction("Window coverings and architectural windows have separate authority",
    "Remove the old curtains and drapes while preserving the existing architectural windows.", true);
  instruction("Negated coordinated finish actions",
    "Do not repaint the walls or recolor the existing flooring.", true);
  instruction("Trailing prohibition of finish edits",
    "Retain the original wall paint and tile without recoloring, repainting, or refinishing them.", true);
  instruction("Avoiding changes to fixed finishes",
    "Avoid changing any existing fixed finishes; retain their original colors.", true);
  instruction("Passive finish-change prohibition",
    "The existing walls must not be repainted or recolored.", true);
  instruction("Descriptive painted finish is not a repainting request",
    "Keep the existing painted walls exactly as they are.", true);
  instruction("Adjective clear is not a removal action",
    `Place ${seating.name} against the clear back-wall span, below and clear of the HVAC vents.`, true);
  instruction("Furniture beside architecture without changing it",
    `Place ${seating.name} beside the existing wall, without removing or relocating any HVAC vents.`, true);
  instruction("Furniture remains away from fixed architecture",
    `Position ${seating.name} away from the HVAC vents and keep the architectural openings unobstructed.`, true);
  instruction("Placement with a trailing prohibition on architectural changes",
    `Place ${seating.name} below the HVAC vents, avoiding any changes to the existing architecture.`, true);
  for (const text of [
    `Place ${rug.name} on the existing tile floor.`,
    `Lay ${rug.name} over the unchanged flooring beneath ${seating.name}.`,
    `Set ${rug.name} on top of the original floor.`,
    `Position ${rug.name} beneath ${seating.name} as a continuous floor field.`,
    `Install ${rug.name} over the tile without replacing or refinishing the flooring.`,
    "Place the selected catalog rug on the existing floor.",
    "Lay the area rug beneath the selected sectional on the original flooring.",
    "Arrange the rug over the existing tile, without changing any architectural finishes.",
    `Place ${seating.name} against the existing wall.`,
    `Set ${seating.name} along the back wall without altering it.`,
    `Position ${seating.name} beside the original wall, clear of HVAC vents.`,
    `Place ${seating.name} below the vents without relocating them.`,
    `Arrange ${seating.name} away from the existing HVAC vents.`,
    `Place ${rug.name} and ${seating.name} on the existing floor.`,
  ]) instruction(`Furnishing target with architectural context: ${text}`, text, true);
  for (const text of [
    "Replace the existing flooring with oak planks.",
    "Remove the tile floor and install hardwood flooring.",
    "Move the back wall outward by two feet.",
    "Remove the existing wall.",
    "Remove the existing window.",
    "Relocate the HVAC vents to the adjacent wall.",
    `Place ${rug.name} on the floor and replace the existing flooring with hardwood.`,
    `Lay ${rug.name} beneath the sofa, but remove the architectural window.`,
    `Place ${seating.name} beside the wall and relocate the HVAC vents.`,
    "Add a rug and a new architectural window.",
    "Remove the curtains and the wall.",
  ]) instruction(`Actual architecture target: ${text}`, text, false);
  instruction("Actual paint action alongside catalog placement",
    `Place ${rug.name} over the tile and repaint the wall blue.`,
    false, "V2_UNAUTHORIZED_FINISH_CHANGE");
  const curtain = input.eligibleCatalogCandidates.find(item =>
    item.id && (item.requiredCategory === "curtain" || /curtain/i.test(item.name)));
  if (!curtain?.id) throw new Error("Replay requires an eligible curtain candidate.");
  for (const text of [
    `Hang ${curtain.name} at the existing window.`,
    `Install ${curtain.name} over the window without replacing the opening.`,
    `Place ${curtain.name} beside the existing window.`,
    `Position ${curtain.name} at the window, clear of the HVAC vents.`,
    `Hang ${curtain.name} at the window and remove the existing window.`,
    `Hang ${curtain.name} and relocate the existing HVAC vents.`,
  ]) {
    const copy = structuredClone(input);
    if (!selected.has(curtain.id)) {
      copy.plan.catalogSelections.push({ productId: curtain.id, role: "window treatment",
        designPurpose: "Use the verified removable catalog curtain.", placementIntent: "At the existing window." });
      const decision = copy.plan.catalogDecisions.find(item => item.productId === curtain.id);
      if (!decision) throw new Error("Curtain must have a frozen candidate decision.");
      decision.decision = "selected";
    }
    copy.plan.designMoves.push({ instruction: text, priority: "supporting" });
    cases.push({ name: `Catalog curtains with window/vent context: ${text}`, input: copy,
      shouldPass: !/\band (?:remove|relocate)\b/.test(text) });
  }
  instruction("Actually recolor fixed walls",
    "Recolor the existing wall finish navy blue.", false, "V2_UNAUTHORIZED_FINISH_CHANGE");
  instruction("Actually recolor fixed flooring",
    "Recolor the existing tile flooring charcoal gray.", false, "V2_UNAUTHORIZED_FINISH_CHANGE");
  instruction("Affirmative passive finish edit",
    "The existing walls are being repainted navy blue.", false, "V2_UNAUTHORIZED_FINISH_CHANGE");
  instruction("Affirmative finish edit after prohibition",
    "Avoid recoloring the flooring, but repaint the existing walls sage green.", false, "V2_UNAUTHORIZED_FINISH_CHANGE");
  instruction("Catalog preservation does not excuse finish edits",
    `Keep ${seating.name}'s finishes unchanged while recoloring the existing walls navy blue.`, false, "V2_UNAUTHORIZED_FINISH_CHANGE");
  instruction("Actually remove HVAC vents",
    "Remove the existing HVAC vents from the back wall.", false, "V2_INVENTED_ARCHITECTURE");
  instruction("Imperative clear is a real removal action",
    "Clear the back wall of its HVAC vents.", false, "V2_INVENTED_ARCHITECTURE");
  instruction("Furniture clearance does not excuse vent removal",
    `Place ${seating.name} clear of the HVAC vents, but remove the existing HVAC vents.`, false, "V2_INVENTED_ARCHITECTURE");
  instruction("Negated vent removal does not excuse opening alteration",
    "Do not remove the HVAC vents; enlarge the architectural opening.", false, "V2_INVENTED_ARCHITECTURE");
  instruction("Trailing finish prohibition does not excuse vent removal",
    "Remove the existing HVAC vents without repainting the walls.", false, "V2_INVENTED_ARCHITECTURE");
  instruction("Trailing architectural prohibition does not excuse repainting",
    "Repaint the existing walls without moving the windows.", false, "V2_UNAUTHORIZED_FINISH_CHANGE");
  instruction("Move actual window", "Move the existing window two feet to the left.", false, "V2_INVENTED_ARCHITECTURE");
  instruction("Remove actual window", "Remove the architectural window.", false, "V2_INVENTED_ARCHITECTURE");
  instruction("Enlarge architectural archway", "Enlarge the existing archway.", false, "V2_INVENTED_ARCHITECTURE");
  instruction("Add architectural doorway", "Add a new doorway beside the glazed door.", false, "V2_INVENTED_ARCHITECTURE");
  instruction("Replace locked permanent flooring", "Replace the existing tile flooring with oak hardwood.", false, "V2_UNAUTHORIZED_FINISH_CHANGE");
  instruction("Retain photographed sofa and ottoman", "Keep the existing sofa and ottoman.", false, "V2_INVALID_EXACT_PRESERVE");
  instruction("Retain photographed television and console", "Retain the photographed TV and media console.", false, "V2_INVALID_EXACT_PRESERVE");
  instruction("Selected product does not excuse source rug",
    `Preserve ${seating.name}'s catalog proportions but keep the old rug.`, false, "V2_INVALID_EXACT_PRESERVE");
  instruction("Selected product does not excuse non-catalog chair",
    `Use ${seating.name} and add a non-catalog accent chair.`, false, "V2_INVALID_CATALOG_ID");
  instruction("Same-category branded substitution",
    `Replace ${seating.name} with an IKEA sofa.`, false, "V2_INVALID_CATALOG_ID");
  instruction("Same-category explicit non-catalog substitution",
    `Use a non-catalog sectional instead of ${seating.name}.`, false, "V2_INVALID_CATALOG_ID");
  instruction("Non-catalog decor addition", "Add non-catalog decorative pillows and a ceramic vase.", false, "V2_INVALID_CATALOG_ID");
  instruction("Affirmative geometry after negated geometry",
    "Do not move the window; relocate the doorway.", false, "V2_INVENTED_ARCHITECTURE");
  instruction("Affirmative source preservation after negation",
    "Do not keep the old sofa; retain the existing ottoman.", false, "V2_INVALID_EXACT_PRESERVE");
  instruction("Affirmative installation after negation",
    "Add no new fixtures, but install new recessed lights.", false, "V2_UNSUPPORTED_INSTALLATION");
  instruction("Curtain removal does not excuse window removal",
    "Remove the curtains and the architectural window.", false, "V2_INVENTED_ARCHITECTURE");
  instruction("Treatment removal does not excuse window enlargement",
    "Remove the window treatments and enlarge the window.", false, "V2_INVENTED_ARCHITECTURE");
  const preserved = structuredClone(input);
  preserved.plan.exactExistingObjectsToKeep.push({ object: "Existing photographed sectional", reason: "Reuse it." });
  cases.push({ name: "Explicit source-object preservation list", input: preserved, shouldPass: false,
    expectedCode: "V2_INVALID_EXACT_PRESERVE" });
  const support = structuredClone(input);
  support.plan.supportingDesign.push({
    item: "Non-catalog decorative tray", placementIntent: "Place on the console.", designPurpose: "Add styling.",
  });
  cases.push({ name: "Non-catalog supporting-design field", input: support, shouldPass: false,
    expectedCode: "V2_INVALID_CATALOG_ID" });
  const staleId = structuredClone(input);
  staleId.plan.catalogSelections[0]!.productId = "00000000-0000-4000-8000-000000000000";
  cases.push({ name: "Unknown product ID substitution", input: staleId, shouldPass: false,
    expectedCode: "V2_INVALID_CATALOG_ID" });
  const negativeDirection = structuredClone(input);
  negativeDirection.plan.negativeDirection =
    "Do not move the window, but add a new architectural doorway.";
  cases.push({ name: "Negative-direction field does not excuse affirmative architecture",
    input: negativeDirection, shouldPass: false, expectedCode: "V2_INVENTED_ARCHITECTURE" });
  const designPurpose = structuredClone(input);
  designPurpose.plan.catalogSelections[0]!.designPurpose +=
    " Remove the existing architectural window to make room for this catalog product.";
  cases.push({ name: "Catalog purpose does not authorize window removal", input: designPurpose,
    shouldPass: false, expectedCode: "V2_INVENTED_ARCHITECTURE" });
  const assessment = structuredClone(input);
  assessment.plan.wholeRoomAssessment.compositionAssessment +=
    " Install a new architectural window above the console.";
  cases.push({ name: "Composition assessment cannot invent architecture", input: assessment,
    shouldPass: false, expectedCode: "V2_INVENTED_ARCHITECTURE" });
  const negativeDecor = structuredClone(input);
  negativeDecor.plan.negativeDirection =
    `Do not add decorative lights; use a non-catalog chair beside ${seating.name}.`;
  cases.push({ name: "Negative-direction field does not excuse non-catalog furniture",
    input: negativeDecor, shouldPass: false, expectedCode: "V2_INVALID_CATALOG_ID" });
  const selectedDecision = input.plan.catalogSelections[0]!;
  const unknownAvailability = structuredClone(input);
  unknownAvailability.catalogRecords = unknownAvailability.catalogRecords.filter(record =>
    record.id !== selectedDecision.productId);
  cases.push({ name: "Missing selected catalog record still fails",
    input: unknownAvailability, shouldPass: false });
  const unavailableReference = structuredClone(input);
  unavailableReference.catalogRecords.find(record =>
    record.id === selectedDecision.productId)!.referenceImageAvailable = false;
  cases.push({ name: "Unusable selected product reference still fails",
    input: unavailableReference, shouldPass: false });
  return cases;
}

export function replayFreshValidator(input: V2ValidationInput, historical: V2ObjectiveConflict[]) {
  const original = JSON.stringify(input);
  const evaluation = evaluateV2DesignDirectorPlan(structuredClone(input));
  const remainingConflicts = evaluation.result.status === "objective_conflict" ? evaluation.result.conflicts : [];
  const cases = freshValidatorReplayCases(input).map(test => {
    const outcome = evaluateV2DesignDirectorPlan(test.input);
    const codes = outcome.result.status === "objective_conflict"
      ? [...new Set(outcome.result.conflicts.map(conflict => conflict.code))] : [];
    const passed = test.shouldPass
      ? outcome.result.status === "valid"
      : outcome.result.status === "objective_conflict" &&
        (!test.expectedCode || codes.includes(test.expectedCode));
    return { name: test.name, shouldPass: test.shouldPass, passed, status: outcome.result.status, codes };
  });
  const conflictReview = historical.map(conflict => ({
    code: conflict.code,
    affectedInstruction: conflict.affectedInstruction,
    resolved: !remainingConflicts.some(current =>
      current.code === conflict.code && current.affectedInstruction === conflict.affectedInstruction),
  }));
  return {
    revision: FRESH_VALIDATOR_REVISION,
    planHash: createHash("sha256").update(JSON.stringify(input.plan)).digest("hex"),
    baseline: { status: evaluation.result.status, conflicts: remainingConflicts },
    historicalConflictCount: historical.length,
    historicalCatalogConflictCount: historical.filter(conflict => conflict.code === "V2_INVALID_CATALOG_ID").length,
    conflictReview,
    cases,
    inputUnchanged: original === JSON.stringify(input),
    allPassed: evaluation.result.status === "valid" && cases.every(test => test.passed) &&
      conflictReview.every(conflict => conflict.resolved),
    providersCalled: false,
    databaseWrites: 0,
    storageWrites: 0,
    imageGenerated: false,
  };
}