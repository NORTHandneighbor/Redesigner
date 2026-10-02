import { validateDesignDirectorPlan } from "./designDirectorPlanV2.js";
import type { V2RendererCatalogCandidate } from "./designDirectorRendererV2.js";

/** User-authored intent only. No inferred geometry, planner or fit/approval verdict. */
export function buildAppDraftPlan(
  roomType: string, direction: string,
  products: Array<{ candidate: V2RendererCatalogCandidate & { id: string }; placementIntent: string }>,
) {
  const plan = {
    roomType, designIntent: direction,
    functionalRequirements: ["Keep circulation clear; dimensions and product fit are unverified."],
    transformationLevel: "substantial",
    catalogSelections: products.map(p => ({
      productId: p.candidate.id, role: p.candidate.category,
      placementIntent: p.placementIntent,
      designPurpose: `Use the exact selected ${p.candidate.name}; user-directed draft, not fit verified.`,
    })),
    catalogDecisions: products.map(p => ({
      productId: p.candidate.id, decision: "selected", rationale: "Explicitly selected by the user.",
    })),
    supportingDesign: [], exactExistingObjectsToKeep: [], redesignExisting: [],
    designMoves: products.map((p, i) => ({
      instruction: p.placementIntent, priority: i === 0 ? "primary" : "supporting",
    })), materialDirection: "Use the selected catalog finishes; keep all fixed finishes unchanged.",
    lightingDirection: "Keep the original room lighting and fixed lighting hardware.",
    stylingDirection: "Only selected catalog products; no additional invented furnishings or accessories.",
    negativeDirection: "No architecture, camera, fixed-finish or product substitutions.",
    wholeRoomAssessment: {
      status: "resolved", rationale: "User-authored instructions assembled; not a visual or physical-fit assessment.",
      compositionAssessment: "Unverified draft intent only. Review required; no design approval.",
    },
  };
  return validateDesignDirectorPlan(plan, products.map(p => p.candidate.id));
}