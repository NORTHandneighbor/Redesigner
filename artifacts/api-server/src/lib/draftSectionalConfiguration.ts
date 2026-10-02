import type { V2RendererCatalogCandidate } from "./designDirectorRendererV2.js";

/** Draft-only policy: frozen attempts without this version retain their old evidence. */
export const DRAFT_SECTIONAL_POLICY = "catalog-rigid-assembly-v1" as const;
export const DRAFT_CONFIGURATION_WORD_LIMIT = 450;
export const RADLEY_REFERENCE_ID = "78195134-5e0b-415c-bd1e-162e22838420";

export function draftSectionalInstructions(products: V2RendererCatalogCandidate[]): string[] {
  return products.flatMap((product, index) => {
    const radley = product.id === RADLEY_REFERENCE_ID;
    if (!radley && !/\b(?:sectionals?|sofas?|couches?|chaise|modular|seating)\b/i.test(`${product.name} ${product.category}`))
      return [];
    const generic = `Image ${index + 2}: For sectionals, preserve exact module count/order/connections, relative proportions, arms and chaise orientation. Rotate the whole assembled sectional only; never mirror, rearrange modules or convert a backed return into another chaise.`;
    return [radley
      ? `${generic} Radley catalog front-view order: left chaise, two middle seats, corner, backed right return. Rotate the complete assembly to face the focal wall. In rear view, catalog-left chaise appears image-right, not image-left. If rear-view Image 1 has the window on image-right, keep that chaise near it.`
      : generic];
  });
}