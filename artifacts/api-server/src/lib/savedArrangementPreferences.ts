import type { SavedSelection } from "./appCustomerSelection.js";
import type { DraftState } from "./appDraftService.js";
import assert from "node:assert/strict";

/** The immutable initial selection stays intact. Current notes live in the
 * existing state.products.preference field, committed atomically with its plan.
 */
export function selectionWithCurrentNotes(saved: SavedSelection, state: DraftState): SavedSelection {
  const omitted = new Set(state.omittedProductIds ?? []);
  assert([...omitted].every(id => saved.products.some(p => p.candidate.id === id)), "Excluded product is not selected");
  const products = saved.products.filter(p => !omitted.has(p.candidate.id));
  assert(products.length > 0, "Keep at least one selected product in this arrangement");
  return { ...saved, products: products.map(p => {
    const current = state.products.find(x => x.productId === p.candidate.id);
    return { ...p, preference: current?.preference ?? p.preference };
  }) };
}