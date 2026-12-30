import type { AppDraftDependencies, DraftState } from "./appDraftService.js";
import type { SavedSelection } from "./appCustomerSelection.js";
import { checkReferenceCapacity } from "./referenceCapacity.js";
import { validateSavedReplacementRoles } from "./customerReplacementPlanning.js";
import { correctedRoomAnalysis } from "./homeownerObjectCorrections.js";
import type { PhotoAwareLayoutProposal } from "./roomLayoutPlan.js";
import { MAX_PRODUCT_REFERENCES } from "./openaiImage.js";
import { customerProductFitsRoom, isCoffeeTableProduct } from "@workspace/catalog-browser";
import { confirmedRoomWalls, confirmedRoomWindows, isWallMountedProduct, isWindowTreatmentProduct } from "./customerArchitectureFit.js";

const json = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + "\n");

const needsPlacement = (intent: string, action?: string) =>
  action === "review" || /customer review required|Placement conflict/i.test(intent);

function automaticPlacement(productName: string, roomType?: string) {
  const room = roomType?.replace(/-/g, " ") ?? "room";
  return `Place ${productName} in the open area of this ${room}. Keep the camera, windows, doors, walls, and ceiling unchanged.`;
}

function asAutomaticAdd<T extends PhotoAwareLayoutProposal["items"][number]>(
  item: T, roomType?: string,
): T {
  return {
    ...item,
    action: "add" as const,
    replacementCandidateId: null,
    placementIntent: automaticPlacement(item.productName, roomType),
    fit: { status: "unverified" as const, explanation: "Placement was chosen automatically for this redesign." },
    warnings: item.warnings.includes("This piece was placed automatically because the customer path has no layout review step.")
      ? item.warnings
      : [...item.warnings, "This piece was placed automatically because the customer path has no layout review step."],
  };
}

/** Turn studio review conflicts into automatic placements the renderer can follow. */
export function resolveCustomerAutoLayout(state: DraftState): DraftState {
  const proposal = state.proposal;
  if (!state.customerAutoFlow || !proposal || proposal.mode !== "photo-aware") return state;
  const duplicateIds = new Set(proposal.conflicts
    .filter(conflict => conflict.code === "duplicate-replacement")
    .flatMap(conflict => conflict.productIds.slice(1)));
  const items = proposal.items.map(item => {
    if (!needsPlacement(item.placementIntent, item.action) && item.fit.status !== "conflict" && !duplicateIds.has(item.productId))
      return item;
    return asAutomaticAdd(item, state.roomType);
  });
  const conflicts = proposal.conflicts.map(conflict => conflict.blocking
    ? { ...conflict, blocking: false, message: `${conflict.message} Placed automatically for the customer redesign.` }
    : conflict);
  return { ...state, proposal: { ...proposal, items, conflicts } as PhotoAwareLayoutProposal };
}

function keepProducts(saved: SavedSelection, state: DraftState, productIds: Set<string>) {
  const products = saved.products.filter(product => productIds.has(product.candidate.id));
  const proposal = state.proposal?.mode === "photo-aware" ? {
    ...state.proposal,
    items: state.proposal.items.filter(item => productIds.has(item.productId)),
    conflicts: state.proposal.conflicts
      .map(conflict => ({ ...conflict, productIds: conflict.productIds.filter(id => productIds.has(id)) }))
      .filter(conflict => conflict.productIds.length > 0),
  } : state.proposal;
  return {
    saved: { ...saved, products },
    state: {
      ...state,
      products: state.products.filter(product => product.productId && productIds.has(product.productId)),
      proposal,
      referenceCapacity: checkReferenceCapacity(products.map(product => ({
        productId: product.candidate.id,
        required: product.references.length,
        available: product.references.filter(reference => reference.sha256).length,
      }))),
    },
  };
}

