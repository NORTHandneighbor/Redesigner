import { describe, expect, it, vi, afterEach } from "vitest";
import {
  createDurableDraftJob, durableDraftJobId, transitionDurableDraftJob, validateDurableDraftJob,
  type DurableDraftIdentity, type DurableDraftJob, type DurableDraftAction,
} from "./durableDraftJob.js";

const owner = "20000000-0000-4000-8000-000000000001";
const other = "20000000-0000-4000-8000-000000000002";
const identity: DurableDraftIdentity = {
  draftId: "10000000-0000-4000-8000-000000000001",
  attemptId: "30000000-0000-4000-8000-000000000001",
  operation: "initial-render", inputSha256: "a".repeat(64),
};
const receipt = { provider: "replicate" as const, requestId: "mock-prediction-1" };
const output = { artifactName: "draft.png", sha256: "b".repeat(64) };
const pending = () => createDurableDraftJob(identity, 100);
const acquired = () => transitionDurableDraftJob(pending(), { type: "acquire", ownerId: owner, ttlMs: 100 }, 110);
const lease = (job: DurableDraftJob) => ({ ownerId: job.lease!.ownerId, epoch: job.lease!.epoch });
const submitting = () => {
  const job = acquired();
  return transitionDurableDraftJob(job, { type: "begin-submission", lease: lease(job) }, 120);
};
const submitted = () => {
  const job = submitting();
  return transitionDurableDraftJob(job, { type: "provider-accepted", lease: lease(job), receipt }, 130);
};
afterEach(() => { vi.unstubAllGlobals(); });

