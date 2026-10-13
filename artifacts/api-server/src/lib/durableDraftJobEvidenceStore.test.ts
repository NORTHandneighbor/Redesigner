import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDurableDraftJob, transitionDurableDraftJob } from "./durableDraftJob.js";
import {
  DurableDraftJobEvidenceStore, DurableDraftEvidenceConflictError, type DurableDraftEvidenceStorage,
} from "./durableDraftJobEvidenceStore.js";
import { durableDraftHash } from "./durableDraftProvider.js";

const owner = "20000000-0000-4000-8000-000000000001";
const identity = { draftId: "10000000-0000-4000-8000-000000000001",
  attemptId: "30000000-0000-4000-8000-000000000001",
  operation: "initial-render" as const, inputSha256: "a".repeat(64) };
const receipt = { provider: "replicate" as const, requestId: "mock-prediction" };
const output = { artifactName: "draft.png", bytes: Buffer.from("synthetic-output"),
  sha256: durableDraftHash(Buffer.from("synthetic-output")) };
function submitted() {
  const leased = transitionDurableDraftJob(createDurableDraftJob(identity, 100),
    { type: "acquire", ownerId: owner, ttlMs: 100 }, 110);
  return transitionDurableDraftJob(leased, { type: "begin-submission", lease: leased.lease! }, 120);
}
class MemoryEvidence implements DurableDraftEvidenceStorage {
  records = new Map<string, Buffer>();
  async read(key: string) { const bytes = this.records.get(key); return bytes ? Buffer.from(bytes) : null; }
  async create(key: string, bytes: Buffer) {
    if (this.records.has(key)) return false;
    this.records.set(key, Buffer.from(bytes)); return true;
  }
}
let storage: MemoryEvidence, store: DurableDraftJobEvidenceStore;
beforeEach(() => {
  storage = new MemoryEvidence(); store = new DurableDraftJobEvidenceStore(storage);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("append-only evidence with isolated storage", () => {
  it("creates one immutable provider receipt across duplicate saves and restarts", async () => {
    const job = submitted();
    await Promise.all([store.saveProvider(job, receipt), store.saveProvider(job, receipt)]);
    expect(storage.records.size).toBe(1);
    expect(await new DurableDraftJobEvidenceStore(storage).readProvider(job)).toEqual(receipt);
    await expect(store.saveProvider(job, { ...receipt, requestId: "different" }))
      .rejects.toBeInstanceOf(DurableDraftEvidenceConflictError);
    expect(await store.readProvider(job)).toEqual(receipt);
  });
  it("stores bytes before result metadata and verifies them together", async () => {
    const keys: string[] = [];
    const create = storage.create.bind(storage);
    vi.spyOn(storage, "create").mockImplementation(async (key, bytes) => { keys.push(key); return create(key, bytes); });
    await store.saveResult(submitted(), output);
    expect(keys[0]).toContain("/artifacts/"); expect(keys[1]).toMatch(/\/result.json$/);
    expect(await store.readResult(submitted())).toEqual(output);
    const result = (await store.readResult(submitted()))!; result.bytes.fill(0);
    expect(await store.readResult(submitted())).toEqual(output);
  });
  it("cannot overwrite a completed output with a conflicting result", async () => {
    const job = submitted();
    await store.saveResult(job, output);
    const writes = storage.records.size;
    await expect(store.saveResult(job, { ...output, artifactName: "other.png" }))
      .rejects.toBeInstanceOf(DurableDraftEvidenceConflictError);
    expect(storage.records.size).toBe(writes); expect(await store.readResult(job)).toEqual(output);
  });
  it("rejects other attempts, unexpected metadata and missing or corrupted bytes", async () => {
    const job = submitted(); await store.saveResult(job, output);
    const key = [...storage.records.keys()].find(k => k.endsWith("result.json"))!;
    const original = storage.records.get(key)!;
    storage.records.set(key, Buffer.from(JSON.stringify({ ...JSON.parse(original.toString()),
      identity: { ...identity, attemptId: owner } })));
    await expect(store.readResult(job)).rejects.toThrow("identity mismatch");
    storage.records.set(key, Buffer.from(JSON.stringify({ ...JSON.parse(original.toString()), token: "x" })));
    await expect(store.readResult(job)).rejects.toThrow("Unexpected evidence");
    storage.records.set(key, original);
    const artifact = [...storage.records.keys()].find(k => k.includes("/artifacts/"))!;
    storage.records.delete(artifact);
    await expect(store.readResult(job)).rejects.toThrow("missing bytes");
    storage.records.set(artifact, Buffer.from("corrupt"));
    await expect(store.readResult(job)).rejects.toThrow("hash mismatch");
  });
  it("does not claim durability when a storage adapter acknowledges without readable bytes", async () => {
    vi.spyOn(storage, "create").mockResolvedValue(true);
    await expect(store.saveProvider(submitted(), receipt)).rejects.toThrow("not durably readable");
  });
  it("propagates an ambiguous write; a later same-evidence save is safe", async () => {
    const create = storage.create.bind(storage);
    vi.spyOn(storage, "create").mockImplementationOnce(async (key, bytes) => {
      await create(key, bytes); throw new Error("Acknowledgment lost");
    });
    await expect(store.saveProvider(submitted(), receipt)).rejects.toThrow("Acknowledgment lost");
    await store.saveProvider(submitted(), receipt);
    expect(storage.records.size).toBe(1);
  });
  it("retains raw evidence without changing any journal, room, account, or catalog object", async () => {
    const job = submitted(), before = structuredClone(job);
    const existingKey = "drafts/existing-room/draft.png";
    storage.records.set(existingKey, Buffer.from("existing-render"));
    await store.saveProvider(job, receipt); await store.saveResult(job, output);
    expect(job).toEqual(before); expect(storage.records.get(existingKey)?.toString()).toBe("existing-render");
    expect([...storage.records.keys()].filter(k => k !== existingKey)
      .every(k => k.startsWith(`durable-draft-evidence/v1/${job.id}/`))).toBe(true);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  it("rejects evidence before submission and cross-journal provider/result mismatches", async () => {
    await expect(store.saveProvider(createDurableDraftJob(identity, 100), receipt)).rejects.toThrow("authorized submission");
    const job = submitted(); await store.saveProvider(job, receipt); await store.saveResult(job, output);
    await expect(store.readProvider({ ...job, state: "submitted", provider: { ...receipt, requestId: "other" } }))
      .rejects.toThrow("Journal/provider");
    const done = transitionDurableDraftJob(job, { type: "complete", lease: job.lease!, receipt: {
      artifactName: output.artifactName, sha256: "b".repeat(64),
    } }, 130);
    await expect(store.readResult(done)).rejects.toThrow("Journal/result");
  });
});
