import { afterEach, describe, expect, it, vi } from "vitest";
import {
  durableDraftHash, validateDurableDraftInput, validateDraftProviderReceipt,
  validateDurableDraftObservation, validateDurableDraftOutput,
  type DurableDraftProvider, type DurableDraftObservation, type DurableDraftOutput, type FrozenDurableDraftInput,
} from "./durableDraftProvider.js";
const bytes = Buffer.from("synthetic-input");
const identity = { draftId: "10000000-0000-4000-8000-000000000001",
  attemptId: "30000000-0000-4000-8000-000000000001",
  operation: "initial-render" as const, inputSha256: durableDraftHash(bytes) };
const receipt = { provider: "replicate" as const, requestId: "mock-id-1" };
const output = { artifactName: "draft.png", bytes, sha256: durableDraftHash(bytes) };
const provider: DurableDraftProvider = {
  name: "replicate", mode: "resumable", submit: vi.fn(), poll: vi.fn(),
};
afterEach(() => { vi.unstubAllGlobals(); });
describe("normalized provider contracts — no concrete provider", () => {
  it("binds frozen bytes to the exact room, attempt, operation and hash", () => {
    validateDurableDraftInput({ identity, bytes }, identity);
    for (const changed of [{ ...identity, attemptId: identity.draftId },
      { ...identity, operation: "room-analysis" as const }, { ...identity, inputSha256: "a".repeat(64) }]) {
      expect(() => validateDurableDraftInput({ identity: changed, bytes }, identity)).toThrow("identity mismatch");
    }
    expect(() => validateDurableDraftInput({ identity, bytes: Buffer.from("changed") }, identity)).toThrow("hash mismatch");
  });
  it("rejects coercible inputs and unexpected payload fields", () => {
    expect(() => validateDurableDraftInput({ identity, bytes: "synthetic-input" } as unknown as FrozenDurableDraftInput,
      identity)).toThrow("must be bytes");
    expect(() => validateDurableDraftInput({ identity, bytes, token: "not-persisted" } as FrozenDurableDraftInput,
      identity)).toThrow("Unexpected evidence");
  });
  it.each(["running", "failed", "canceled", "unknown"] as const)("accepts normalized %s with the original ID", status => {
    validateDurableDraftObservation({ status, receipt }, provider, receipt);
  });
  it("accepts asynchronous success and synchronous output without a recovery handle", () => {
    validateDurableDraftObservation({ status: "succeeded", receipt, output }, provider, receipt);
    validateDurableDraftObservation({ status: "succeeded", output },
      { name: "managed-openai", mode: "synchronous", submit: vi.fn() });
    validateDurableDraftObservation({ status: "unknown" }, provider, receipt);
  });
  it("rejects a different provider, prediction, or missing resumable ID", () => {
    expect(() => validateDraftProviderReceipt(receipt, "managed-openai")).toThrow("Provider mismatch");
    expect(() => validateDurableDraftObservation({ status: "running", receipt: { ...receipt, requestId: "other" } },
      provider, receipt)).toThrow("identity changed");
    expect(() => validateDurableDraftObservation({ status: "succeeded", output }, provider)).toThrow("requires a provider ID");
    expect(() => validateDurableDraftObservation({ status: "running", receipt },
      { name: "replicate", mode: "synchronous", submit: vi.fn() })).toThrow("cannot be resumed");
  });
  it.each(["../draft.png", "draft..png", "/objects/drafts/x.png"])("rejects unsafe artifact %s", artifactName => {
    expect(() => validateDurableDraftOutput({ ...output, artifactName })).toThrow("artifact name");
  });
  it("rejects malformed receipts, invalid states, corrupt output and secret-bearing fields", () => {
    expect(() => validateDraftProviderReceipt({ ...receipt, requestId: "https://signed.invalid/?token=x" })).toThrow();
    expect(() => validateDraftProviderReceipt({ ...receipt, token: "x" } as typeof receipt)).toThrow();
    expect(() => validateDurableDraftObservation({ status: "queued" } as unknown as DurableDraftObservation, provider))
      .toThrow("Invalid provider status");
    expect(() => validateDurableDraftOutput({ ...output, bytes: Buffer.from("corrupt") })).toThrow("hash mismatch");
    expect(() => validateDurableDraftOutput({ ...output, bytes: Buffer.alloc(0) })).toThrow("Invalid artifact bytes");
    expect(() => validateDurableDraftOutput({ ...output, extra: "x" } as DurableDraftOutput)).toThrow();
  });
  it("performs validation without any provider or network activity", () => {
    const fetch = vi.fn(() => { throw new Error("Network forbidden"); }); vi.stubGlobal("fetch", fetch);
    validateDurableDraftObservation({ status: "succeeded", output, receipt }, provider);
    expect(fetch).not.toHaveBeenCalled(); expect(provider.submit).not.toHaveBeenCalled();
  });
});