/** Customer redesigns cannot open the studio conflict screen, so settle every prepare blocker here. */
export async function settleCustomerAutoPreparation(
  d: AppDraftDependencies, state: DraftState, saved: SavedSelection,
): Promise<{ state: DraftState; saved: SavedSelection }> {
  if (!state.customerAutoFlow) return { state, saved };
  let nextState = resolveCustomerAutoLayout(state);
  let nextSaved = saved;

  const roomType = state.roomType ?? saved.roomType;
  const analysis = nextState.roomAnalysis ? correctedRoomAnalysis(nextState.roomAnalysis, nextState.objectCorrections) : undefined;
  const windows = confirmedRoomWindows(analysis);
  const walls = confirmedRoomWalls(analysis);
  const architectureSafe = nextSaved.products.filter(product => {
    if (isWindowTreatmentProduct(product.candidate) && windows.length === 0) return false;
    if (isWallMountedProduct(product.candidate) && walls.length === 0) return false;
    return true;
  });
  if (architectureSafe.length && architectureSafe.length !== nextSaved.products.length) {
    const kept = keepProducts(nextSaved, nextState, new Set(architectureSafe.map(product => product.candidate.id)));
    nextSaved = kept.saved;
    nextState = kept.state;
    if (!architectureSafe.some(product => isWindowTreatmentProduct(product.candidate))) {
      nextSaved = { ...nextSaved, changeCategories: nextSaved.changeCategories?.filter(category => category !== "window-treatments") };
      nextState = { ...nextState, changeCategories: nextState.changeCategories?.filter(category => category !== "window-treatments") };
    }
  }
  const fittedToRoom = nextSaved.products.filter(product => customerProductFitsRoom(product.candidate, roomType));
  const roomSafe: typeof fittedToRoom = [];
  for (const product of fittedToRoom) {
    if (isCoffeeTableProduct(product.candidate) && roomSafe.some(item => isCoffeeTableProduct(item.candidate))) continue;
    roomSafe.push(product);
  }
  if (roomSafe.length && roomSafe.length !== nextSaved.products.length) {
    const kept = keepProducts(nextSaved, nextState, new Set(roomSafe.map(product => product.candidate.id)));
    nextSaved = kept.saved;
    nextState = kept.state;
  }

  const usable = nextSaved.products.filter(product =>
    product.references.length > 0 && product.references.every(reference => reference.sha256));
  if (usable.length && usable.length !== nextSaved.products.length) {
    const kept = keepProducts(nextSaved, nextState, new Set(usable.map(product => product.candidate.id)));
    nextSaved = kept.saved;
    nextState = kept.state;
  }

  const fitted: typeof nextSaved.products = [];
  let references = 0;
  for (const product of nextSaved.products) {
    if (references + product.references.length > MAX_PRODUCT_REFERENCES) continue;
    fitted.push(product);
    references += product.references.length;
  }
  if (fitted.length && fitted.length !== nextSaved.products.length) {
    const kept = keepProducts(nextSaved, nextState, new Set(fitted.map(product => product.candidate.id)));
    nextSaved = kept.saved;
    nextState = kept.state;
  }

  if (nextState.roomAnalysis && nextState.proposal) {
    try {
      validateSavedReplacementRoles(
        correctedRoomAnalysis(nextState.roomAnalysis, nextState.objectCorrections).observations,
        nextSaved.products.map(product => ({ ...product.candidate, placementPreference: product.preference })),
        nextState.proposal,
        nextSaved.changeCategories,
        nextSaved.keepCategories,
      );
    } catch {
      const proposal = nextState.proposal;
      if (proposal.mode === "photo-aware") {
        nextState = {
          ...nextState,
          proposal: {
            ...proposal,
            items: proposal.items.map(item => item.action === "replace" ? asAutomaticAdd(item, nextState.roomType) : item),
          },
        };
      }
    }
  }

  nextState = resolveCustomerAutoLayout(nextState);
  await d.write(state.id, "customer-selection.json", json(nextSaved), false);
  await d.write(state.id, "state.json", json(nextState), false);
  return { state: nextState, saved: nextSaved };
}
