/**
 * Hand-written API functions that are not auto-generated.
 * These follow the same patterns as the generated api.ts client.
 */

import { customFetch } from "./custom-fetch";
import type { HomeImageVariant } from "./generated/api.schemas";

export interface RestyleHomeImageRequest {
  /** Which design concept key is being restyled ('concept1' | 'concept2'). */
  imageKey: string;
  /** Human-readable style label used to guide the AI prompt (e.g. 'Warm Minimal'). */
  styleLabel?: string;
  /** Optional label stored on the resulting variant record. */
  label?: string;
}

/**
 * Trigger an AI restyle of a home image on the server.
 * The server calls Replicate, uploads the result to object storage,
 * creates a variant record, and returns it.
 *
 * This call is long-running (30–90 s) — show a progress indicator while awaiting.
 */
export async function restyleHomeImage(
  parentId: string,
  body: RestyleHomeImageRequest,
  options?: RequestInit,
): Promise<HomeImageVariant> {
  return customFetch<HomeImageVariant>(`/api/home-images/${parentId}/restyle`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...options,
  });
}
