/** Body posted by the desktop customer page. Budget choices stay in the browser and are not sent. */
export function buildCustomerDraftRequest(input: {
  storageKey: string;
  sourceToken: string;
  roomType: string;
  changeCategories: string[];
  productIds: string[];
}) {
  return {
    customerFlow: true as const,
    storageKey: input.storageKey,
    sourceToken: input.sourceToken,
    roomType: input.roomType.trim(),
    changeCategories: input.changeCategories,
    products: input.productIds.map(productId => ({ productId })),
  };
}

/** Body posted by the studio. Keep choices never turn on the customer auto flow. */
export function buildStudioDraftRequest(input: {
  storageKey: string;
  sourceToken: string;
  roomType: string;
  keepCategories: string[];
  products: Array<{ productId: string; placementIntent?: string; productSource?: "catalog" | "customer_find" }>;
  direction?: string;
  architectureRequest?: string;
  measurements?: Record<string, unknown>;
  customerProjectId?: string;
}) {
  return {
    customerFlow: true as const,
    storageKey: input.storageKey,
    sourceToken: input.sourceToken,
    roomType: input.roomType.trim(),
    keepCategories: input.keepCategories,
    products: input.products.map(product => ({
      productId: product.productId,
      ...(product.productSource ? { productSource: product.productSource } : {}),
      ...(product.placementIntent?.trim() ? { placementIntent: product.placementIntent.trim() } : {}),
    })),
    ...(input.direction?.trim() ? { direction: input.direction.trim() } : {}),
    ...(input.architectureRequest?.trim() ? { architectureRequest: input.architectureRequest.trim() } : {}),
    ...(input.measurements && Object.keys(input.measurements).length ? { measurements: input.measurements } : {}),
    ...(input.customerProjectId ? { customerProjectId: input.customerProjectId } : {}),
  };
}
