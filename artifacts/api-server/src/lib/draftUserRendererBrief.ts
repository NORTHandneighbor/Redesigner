import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import type { V2RendererCatalogCandidate } from "./designDirectorRendererV2.js";

export const DRAFT_USER_BRIEF_POLICY = "full-user-intent-v1" as const;

/** Explicit app drafts only: never summarize or truncate user-authored instructions. */
export function draftUserRendererBodies(
  plan: DesignDirectorPlan, products: V2RendererCatalogCandidate[], sectionalLocks: string[],
): string[] {
  return [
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
}