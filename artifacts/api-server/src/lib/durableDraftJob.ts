import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export type DurableDraftOperation = "room-analysis" | "initial-render" | "revision-render";
export type DurableDraftState = "pending" | "leased" | "submitting" | "submitted" | "unknown" | "completed" | "failed";
export interface DurableDraftIdentity {
  draftId: string;
  attemptId: string;
  operation: DurableDraftOperation;
  inputSha256: string;
}
export interface DraftLeaseToken { ownerId: string; epoch: number }
export interface DraftLease extends DraftLeaseToken { expiresAt: number }
export interface DraftProviderReceipt { provider: "replicate" | "managed-openai"; requestId: string }
export interface DraftResultReceipt { artifactName: string; sha256: string }
export interface DurableDraftJob {
  version: 1;
  id: string;
  identity: DurableDraftIdentity;
  state: DurableDraftState;
  createdAt: number;
  updatedAt: number;
  leaseEpoch: number;
  lease: DraftLease | null;
  provider: DraftProviderReceipt | null;
  result: DraftResultReceipt | null;
  failureCode: "preflight-rejected" | "provider-failed" | "provider-canceled" | "outcome-unknown" | null;
}
export type DurableDraftAction =
  | { type: "acquire"; ownerId: string; ttlMs: number }
  | { type: "renew"; lease: DraftLeaseToken; ttlMs: number }
  | { type: "release"; lease: DraftLeaseToken }
  | { type: "begin-submission"; lease: DraftLeaseToken }
  | { type: "provider-accepted"; lease: DraftLeaseToken; receipt: DraftProviderReceipt }
  | { type: "complete"; lease: DraftLeaseToken; receipt: DraftResultReceipt }
  | { type: "fail-before-submit"; lease: DraftLeaseToken }
  | { type: "provider-failed"; lease: DraftLeaseToken; status: "failed" | "canceled" }
  | { type: "unknown"; lease: DraftLeaseToken };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hash = /^[0-9a-f]{64}$/;
