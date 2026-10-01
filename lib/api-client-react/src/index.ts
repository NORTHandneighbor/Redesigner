// Orval's split mode emits flat files into src/generated.
export * from "./generated/api";
export * from "./generated/api.schemas";
export { setBaseUrl,
  getBaseUrl, setAuthTokenGetter } from "./custom-fetch";
export type { AuthTokenGetter } from "./custom-fetch";
export { restyleHomeImage, RestyleHomeImageError, setHomeImageVariantOrder, getHomeImageVariantOrder, resendEmailVerification } from "./manual";
export type { RestyleHomeImageRequest, VariantOrderResponse } from "./manual";
