import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import type { V2RendererCatalogCandidate } from "./designDirectorRendererV2.js";
import {
  NORTH_NEIGHBOR_GROUNDING, NORTH_NEIGHBOR_LIGHTING, NORTH_NEIGHBOR_STYLE,
} from "./northNeighborDesignerBrief.js";

export const DRAFT_USER_BRIEF_POLICY_V1 = "full-user-intent-v1" as const;
export const DRAFT_USER_BRIEF_POLICY = "customer-change-categories-v2" as const;
export interface CustomerDesignerBriefContext {
  changeCategories: string[];
  existingItemsToKeep: string[];
  roomFacts: string[];
  architectureRequest: string;
  productPlacements: string[];
}

/** Explicit app drafts only. The v1 branch is retained for already-frozen projects. */
export function draftUserRendererBodies(
  plan: DesignDirectorPlan, products: V2RendererCatalogCandidate[], sectionalLocks: string[],
  customerBrief?: CustomerDesignerBriefContext,
): string[] {
  if (!customerBrief) return [
    "Preserve camera/crop/perspective/room geometry/openings/ceiling and permanent architecture exactly. Image 1 alone controls camera pose, crop, lens perspective and fixed geometry. Keep window/door frames, arch crowns, vents, fan and ceiling-wall junctions at identical frame positions and proportions; do not reframe, zoom, raise the viewpoint or resize openings. Do not alter architecture, openings, flooring, walls, trim, or fixed finishes. Catalog images control products only. Remove photographed movable furnishings and decor.",
    `Room: ${plan.roomType}. User direction (subject to preservation and catalog locks): ${plan.designIntent}`,
    [
      "Use only selected references; match proportions, materials, texture, finish and construction exactly. No substitutes, unselected furnishings or decor.",
      ...products.map((p, i) =>
        `${p.name} (Image ${i + 2}): ${plan.catalogSelections[i]!.placementIntent}`),
      ...sectionalLocks,
    ].join(" "),
    "Use exact catalog finishes. Preserve fixed finishes. Keep circulation clear; fit is unverified.",
    "Preserve source lighting, natural illumination and fixed lighting hardware.",
  ];
  const dimensions = (p: V2RendererCatalogCandidate) => {
    const parts = [["width", p.widthIn], ["depth", p.depthIn], ["height", p.heightIn]]
      .flatMap(([name, value]) => typeof value === "number" && Number.isFinite(value) && value > 0
        ? [`${name} ${value} in`] : []);
    return parts.length ? ` Recorded catalog dimensions: ${parts.join(" × ")}.` : " Catalog dimensions are unrecorded; preserve Image proportions.";
  };
  return [
    [
      "Edit the exact room in Image 1. Keep its camera position, framing, perspective, windows, doors, ceiling, wall positions and all fixed architecture unchanged. Remove or replace only the planned movable items in the chosen change categories; do not clear the room.",
      customerBrief.architectureRequest
        ? `The customer's sole explicit architectural exception is: ${customerBrief.architectureRequest}. Change only that named feature; preserve every other architectural detail.`
        : "No architectural changes are authorized.",
      "Every photographed item outside the selected categories remains exactly as pictured, with the same identity, position, scale, and appearance.",
    ].join(" "),
    [
      `Room: ${plan.roomType}. Categories the customer chose to change: ${customerBrief.changeCategories.join(", ")}.`,
      `Keep these observed items exactly: ${customerBrief.existingItemsToKeep.join("; ") || "all existing items not explicitly assigned a selected-category replacement"}.`,
      ...customerBrief.roomFacts,
      `Customer style direction, subordinate to the room and preservation rules: ${plan.designIntent}`,
    ].join(" "),
    [
      "Add or replace products only with these exact selected North + Neighbor catalog references. No invented, substitute, or unselected products. Supporting styling may only use selected catalog products in the chosen categories.",
      ...products.map((p, i) =>
        `${p.name} (Image ${i + 2}): ${customerBrief.productPlacements[i] ?? `Use the saved placement: ${plan.catalogSelections[i]!.placementIntent}. Keep all other existing items in place.`}.${dimensions(p)}`),
      ...sectionalLocks,
    ].join(" "),
    `${NORTH_NEIGHBOR_STYLE} ${NORTH_NEIGHBOR_GROUNDING} Keep circulation clear; physical fit remains unverified.`,
    NORTH_NEIGHBOR_LIGHTING,
  ];
}