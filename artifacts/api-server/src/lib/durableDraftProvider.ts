import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { DurableDraftIdentity, DraftProviderReceipt } from "./durableDraftJob.js";

export interface FrozenDurableDraftInput { identity: DurableDraftIdentity; bytes: Buffer }
export interface DurableDraftOutput { artifactName: string; sha256: string; bytes: Buffer }
export type DurableDraftObservation =
  | { status: "running"; receipt: DraftProviderReceipt }
  | { status: "succeeded"; receipt?: DraftProviderReceipt; output: DurableDraftOutput }
  | { status: "failed" | "canceled"; receipt: DraftProviderReceipt }
  | { status: "unknown"; receipt?: DraftProviderReceipt };
type ProviderName = DraftProviderReceipt["provider"];
export type DurableDraftProvider =
  | { name: ProviderName; mode: "resumable";
      submit(input: FrozenDurableDraftInput): Promise<DurableDraftObservation>;
      poll(receipt: DraftProviderReceipt): Promise<DurableDraftObservation> }
  | { name: ProviderName; mode: "synchronous";
      submit(input: FrozenDurableDraftInput): Promise<DurableDraftObservation> };

export const durableDraftHash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export function exactDraftFields(value: object, fields: string[]): void {
  assert(value && typeof value === "object", "Invalid evidence object");
  assert.deepEqual(Object.keys(value).sort(), [...fields].sort(), "Unexpected evidence fields");
}
export function validateDurableDraftInput(input: FrozenDurableDraftInput, expected: DurableDraftIdentity): void {
  exactDraftFields(input, ["identity", "bytes"]);
  assert.deepEqual(input.identity, expected, "Frozen input identity mismatch");
  assert(Buffer.isBuffer(input.bytes), "Frozen input must be bytes");
  assert.equal(durableDraftHash(input.bytes), expected.inputSha256, "Frozen input hash mismatch");
}
export function validateDraftProviderReceipt(receipt: DraftProviderReceipt, expectedName?: ProviderName): void {
  exactDraftFields(receipt, ["provider", "requestId"]);
  assert(["replicate", "managed-openai"].includes(receipt.provider), "Unsupported provider");
  if (expectedName) assert.equal(receipt.provider, expectedName, "Provider mismatch");
  assert(typeof receipt.requestId === "string" && /^[a-zA-Z0-9_-]{1,200}$/.test(receipt.requestId),
    "Invalid provider request ID");
}
export function validateDurableDraftOutput(output: DurableDraftOutput): void {
  exactDraftFields(output, ["artifactName", "sha256", "bytes"]);
  assert(typeof output.artifactName === "string" && /^[a-z0-9][a-z0-9.-]{0,199}$/.test(output.artifactName) &&
    !output.artifactName.includes(".."), "Invalid artifact name");
  assert(Buffer.isBuffer(output.bytes) && output.bytes.length > 0 && output.bytes.length <= 64 * 1024 * 1024,
    "Invalid artifact bytes");
  assert(typeof output.sha256 === "string" && /^[0-9a-f]{64}$/.test(output.sha256), "Invalid artifact hash");
  assert.equal(durableDraftHash(output.bytes), output.sha256, "Artifact hash mismatch");
}
/** Normalized contracts only. No HTTP client, provider SDK, credentials, or default adapter. */
export function validateDurableDraftObservation(
  observation: DurableDraftObservation, provider: DurableDraftProvider, expectedReceipt?: DraftProviderReceipt,
): void {
  assert(observation && typeof observation === "object", "Invalid provider observation");
  assert(["resumable", "synchronous"].includes(provider.mode), "Unsupported provider mode");
  assert(["replicate", "managed-openai"].includes(provider.name), "Unsupported provider");
  assert(["running", "succeeded", "failed", "canceled", "unknown"].includes(observation.status),
    "Invalid provider status");
  const hasReceipt = observation.receipt !== undefined;
  exactDraftFields(observation, ["status", ...(hasReceipt ? ["receipt"] : []),
    ...(observation.status === "succeeded" ? ["output"] : [])]);
  if (hasReceipt) {
    validateDraftProviderReceipt(observation.receipt!, provider.name);
    if (expectedReceipt) assert.deepEqual(observation.receipt, expectedReceipt, "Provider request identity changed");
  }
  if (expectedReceipt && observation.status !== "unknown") assert(hasReceipt, "Polling response lost its provider ID");
  if (provider.mode === "resumable" && observation.status !== "unknown")
    assert(hasReceipt, "Resumable observation requires a provider ID");
  if (["running", "failed", "canceled"].includes(observation.status)) assert(hasReceipt, "Provider ID required");
  if (provider.mode === "synchronous") assert(["succeeded", "unknown"].includes(observation.status),
    "Synchronous calls without terminal output cannot be resumed");
  if (observation.status === "succeeded") validateDurableDraftOutput(observation.output);
}
