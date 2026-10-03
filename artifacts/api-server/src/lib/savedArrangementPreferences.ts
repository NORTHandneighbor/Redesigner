import type { SavedSelection } from "./appCustomerSelection.js";
import type { DraftState } from "./appDraftService.js";

/** The immutable initial selection stays intact. Current notes live in the
 * existing state.products.preference field, committed atomically with its plan.
 */
export function selectionWithCurrentNotes(saved: SavedSelection, state: DraftState): SavedSelection {
  return { ...saved, products: saved.products.map(p => {
    const current = state.products.find(x => x.productId === p.candidate.id);
    return { ...p, preference: current?.preference ?? p.preference };
  }) };
}