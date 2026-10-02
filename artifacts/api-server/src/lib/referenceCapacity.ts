import { MAX_PRODUCT_REFERENCES } from "./openaiImage.js";

export interface ReferenceCapacity {
  required: number;
  supported: number;
  withinCapacity: boolean;
  missingProductIds: string[];
  message: string;
}
export function checkReferenceCapacity(
  products: Array<{ productId: string; required: number; available: number }>,
): ReferenceCapacity {
  const required = products.reduce((n, p) => n + p.required, 0);
  const missingProductIds = products.filter(p => p.available < p.required).map(p => p.productId);
  const withinCapacity = required <= MAX_PRODUCT_REFERENCES && missingProductIds.length === 0;
  return {
    required, supported: MAX_PRODUCT_REFERENCES, withinCapacity, missingProductIds,
    message: missingProductIds.length
      ? "Your selection is saved. Some required product photos are unavailable; no product has been removed."
      : required > MAX_PRODUCT_REFERENCES
      ? `Your selection is saved, but an image needs ${required} product photos and the current supported limit is ${MAX_PRODUCT_REFERENCES}. No selected product or photo has been removed.`
      : "All required product photos fit the current image-request capacity. Visual fidelity is not yet verified.",
  };
}