const integer = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
function keys(value: object, allowed: string[]): void {
  assert.deepEqual(Object.keys(value).sort(), [...allowed].sort(), "Unexpected journal fields");
}
function identityValid(identity: DurableDraftIdentity): void {
  assert(identity && typeof identity === "object");
  keys(identity, ["draftId", "attemptId", "operation", "inputSha256"]);
  assert(uuid.test(identity.draftId) && uuid.test(identity.attemptId), "Invalid draft/attempt identity");
  assert(["room-analysis", "initial-render", "revision-render"].includes(identity.operation), "Invalid operation");
  assert(hash.test(identity.inputSha256), "Invalid immutable input hash");
}
/** The input hash is NOT part of the key: reusing an attempt with changed inputs must collide. */
export function durableDraftJobId(identity: DurableDraftIdentity): string {
  identityValid(identity);
  return createHash("sha256").update(JSON.stringify([
    "durable-draft-v1", identity.draftId, identity.operation, identity.attemptId,
  ])).digest("hex");
}
export function validateDurableDraftJob(job: DurableDraftJob): void {
  assert(job && typeof job === "object", "Invalid journal");
  keys(job, ["version", "id", "identity", "state", "createdAt", "updatedAt", "leaseEpoch",
    "lease", "provider", "result", "failureCode"]);
  assert.equal(job.version, 1, "Unsupported journal version");
  assert.equal(job.id, durableDraftJobId(job.identity), "Journal identity changed");
  assert(integer(job.createdAt) && integer(job.updatedAt) && job.updatedAt >= job.createdAt, "Invalid journal time");
  assert(integer(job.leaseEpoch), "Invalid lease epoch");
  assert(["pending", "leased", "submitting", "submitted", "unknown", "completed", "failed"].includes(job.state));
  if (job.lease !== null) {
    keys(job.lease, ["ownerId", "epoch", "expiresAt"]);
    assert(uuid.test(job.lease.ownerId) && integer(job.lease.epoch) && job.lease.epoch > 0);
    assert.equal(job.lease.epoch, job.leaseEpoch);
    assert(integer(job.lease.expiresAt) && job.lease.expiresAt > job.updatedAt, "Invalid lease expiry");
  }
  if (job.provider !== null) {
    keys(job.provider, ["provider", "requestId"]);
    assert(["replicate", "managed-openai"].includes(job.provider.provider));
    assert(typeof job.provider.requestId === "string" &&
      /^[a-zA-Z0-9_-]{1,200}$/.test(job.provider.requestId), "Invalid provider receipt");
  }
  if (job.result !== null) {
    keys(job.result, ["artifactName", "sha256"]);
    assert(typeof job.result.artifactName === "string" &&
      /^[a-z0-9][a-z0-9.-]{0,199}$/.test(job.result.artifactName) &&
      !job.result.artifactName.includes(".."), "Invalid result artifact");
    assert(hash.test(job.result.sha256), "Invalid result hash");
  }
  assert(job.failureCode === null || ["preflight-rejected", "provider-failed", "provider-canceled", "outcome-unknown"]
    .includes(job.failureCode), "Invalid failure code");
  assert((job.state === "completed") === (job.result !== null), "Completion requires a result receipt");
  if (["completed", "failed"].includes(job.state)) assert.equal(job.lease, null, "Terminal jobs cannot hold leases");
  if (job.state === "pending") assert(job.lease === null && job.provider === null && job.failureCode === null);
  if (job.state === "leased") assert(job.lease !== null && job.provider === null && job.failureCode === null);
  if (job.state === "submitting") assert(job.lease !== null && job.provider === null && job.failureCode === null);
  if (job.state === "submitted") assert(job.provider !== null && job.failureCode === null);
  if (job.state === "unknown") assert.equal(job.failureCode, "outcome-unknown");
  if (job.state === "completed") assert.equal(job.failureCode, null);
  if (job.state === "failed") assert(["preflight-rejected", "provider-failed", "provider-canceled"].includes(job.failureCode!));
}
export function createDurableDraftJob(identity: DurableDraftIdentity, now: number): DurableDraftJob {
  assert(integer(now), "Invalid time");
  const job: DurableDraftJob = {
    version: 1, id: durableDraftJobId(identity), identity: { ...identity }, state: "pending",
    createdAt: now, updatedAt: now, leaseEpoch: 0, lease: null, provider: null, result: null, failureCode: null,
  };
  validateDurableDraftJob(job);
  return job;
}
function expiry(now: number, ttl: number): number {
  assert(integer(ttl) && ttl > 0 && ttl <= 300_000, "Lease TTL must be 1–300000 ms");
  assert(integer(now + ttl), "Invalid lease expiry");
  return now + ttl;
}
/** Pure internal policy. No network, storage, provider dispatch, credit logic, or timers. */
export function transitionDurableDraftJob(
  current: DurableDraftJob, action: DurableDraftAction, now: number,
): DurableDraftJob {
  validateDurableDraftJob(current);
  assert(integer(now) && now >= current.updatedAt, "Clock moved backwards");
  assert(!["completed", "failed"].includes(current.state), "Terminal journal is immutable");
  const next = structuredClone(current);
  next.updatedAt = now;
  if (action.type === "acquire") {
    assert(uuid.test(action.ownerId), "Invalid lease owner");
    assert(current.lease === null || current.lease.expiresAt <= now, "Lease is held by another worker");
    assert(integer(current.leaseEpoch + 1), "Lease epoch exhausted");
    next.leaseEpoch++;
    next.lease = { ownerId: action.ownerId, epoch: next.leaseEpoch, expiresAt: expiry(now, action.ttlMs) };
    if (current.state === "pending" || current.state === "leased") next.state = "leased";
    // Lease expiry cannot prove whether the provider accepted the prior request.
    if (current.state === "submitting") { next.state = "unknown"; next.failureCode = "outcome-unknown"; }
  } else {
    assert(current.lease && current.lease.expiresAt > now, "Lease expired or missing");
    assert(current.lease.ownerId === action.lease.ownerId && current.lease.epoch === action.lease.epoch,
      "Stale worker lease");
    switch (action.type) {
      case "renew":
        next.lease!.expiresAt = Math.max(current.lease.expiresAt, expiry(now, action.ttlMs));
        break;
      case "release":
        next.lease = null;
        if (current.state === "leased") next.state = "pending";
        if (current.state === "submitting") { next.state = "unknown"; next.failureCode = "outcome-unknown"; }
        break;
      case "begin-submission":
        assert.equal(current.state, "leased", "An existing/uncertain submission must not be resubmitted");
        next.state = "submitting";
        break;
      case "provider-accepted":
        assert(["submitting", "submitted", "unknown"].includes(current.state), "Submission not authorized");
        if (current.provider) assert.deepEqual(action.receipt, current.provider, "Provider identity is immutable");
        next.provider = { ...action.receipt }; next.state = "submitted"; next.failureCode = null;
        break;
      case "complete":
        assert(["submitting", "submitted", "unknown"].includes(current.state), "No submission to complete");
        // Later integration must persist and verify this artifact before supplying the receipt.
        next.result = { ...action.receipt }; next.state = "completed"; next.lease = null; next.failureCode = null;
        break;
      case "fail-before-submit":
        assert.equal(current.state, "leased", "An uncertain submission is not a preflight failure");
        next.state = "failed"; next.lease = null; next.failureCode = "preflight-rejected";
        break;
      case "provider-failed":
        assert(current.provider && ["submitted", "unknown"].includes(current.state), "Known provider receipt required");
        assert(["failed", "canceled"].includes(action.status), "Provider must be terminal");
        next.state = "failed"; next.lease = null;
        next.failureCode = action.status === "failed" ? "provider-failed" : "provider-canceled";
        break;
      case "unknown":
        assert(["submitting", "submitted", "unknown"].includes(current.state), "No submission outcome to reconcile");
        next.state = "unknown"; next.failureCode = "outcome-unknown";
        break;
      default:
        assert.fail("Unknown journal action");
    }
  }
  validateDurableDraftJob(next);
  return next;
}
