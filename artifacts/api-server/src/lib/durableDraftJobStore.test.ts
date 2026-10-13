import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DurableDraftJobStore, DurableDraftConflictError, type DurableDraftJobStorage,
  type StoredDurableDraftJob,
} from "./durableDraftJobStore.js";
import { durableDraftJobId, type DurableDraftIdentity } from "./durableDraftJob.js";
import { ObjectStorageService, objectStorageClient } from "./objectStorage.js";

// No credential resolution or cloud operations are possible in this test file.
vi.mock("@google-cloud/storage", () => ({
  Storage: class { bucket() { throw new Error("Real cloud storage is forbidden"); } },
  File: class {},
}));
const owner = "20000000-0000-4000-8000-000000000001";
const other = "20000000-0000-4000-8000-000000000002";
const identity: DurableDraftIdentity = {
  draftId: "10000000-0000-4000-8000-000000000001",
  attemptId: "30000000-0000-4000-8000-000000000001",
  operation: "initial-render", inputSha256: "a".repeat(64),
};
const id = durableDraftJobId(identity);
const preconditionFailed = () => Object.assign(new Error("Precondition failed"), { code: 412 });
class MemoryStorage implements DurableDraftJobStorage {
  records = new Map<string, StoredDurableDraftJob>();
  generation = 0;
  writes = 0;
  async readDurableDraftJob(key: string) {
    const record = this.records.get(key);
    return record ? { ...record, bytes: Buffer.from(record.bytes) } : null;
  }
  async writeDurableDraftJob(key: string, bytes: Buffer, expected: string) {
    const existing = this.records.get(key);
    if ((expected === "0" && existing) || (expected !== "0" && existing?.generation !== expected))
      throw preconditionFailed();
    this.records.set(key, { bytes: Buffer.from(bytes), generation: String(++this.generation) });
    this.writes++;
  }
  async listDurableDraftJobIds(pageToken?: string, pageSize = 100) {
    const ids = [...this.records.keys()].sort(), offset = Number(pageToken ?? 0);
    return { ids: ids.slice(offset, offset + pageSize),
      ...(offset + pageSize < ids.length ? { nextPageToken: String(offset + pageSize) } : {}) };
  }
}
let memory: MemoryStorage, store: DurableDraftJobStore;
beforeEach(() => {
  memory = new MemoryStorage(); store = new DurableDraftJobStore(memory);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Real providers are forbidden"); }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("dormant journal store — in-memory conditional persistence", () => {
  it("creates once across concurrent stores and treats a duplicate as the same operation", async () => {
    const second = new DurableDraftJobStore(memory);
    const results = await Promise.all([store.create(identity, 100), second.create(identity, 100)]);
    expect(results.map(r => r.created).sort()).toEqual([false, true]);
    expect(memory.records.size).toBe(1); expect(memory.writes).toBe(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  it("rejects reuse of an attempt with changed frozen inputs", async () => {
    await store.create(identity, 100);
    await expect(store.create({ ...identity, inputSha256: "b".repeat(64) }, 110)).rejects.toThrow("different immutable inputs");
    expect(memory.writes).toBe(1);
  });
  it("allows one concurrent lease winner, with no silent retry by the loser", async () => {
    await store.create(identity, 100);
    const a = (await store.read(id))!, b = (await store.read(id))!;
    const results = await Promise.allSettled([
      store.apply(a, { type: "acquire", ownerId: owner, ttlMs: 100 }, 110),
      new DurableDraftJobStore(memory).apply(b, { type: "acquire", ownerId: other, ttlMs: 100 }, 110),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(r => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(DurableDraftConflictError);
    expect(memory.writes).toBe(2);
  });
  it("recovers expired pre-submission ownership after a store restart and fences the old worker", async () => {
    await store.create(identity, 100);
    await store.apply((await store.read(id))!, { type: "acquire", ownerId: owner, ttlMs: 100 }, 110);
    const old = (await store.read(id))!;
    const restarted = new DurableDraftJobStore(memory);
    expect((await restarted.discover(150)).candidates).toHaveLength(0);
    const found = await restarted.discover(210);
    expect(found.candidates).toHaveLength(1);
    const acquired = await restarted.apply(found.candidates[0], { type: "acquire", ownerId: other, ttlMs: 100 }, 210);
    expect(acquired.leaseEpoch).toBe(2);
    await expect(store.apply(old, { type: "begin-submission", lease: old.job.lease! }, 220))
      .rejects.toBeInstanceOf(DurableDraftConflictError);
  });
  it("discovers an abandoned submission but cannot authorize another provider request", async () => {
    await store.create(identity, 100);
    await store.apply((await store.read(id))!, { type: "acquire", ownerId: owner, ttlMs: 100 }, 110);
    const owned = (await store.read(id))!;
    await store.apply(owned, { type: "begin-submission", lease: owned.job.lease! }, 120);
    const found = await new DurableDraftJobStore(memory).discover(210);
    expect(found.candidates).toHaveLength(1);
    await store.apply(found.candidates[0], { type: "acquire", ownerId: other, ttlMs: 100 }, 210);
    const unknown = (await store.read(id))!;
    expect(unknown.job.state).toBe("unknown");
    await expect(store.apply(unknown, { type: "begin-submission", lease: unknown.job.lease! }, 220))
      .rejects.toThrow("must not be resubmitted");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  it("rejects tampered snapshots without changing stored inputs", async () => {
    await store.create(identity, 100);
    const snapshot = (await store.read(id))!;
    snapshot.job.identity.inputSha256 = "b".repeat(64);
    await expect(store.apply(snapshot, { type: "acquire", ownerId: owner, ttlMs: 100 }, 110))
      .rejects.toThrow("Caller changed");
    expect((await store.read(id))!.job.identity).toEqual(identity);
    expect(memory.writes).toBe(1);
  });
  it("keeps completion immutable and excludes terminal records from discovery", async () => {
    await store.create(identity, 100);
    await store.apply((await store.read(id))!, { type: "acquire", ownerId: owner, ttlMs: 100 }, 110);
    const owned = (await store.read(id))!;
    await store.apply(owned, { type: "begin-submission", lease: owned.job.lease! }, 120);
    const submitted = (await store.read(id))!;
    await store.apply(submitted, { type: "complete", lease: submitted.job.lease!,
      receipt: { artifactName: "draft.png", sha256: "b".repeat(64) } }, 130);
    const done = (await store.read(id))!, writes = memory.writes;
    await expect(store.apply(done, { type: "acquire", ownerId: other, ttlMs: 100 }, 140)).rejects.toThrow("immutable");
    expect(memory.writes).toBe(writes); expect((await store.discover(500)).candidates).toEqual([]);
    expect((await store.read(id))!.job).toEqual(done.job);
  });
  it("paginates discovery without writes and isolates independent room attempts", async () => {
    await store.create(identity, 100);
    await store.create({ ...identity, draftId: other }, 100);
    const writes = memory.writes, first = await store.discover(200, undefined, 1);
    expect(first.candidates).toHaveLength(1); expect(first.nextPageToken).toBeDefined();
    const second = await store.discover(200, first.nextPageToken, 1);
    expect(second.candidates).toHaveLength(1); expect(second.nextPageToken).toBeUndefined();
    expect(first.candidates[0].job.id).not.toBe(second.candidates[0].job.id);
    expect(memory.writes).toBe(writes);
  });
  it("propagates ambiguous writes rather than claiming success or dispatching", async () => {
    const write = memory.writeDurableDraftJob.bind(memory);
    vi.spyOn(memory, "writeDurableDraftJob").mockImplementationOnce(async (...args) => {
      await write(...args); throw new Error("Response lost after write");
    });
    await expect(store.create(identity, 100)).rejects.toThrow("Response lost");
    expect((await store.create(identity, 110)).created).toBe(false);
    expect(memory.records.size).toBe(1); expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  it("fails explicitly on corrupt journals and generation races", async () => {
    memory.records.set(id, { bytes: Buffer.from("{}"), generation: "1" });
    await expect(store.read(id)).rejects.toThrow();
    vi.spyOn(memory, "readDurableDraftJob").mockRejectedValueOnce(preconditionFailed());
    await expect(store.read(id)).rejects.toBeInstanceOf(DurableDraftConflictError);
    await expect(store.discover(100, undefined, 101)).rejects.toThrow("page size");
  });
});

describe("private journal cloud adapter — all SDK methods mocked", () => {
  const prefix = "private/durable-draft-jobs/v1/";
  let storage: ObjectStorageService;
  let sdk: { getMetadata: ReturnType<typeof vi.fn>; download: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn> };
  let bucket: { file: ReturnType<typeof vi.fn>; getFiles: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    storage = new ObjectStorageService();
    vi.spyOn(storage, "getPrivateObjectDir").mockReturnValue("/isolated-bucket/private");
    sdk = { getMetadata: vi.fn(async () => [{ generation: "99999999999999999999" }]),
      download: vi.fn(async () => [Buffer.from("isolated")]), save: vi.fn(async () => {}) };
    bucket = { file: vi.fn(() => sdk), getFiles: vi.fn(async () => [[], null]) };
    vi.spyOn(objectStorageClient, "bucket").mockReturnValue(bucket as never);
  });
  it("writes only the separate private namespace with an exact creation/CAS precondition", async () => {
    await storage.writeDurableDraftJob(id, Buffer.from("{}"), "0");
    await storage.writeDurableDraftJob(id, Buffer.from("{}"), "99999999999999999999");
    expect(objectStorageClient.bucket).toHaveBeenCalledWith("isolated-bucket");
    expect(bucket.file).toHaveBeenCalledWith(`${prefix}${id}.json`);
    expect(sdk.save.mock.calls.map(call => call[1].preconditionOpts.ifGenerationMatch))
      .toEqual(["0", "99999999999999999999"]);
  });
  it("pins bytes to the exact metadata generation, retaining large generation precision", async () => {
    const read = await storage.readDurableDraftJob(id);
    expect(read).toEqual({ bytes: Buffer.from("isolated"), generation: "99999999999999999999" });
    expect(bucket.file).toHaveBeenLastCalledWith(`${prefix}${id}.json`, { generation: "99999999999999999999" });
    expect(sdk.download).toHaveBeenCalledWith({ validation: "crc32c" });
  });
  it("distinguishes missing journals from a generation disappearing during a read", async () => {
    sdk.getMetadata.mockRejectedValueOnce(Object.assign(new Error("missing"), { code: 404 }));
    expect(await storage.readDurableDraftJob(id)).toBeNull(); expect(sdk.download).not.toHaveBeenCalled();
    sdk.download.mockRejectedValueOnce(Object.assign(new Error("changed"), { code: 404 }));
    await expect(storage.readDurableDraftJob(id)).rejects.toMatchObject({ code: 412 });
    sdk.getMetadata.mockRejectedValueOnce(Object.assign(new Error("denied"), { code: 403 }));
    await expect(storage.readDurableDraftJob(id)).rejects.toMatchObject({ code: 403 });
  });
  it("lists only journal IDs in bounded pages, never existing draft assets", async () => {
    bucket.getFiles.mockResolvedValueOnce([[{ name: `${prefix}${id}.json` }, { name: "private/drafts/room/state.json" },
      { name: `${prefix}nested/${id}.json` }], { pageToken: "next-page" }]);
    expect(await storage.listDurableDraftJobIds("current-page", 5)).toEqual({ ids: [id], nextPageToken: "next-page" });
    expect(bucket.getFiles).toHaveBeenCalledWith({
      prefix, autoPaginate: false, maxResults: 5, pageToken: "current-page",
    });
  });
  it("rejects invalid IDs, generations, oversize records and page bounds before cloud access", async () => {
    await expect(storage.readDurableDraftJob("../drafts")).rejects.toThrow("journal ID");
    await expect(storage.writeDurableDraftJob(id, Buffer.from("{}"), "bad")).rejects.toThrow("generation");
    await expect(storage.writeDurableDraftJob(id, Buffer.alloc(32_769), "0")).rejects.toThrow("budget");
    await expect(storage.listDurableDraftJobIds(undefined, 0)).rejects.toThrow("page size");
    expect(objectStorageClient.bucket).not.toHaveBeenCalled();
  });
});
