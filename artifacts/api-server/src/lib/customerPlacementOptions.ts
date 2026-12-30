import type { DraftState } from "./appDraftService.js";
import type { SavedSelection } from "./appCustomerSelection.js";
import { correctedRoomAnalysis } from "./homeownerObjectCorrections.js";
import { applyCustomerMeasurements } from "./roomAnalysisPhoto.js";
import { replacementCandidates, decideReplacement } from "./customerReplacementPlanning.js";
import { proposePhotoAwareRoomLayout } from "./roomLayoutPlan.js";
import { catalogConfigurationGuidance } from "./draftSectionalConfiguration.js";
import { selectionWithCurrentNotes } from "./savedArrangementPreferences.js";

/** Read-only UI projection. Uses existing planner checks, never a provider or storage write. */
export function withCustomerPlacementOptions(state: DraftState, original: SavedSelection): DraftState {
  if (!state.roomAnalysis || state.proposal?.mode !== "photo-aware") return state;
  const saved = selectionWithCurrentNotes(original, state);
  const analysis = correctedRoomAnalysis(state.roomAnalysis, state.objectCorrections);
  const measurements = applyCustomerMeasurements(state.roomAnalysis, state.measurements ?? {});
  const products = saved.products.map(p => ({ ...p.candidate, ...p.dimensions,
    ...state.measurements?.productDimensionsIn?.[p.candidate.id], placementPreference: p.preference,
    configurationGuidance: catalogConfigurationGuidance(p.candidate) }));
  const candidates = replacementCandidates(analysis.observations, saved.changeCategories, saved.keepCategories);
  return { ...state, proposal: { ...state.proposal, items: state.proposal.items.map(item => {
    const product = products.find(p => p.id === item.productId);
    const options = !product ? [] : candidates.filter(candidate => {
      if (!candidate.replacesObject || candidate.requiresReview) return false;
      const preference = replacementNote(candidate);
      if (preference.length > 500) return false;
      if (decideReplacement({ ...product, placementPreference: preference }, [candidate],
        analysis.observations).action !== "replace") return false;
      const trial = proposePhotoAwareRoomLayout(analysis, measurements,
        products.map(p => p.id === product.id ? { ...p, placementPreference: preference } : p),
        state.architectureRequest ?? "", saved.changeCategories);
      const placed = trial.items.find(p => p.productId === product.id);
      return placed?.action === "replace" && placed.replacementCandidateId === candidate.id &&
        placed.fit?.status !== "conflict" &&
        !trial.conflicts.some(c => c.blocking && c.productIds.includes(product.id));
    });
    return { ...item, replacementOptions: options };
  }) } };
}

export function replacementNote(candidate: { existingObjectIds: string[]; zoneId: string }) {
  return `Replace the existing furnishing ${candidate.existingObjectIds.join(", ")} in ${candidate.zoneId}. Use its existing footprint and connection.`;
}