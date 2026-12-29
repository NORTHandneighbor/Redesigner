import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import type { V2RendererCatalogCandidate } from "./designDirectorRendererV2.js";
import {
  NORTH_NEIGHBOR_CAMERA, NORTH_NEIGHBOR_GROUNDING, NORTH_NEIGHBOR_LIGHTING,
  NORTH_NEIGHBOR_PRODUCT_FIDELITY, NORTH_NEIGHBOR_STYLE,
} from "./northNeighborDesignerBrief.js";
import { productConfigurationNote } from "./draftSectionalConfiguration.js";

export const DRAFT_USER_BRIEF_POLICY_V1 = "full-user-intent-v1" as const;
export const DRAFT_USER_BRIEF_POLICY = "customer-change-categories-v2" as const;
export interface CustomerDesignerBriefContext {
  changeCategories: string[];
  existingItemsToKeep: string[];
  roomFacts: string[];
  architectureRequest: string;
  productPlacements: string[];
  roomRules?: string[];
}

/** Explicit app drafts only. The v1 branch is retained for already-frozen projects. */
export function draftUserRendererBodies(
  plan: DesignDirectorPlan, products: V2RendererCatalogCandidate[], sectionalLocks: string[],
  customerBrief?: CustomerDesignerBriefContext,
): string[] {
  if (!customerBrief) return [
    "Preserve camera/crop/perspective/room geometry/openings/ceiling and permanent architecture exactly. Image 1 alone controls camera pose, crop, lens perspective and fixed geometry. Keep window/door frames, arch crowns, vents, fan and ceiling-wall junctions at identical frame positions and proportions; do not reframe, zoom, raise the viewpoint or resize openings. Do not alter architecture, openings, flooring, walls, trim, or fixed finishes. Never add, remove, enlarge or move windows, doors, openings, or walls. If no window is visible, do not create one. Catalog images control products only. Remove photographed movable furnishings and decor.",
    `Room: ${plan.roomType}. User direction (subject to preservation and catalog locks): ${plan.designIntent}`,
    [
      "Use only selected references; match proportions, materials, texture, finish and construction exactly. No substitutes, unselected furnishings or decor.",
      ...products.map((p, i) =>
        `${p.name} (Image ${i + 2}): ${plan.catalogSelections[i]!.placementIntent}`),
      ...sectionalLocks,
    ].join(" "),
    "Use exact catalog finishes. Preserve fixed finishes. Keep circulation clear; fit is unverified.",
    NORTH_NEIGHBOR_LIGHTING,
  ];
  const dimensions = (p: V2RendererCatalogCandidate) => {
    const parts = [["width", p.widthIn], ["depth", p.depthIn], ["height", p.heightIn]]
      .flatMap(([name, value]) => typeof value === "number" && Number.isFinite(value) && value > 0
        ? [`${name} ${value} in`] : []);
    return parts.length ? ` Dimensions: ${parts.join(" × ")}.` : " Dimensions unrecorded; preserve Image proportions.";
  };
  return [
    [
      `Edit Image 1. ${NORTH_NEIGHBOR_CAMERA} Relight the whole scene; lighting correction is required and is not an architecture change. Keep camera position, framing, perspective, windows, doors, ceiling, wall positions, and fixed architecture unchanged. Change only items in the selected categories. Keep every other photographed item's identity, position, and scale. Do not copy the original photo's dim, flat, or color-cast lighting.`,
      customerBrief.architectureRequest
        ? `The customer's only architectural exception is: ${customerBrief.architectureRequest}. Change only that feature; preserve all other architecture.`
        : "No architectural changes are authorized.",
    ].join(" "),
    [
      `Room: ${plan.roomType}. Selected categories: ${customerBrief.changeCategories.join(", ")}.`,
      `Keep observed: ${customerBrief.existingItemsToKeep.join("; ") || "all items not named for replacement"}.`,
      ...customerBrief.roomFacts,
      `Customer Direction (verbatim, subordinate to preservation): ${plan.designIntent}`,
    ].join(" "),
    [
      `Use only these exact selected North + Neighbor catalog products; no invented, substitute, or unselected products. Supporting styling uses selected products in selected categories only. ${NORTH_NEIGHBOR_PRODUCT_FIDELITY}`,
      ...products.map((p, i) =>
        `${p.name} (Image ${i + 2}): ${customerBrief.productPlacements[i] ?? `Add this product. Customer placement note (verbatim): ${plan.catalogSelections[i]!.placementIntent}. Do not replace or remove existing items; keep each existing item's identity, position, and scale. Relight the scene.`} ${dimensions(p)} ${productConfigurationNote(p)}`),
      ...(customerBrief.roomRules ?? []),
      ...sectionalLocks,
    ].join(" "),
    `${NORTH_NEIGHBOR_STYLE} ${NORTH_NEIGHBOR_GROUNDING} Keep circulation clear; physical fit remains unverified.`,
    NORTH_NEIGHBOR_LIGHTING,
  ];
}