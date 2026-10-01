/**
 * Hand-written API functions that are not auto-generated.
 * These follow the same patterns as the generated api.ts client.
 */

import { customFetch } from "./custom-fetch";
import type {
  CatalogReferenceWarning,
  HomeImageVariant,
  ImageRestyleInputPipelineVersion,
  RestyleJobStatusResult,
} from "./generated/api.schemas";

export interface RestyleHomeImageRequest {
  /** Which design concept key is being restyled ('concept1' | 'concept2'). */
  imageKey: string;
  /** Human-readable style label used to guide the AI prompt (e.g. 'Warm Minimal'). */
  styleLabel?: string;
  /** Canonical style id matching the server's style catalog (e.g. 'warm-minimal'). */
  styleId?: string;
  /** Room type slug (e.g. 'living-room', 'bedroom') so the prompt reflects the actual room. */
  roomType?: string;
  /** Optional label stored on the resulting variant record. */
  label?: string;
  /** Optional room measurements (feet) so generated furniture is realistically scaled. */
  dimensions?: {
    widthFt?: number;
    lengthFt?: number;
    ceilingHeightFt?: number;
    doorWidthIn?: number;
    windowWidthIn?: number;
    closetOpeningWidthIn?: number;
  };
  /** Optional lighting mood ('light-timeless' | 'warm-collected' | 'moody-cozy'). Defaults to warm-collected. */
  moodId?: string;
  requestId?: string;
  /** Pipeline to use for the redesign. New designs should use v2-fresh. */
  pipelineVersion?: ImageRestyleInputPipelineVersion;
  /** Exact catalog IDs to exclude before safe room planning. */
  excludedProductIds?: string[];
  /** Use the existing deterministic smaller furnishing plan. */
  reduceProductSet?: boolean;
}

/**
 * A durable restyle completed unsuccessfully. Keep warning and planning data
 * from the status response available to UI callers instead of reducing it to
 * an untyped generic Error.
 */
export class RestyleHomeImageError extends Error {
  readonly jobStatus: RestyleJobStatusResult["status"];
  readonly catalogWarnings: CatalogReferenceWarning[];
  readonly planningError: RestyleJobStatusResult["planningError"];
  readonly data: RestyleJobStatusResult;

  constructor(data: RestyleJobStatusResult) {
    super(data.error ?? "Redesign failed");
    this.name = "RestyleHomeImageError";
    this.data = data;
    this.jobStatus = data.status;
    this.catalogWarnings = data.catalogWarnings ?? data.result?.catalogWarnings ?? [];
    this.planningError = data.planningError;
  }
}

/**
 * Trigger an AI restyle of a home image on the server.
 * The server calls Replicate, uploads the result to object storage,
 * creates a variant record, and returns it.
 *
 * This call is long-running (~1–3 min: structural segmentation + inpainting,
 * plus rate-limit retries) — show a progress indicator while awaiting.
 */
export async function restyleHomeImage(
  parentId: string,
  body: RestyleHomeImageRequest,
  options?: RequestInit,
): Promise<HomeImageVariant> {
  const response = await customFetch<HomeImageVariant | {
    jobId: string;
    jobToken: string;
    status: "queued" | "running";
    pipelineVersion?: ImageRestyleInputPipelineVersion;
    parentId: string;
  }>(`/api/home-images/${parentId}/restyle`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...options,
  });
  if (!("jobId" in response)) return response;
  for (let attempt = 0; attempt < 60; attempt++) {
    const status = await customFetch<RestyleJobStatusResult>(
      "/api/image-gen/restyle-status",
      {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: response.jobId, jobToken: response.jobToken }),
      ...options,
      },
    );
    if (status.status === "failed") throw new RestyleHomeImageError(status);
    if (status.status === "completed") {
      const variant = await customFetch<HomeImageVariant>(`/api/home-images/${parentId}/restyle-materialize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: response.jobId, jobToken: response.jobToken }),
        ...options,
      });
      const catalogWarnings = status.catalogWarnings ?? status.result?.catalogWarnings ?? variant.catalogWarnings;
      return catalogWarnings === undefined ? variant : { ...variant, catalogWarnings };
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("Redesign timed out while waiting for completion");
}

export interface VariantOrderResponse {
  variantIds: string[];
}

/**
 * Persist the display order for the variants of a home image.
 * variantIds is an ordered array of variant UUIDs (as stored on the server).
 */
export async function setHomeImageVariantOrder(
  parentId: string,
  variantIds: string[],
  options?: RequestInit,
): Promise<void> {
  await customFetch<void>(`/api/home-images/${parentId}/variant-order`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ variantIds }),
    ...options,
  });
}

/**
 * Ask the server to resend the verification email for a pending email change.
 * Returns 204 on success. Throws if there is no pending change or sending fails.
 */
export async function resendEmailVerification(options?: RequestInit): Promise<void> {
  await customFetch<void>("/api/auth/me/resend-email-verification", {
    method: "POST",
    ...options,
  });
}

/**
 * Fetch the saved display order for a home image's variants.
 * Returns an ordered array of variant UUIDs, or an empty array if none is saved.
 */
export async function getHomeImageVariantOrder(
  parentId: string,
  options?: RequestInit,
): Promise<string[]> {
  const result = await customFetch<VariantOrderResponse>(
    `/api/home-images/${parentId}/variant-order`,
    { method: "GET", ...options },
  );
  return result.variantIds;
}
