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