describe("dormant durable draft journal policy", () => {
  it("uses stable attempt identity but binds the immutable input separately", () => {
    expect(durableDraftJobId(identity)).toBe(pending().id);
    expect(durableDraftJobId({ ...identity, inputSha256: "c".repeat(64) })).toBe(pending().id);
    expect(durableDraftJobId({ ...identity, operation: "room-analysis" })).not.toBe(pending().id);
    expect(durableDraftJobId({ ...identity, attemptId: other })).not.toBe(pending().id);
  });
  it.each(["room-analysis", "initial-render", "revision-render"] as const)(
    "starts %s without a provider, worker or billing action", operation => {
      expect(createDurableDraftJob({ ...identity, operation }, 100)).toMatchObject({
        state: "pending", lease: null, provider: null, result: null,
      });
    },
  );
  it("does not mutate input records or require a network provider", () => {
    const fetch = vi.fn(() => { throw new Error("No provider calls"); });
    vi.stubGlobal("fetch", fetch);
    const current = Object.freeze(pending());
    const next = transitionDurableDraftJob(current, { type: "acquire", ownerId: owner, ttlMs: 100 }, 110);
    next.identity.inputSha256 = "c".repeat(64);
    expect(current.identity.inputSha256).toBe(identity.inputSha256);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects competing acquisition while the existing lease is live", () => {
    expect(() => transitionDurableDraftJob(acquired(), { type: "acquire", ownerId: other, ttlMs: 100 }, 150))
      .toThrow("Lease is held");
  });
  it("renews a live lease without shortening it and rejects expiry", () => {
    const current = acquired();
    expect(transitionDurableDraftJob(current, { type: "renew", lease: lease(current), ttlMs: 10 }, 150)
      .lease?.expiresAt).toBe(210);
    expect(() => transitionDurableDraftJob(current, { type: "renew", lease: lease(current), ttlMs: 100 }, 210))
      .toThrow("Lease expired");
  });
  it("recovers a never-submitted lease with a larger fence, rejecting the old worker", () => {
    const old = acquired();
    const next = transitionDurableDraftJob(old, { type: "acquire", ownerId: other, ttlMs: 100 }, 210);
    expect(next.state).toBe("leased"); expect(next.leaseEpoch).toBe(2);
    expect(() => transitionDurableDraftJob(next, { type: "begin-submission", lease: lease(old) }, 220))
      .toThrow("Stale worker");
  });
  it("does not mistake expired submission ownership for permission to submit again", () => {
    const next = transitionDurableDraftJob(submitting(), { type: "acquire", ownerId: other, ttlMs: 100 }, 210);
    expect(next).toMatchObject({ state: "unknown", failureCode: "outcome-unknown", provider: null });
    expect(() => transitionDurableDraftJob(next, { type: "begin-submission", lease: lease(next) }, 220))
      .toThrow("must not be resubmitted");
    expect(() => transitionDurableDraftJob(next, { type: "fail-before-submit", lease: lease(next) }, 220))
      .toThrow("not a preflight failure");
  });
  it("retains the exact provider receipt after a takeover, without authorizing another POST", () => {
    const next = transitionDurableDraftJob(submitted(), { type: "acquire", ownerId: other, ttlMs: 100 }, 210);
    expect(next).toMatchObject({ state: "submitted", provider: receipt });
    expect(() => transitionDurableDraftJob(next, { type: "begin-submission", lease: lease(next) }, 220)).toThrow();
    expect(() => transitionDurableDraftJob(next, {
      type: "provider-accepted", lease: lease(next), receipt: { ...receipt, requestId: "different" },
    }, 220)).toThrow("Provider identity is immutable");
  });
  it("allows receipt reconciliation of an unknown outcome without a new submission", () => {
    const next = transitionDurableDraftJob(submitting(), { type: "unknown", lease: lease(submitting()) }, 130);
    const resolved = transitionDurableDraftJob(next, { type: "provider-accepted", lease: lease(next), receipt }, 140);
    expect(resolved.state).toBe("submitted");
  });
  it("makes completed output and terminal failures immutable", () => {
    const current = submitted();
    const done = transitionDurableDraftJob(current, { type: "complete", lease: lease(current), receipt: output }, 140);
    const failed = transitionDurableDraftJob(current, { type: "provider-failed", lease: lease(current), status: "failed" }, 140);
    for (const terminal of [done, failed]) {
      expect(terminal.lease).toBeNull();
      expect(() => transitionDurableDraftJob(terminal, { type: "acquire", ownerId: other, ttlMs: 100 }, 150))
        .toThrow("Terminal journal is immutable");
      expect(() => transitionDurableDraftJob(terminal, { type: "complete", lease: lease(current), receipt: output }, 150))
        .toThrow("Terminal journal is immutable");
    }
    expect(done.result).toEqual(output);
  });
  it("allows synchronous analysis completion but requires a submission boundary", () => {
    const job = submitting();
    expect(transitionDurableDraftJob(job, { type: "complete", lease: lease(job),
      receipt: { artifactName: "room-analysis-1.json", sha256: output.sha256 } }, 130).state).toBe("completed");
    expect(() => transitionDurableDraftJob(acquired(), { type: "complete", lease: lease(acquired()), receipt: output }, 130))
      .toThrow("No submission");
  });
  it("releases pre-submission work safely but keeps ambiguous submissions unknown", () => {
    for (const [job, state] of [[acquired(), "pending"], [submitting(), "unknown"], [submitted(), "submitted"]] as const) {
      const released = transitionDurableDraftJob(job, { type: "release", lease: lease(job) }, 140);
      expect(released.state).toBe(state); expect(released.lease).toBeNull();
    }
  });
  it("does not label an unknown provider outcome as a confirmed failure", () => {
    const job = submitting();
    expect(() => transitionDurableDraftJob(job, { type: "provider-failed", lease: lease(job), status: "failed" }, 130))
      .toThrow("Known provider receipt required");
  });
  it.each([0, -1, 300_001, 1.5, NaN])("rejects invalid lease TTL %s", ttlMs => {
    expect(() => transitionDurableDraftJob(pending(), { type: "acquire", ownerId: owner, ttlMs }, 110)).toThrow();
  });
  it("rejects malformed journals, extra payloads, traversal and backwards time", () => {
    expect(() => validateDurableDraftJob({ ...pending(), version: 2 } as unknown as DurableDraftJob)).toThrow();
    expect(() => validateDurableDraftJob({ ...pending(), sourceToken: "must-not-be-stored" } as DurableDraftJob)).toThrow();
    expect(() => transitionDurableDraftJob(acquired(), { type: "renew", lease: lease(acquired()), ttlMs: 100 }, 100))
      .toThrow("Clock moved backwards");
    expect(() => transitionDurableDraftJob(submitted(), { type: "complete", lease: lease(submitted()),
      receipt: { ...output, artifactName: "../draft.png" } }, 140)).toThrow("Invalid result artifact");
    expect(() => transitionDurableDraftJob(submitted(), {
      type: "not-a-real-action", lease: lease(submitted()),
    } as unknown as DurableDraftAction, 140)).toThrow("Unknown journal action");
  });
});
