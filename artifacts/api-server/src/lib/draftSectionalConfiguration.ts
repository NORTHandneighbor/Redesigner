import type { V2RendererCatalogCandidate } from "./designDirectorRendererV2.js";

/** Draft-only policy: frozen attempts without this version retain their old evidence. */
export const DRAFT_SECTIONAL_POLICY = "catalog-rigid-assembly-v1" as const;
export const DRAFT_CONFIGURATION_WORD_LIMIT = 450;
export const CUSTOMER_CHANGE_PROMPT_WORD_LIMIT = 850;
export const RADLEY_REFERENCE_ID = "78195134-5e0b-415c-bd1e-162e22838420";

export function catalogConfigurationGuidance(product: V2RendererCatalogCandidate): string[] {
  if (product.configurationVariant) {
    const { configurationVariant, ...base } = product;
    return [...catalogConfigurationGuidance(base), `Keep the customer's selected configuration/variant exactly: ${configurationVariant}. Do not substitute a different size, color or arrangement.`];
  }
  if (product.id === RADLEY_REFERENCE_ID) return [
    "Radley front view: left chaise, two middle seats, corner and backed right return. Rotate the complete assembly; do not mirror or rearrange it, or add a second chaise.",
    "From behind, the catalog-left chaise reads image-right. Keep the product's proportions, arms and connections unchanged.",
  ];
  if (/\b(sectional|sofa|couch|chaise|modular)\b/i.test(`${product.name} ${product.category}`))
    return ["Keep this product's exact catalog configuration, proportions, arms and chaise orientation. Rotate it as one assembly; do not mirror or rearrange it."];
  return [];
}
export function draftSectionalInstructions(products: V2RendererCatalogCandidate[]): string[] {
  return products.flatMap((product, index) => {
    const variant = product.configurationVariant
      ? [`Image ${index + 2}: Keep the customer-selected configuration/variant exactly: ${product.configurationVariant}. Do not substitute another size, color or configuration.`] : [];
    const radley = product.id === RADLEY_REFERENCE_ID;
    if (!radley && !/\b(?:sectionals?|sofas?|couches?|chaise|modular|seating)\b/i.test(`${product.name} ${product.category}`))
      return variant;
    const generic = `Image ${index + 2}: For sectionals, preserve exact module count/order/connections, relative proportions, arms and chaise orientation. Rotate the whole assembled sectional only; never mirror, rearrange modules or convert a backed return into another chaise.`;
    return [...variant, radley
      ? `${generic} Radley catalog front-view order: left chaise, two middle seats, corner, backed right return. Rotate the complete assembly to face the focal wall. In rear view, catalog-left chaise appears image-right, not image-left. If rear-view Image 1 has the window on image-right, keep that chaise near it.`
      : generic];
  });
}