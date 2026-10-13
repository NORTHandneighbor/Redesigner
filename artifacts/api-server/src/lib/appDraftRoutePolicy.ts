import { previewBackgroundTasksPaused, previewDiagnosticsOnly } from "./previewDiagnostics.js";

/** Production exposes customer drafts; development keeps its existing preview gate. */
export function appDraftRoutePolicy(
  env: Record<string, string | undefined> = process.env,
): { enabled: boolean; customerOnly: boolean } {
  const customerOnly = env.NODE_ENV === "production";
  return {
    enabled: customerOnly || (previewDiagnosticsOnly(env) && previewBackgroundTasksPaused(env)),
    customerOnly,
  };
}

/** Paths are relative to the /image-gen/drafts middleware mount. Fail closed. */
export function isProductionCustomerDraftRoute(method: string, path: string): boolean {
  const verb = method.toUpperCase() === "HEAD" ? "GET" : method.toUpperCase();
  const normalized = path.replace(/\/+$/, "") || "/";
  if (verb === "POST" && normalized === "/") return true;
  const id = "[0-9a-f-]{36}";
  if (verb === "GET") return [
    new RegExp(`^/${id}$`, "i"),
    new RegExp(`^/${id}/(?:resume|finds|review)$`, "i"),
    new RegExp(`^/${id}/revision-options/${id}$`, "i"),
    new RegExp(`^/${id}/assets/(?:original-room\\.png|product-(?:[2-9]|1[0-3])\\.png|draft\\.png|revision-${id}\\.png)$`, "i"),
  ].some(pattern => pattern.test(normalized));
  return verb === "POST" &&
    new RegExp(`^/${id}/(?:analyze|measurements|arrangement|prepare|execute|prepare-revision|approve|corrections|revise)$`, "i").test(normalized);
}

/**
 * The customer-selection artifact is written only by the existing customer flow.
 * Inspect it read-only, after capability validation; never infer customer origin
 * from the caller's flag or a legacy draft's status.
 */
export async function isSavedCustomerDraft(
  read: (id: string, name: string) => Promise<Buffer>,
  id: string,
): Promise<boolean> {
  try {
    const saved = JSON.parse((await read(id, "customer-selection.json")).toString());
    return saved !== null && typeof saved === "object" &&
      typeof saved.roomType === "string" && typeof saved.sourceSha256 === "string" &&
      /^[0-9a-f]{64}$/i.test(saved.sourceSha256) &&
      Array.isArray(saved.products) && saved.products.length > 0;
  } catch {
    return false;
  }
}
