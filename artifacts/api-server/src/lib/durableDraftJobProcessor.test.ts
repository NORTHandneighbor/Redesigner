import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DurableDraftJobStore, type DurableDraftJobStorage } from "./durableDraftJobStore.js";
import {
  DurableDraftJobEvidenceStore, type DurableDraftEvidenceStorage,
} from "./durableDraftJobEvidenceStore.js";
import { DurableDraftJobProcessor, type DurableDraftProcessorDependencies } from "./durableDraftJobProcessor.js";
import {
  durableDraftHash, type DurableDraftObservation, type FrozenDurableDraftInput,
} from "./durableDraftProvider.js";
import type { DurableDraftJob, DraftProviderReceipt } from "./durableDraftJob.js";

const owner = "20000000-0000-4000-8000-000000000001";
const other = "20000000-0000-4000-8000-000000000002";
const bytes = Buffer.from("synthetic-frozen-input");
const identity = { draftId: "10000000-0000-4000-8000-000000000001",
  attemptId: "30000000-0000-4000-8000-000000000001",
  operation: "initial-render" as const, inputSha256: durableDraftHash(bytes) };
const receipt = { provider: "replicate" as const, requestId: "mock-prediction-1" };
const output = { artifactName: "draft.png", bytes: Buffer.from("synthetic-output"),
  sha256: durableDraftHash(Buffer.from("synthetic-output")) };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
class MemoryStorage implements DurableDraftJobStorage, DurableDraftEvidenceStorage {
  journals = new Map<string, { bytes: Buffer; generation: string }>();
  artifacts = new Map<string, Buffer>();
  events: string[] = [];
  sequence = 0;
  async readDurableDraftJob(id: string) {
    const saved = this.journals.get(id); return saved ? { ...saved, bytes: Buffer.from(saved.bytes) } : null;
  }
  async writeDurableDraftJob(id: string, data: Buffer, expected: string) {
    const current = this.journals.get(id);
    if ((expected === "0" && current) || (expected !== "0" && current?.generation !== expected))
      throw Object.assign(new Error("Conditional conflict"), { code: 412 });
    this.journals.set(id, { bytes: Buffer.from(data), generation: String(++this.sequence) });
    this.events.push(`journal:${JSON.parse(data.toString()).state}`);
  }
  async listDurableDraftJobIds() { return { ids: [...this.journals.keys()] }; }
  async read(key: string) { const value = this.artifacts.get(key); return value ? Buffer.from(value) : null; }
  async create(key: string, data: Buffer) {
    if (this.artifacts.has(key)) return false;
    this.artifacts.set(key, Buffer.from(data));
    this.events.push(key.endsWith("provider.json") ? "evidence:provider" :
      key.endsWith("result.json") ? "evidence:result" : "evidence:bytes");
    return true;
  }
}
async function fixture() {
  const storage = new MemoryStorage(), jobs = new DurableDraftJobStore(storage);
  const evidence = new DurableDraftJobEvidenceStore(storage), clock = { value: 100 };
  const job = (await jobs.create(identity, clock.value)).job;
  const submit = vi.fn(async (_input: FrozenDurableDraftInput): Promise<DurableDraftObservation> => {
    storage.events.push("provider:submit"); return { status: "running", receipt };
  });
  const poll = vi.fn(async (_receipt: DraftProviderReceipt): Promise<DurableDraftObservation> => ({
    status: "succeeded", receipt, output,
  }));
  const loadInput = vi.fn(async () => ({ identity: { ...identity }, bytes: Buffer.from(bytes) }));
  const validateResult = vi.fn(async (_job: DurableDraftJob) => { storage.events.push("validate"); });
  const deps: DurableDraftProcessorDependencies = {
    jobs, evidence, provider: { name: "replicate", mode: "resumable", submit, poll },
    loadInput, validateResult, now: () => clock.value, leaseTtlMs: 100,
  };
  const processor = () => new DurableDraftJobProcessor(deps);
  const read = async () => (await jobs.read(job.id))!;
  const begin = async () => {
    const current = await read();
    const leased = await jobs.apply(current, { type: "acquire", ownerId: owner, ttlMs: 100 }, clock.value);
    return jobs.apply(await read(), { type: "begin-submission", lease: leased.lease! }, clock.value);
  };
  return { storage, jobs, evidence, clock, job, submit, poll, loadInput, validateResult, deps, processor, read, begin };
}
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Real network/providers forbidden"); }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("explicit one-job recovery coordination — isolated mocks only", () => {
  it("construction does not discover, dispatch, create a timer or change storage", async () => {
    vi.useFakeTimers();
    const f = await fixture(), before = f.storage.sequence;
    const list = vi.spyOn(f.storage, "listDurableDraftJobIds");
    f.processor();
    expect(list).not.toHaveBeenCalled(); expect(f.submit).not.toHaveBeenCalled(); expect(f.poll).not.toHaveBeenCalled();
    expect(f.storage.sequence).toBe(before); expect(vi.getTimerCount()).toBe(0);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  it("durably marks submitting before the single submission and completes only after stored/validated bytes", async () => {
    const f = await fixture();
    f.submit.mockImplementationOnce(async () => {
      f.storage.events.push("provider:submit"); expect((await f.read()).job.state).toBe("submitting");
      return { status: "succeeded", receipt, output };
    });
    const result = await f.processor().processOne(f.job.id, owner);
    expect(result.state).toBe("completed"); expect(result.result?.sha256).toBe(output.sha256);
    const events = f.storage.events;
    expect(events.indexOf("journal:submitting")).toBeLessThan(events.indexOf("provider:submit"));
    expect(events.indexOf("evidence:provider")).toBeLessThan(events.indexOf("journal:submitted"));
    expect(events.indexOf("evidence:bytes")).toBeLessThan(events.indexOf("evidence:result"));
    expect(events.indexOf("evidence:result")).toBeLessThan(events.indexOf("validate"));
    expect(events.indexOf("validate")).toBeLessThan(events.indexOf("journal:completed"));
    expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).not.toHaveBeenCalled();
  });
  it("allows one concurrent submission winner and no implicit retry by a losing worker", async () => {
    const f = await fixture();
    const results = await Promise.allSettled([
      f.processor().processOne(f.job.id, owner), f.processor().processOne(f.job.id, other),
    ]);
    expect(results.some(result => result.status === "fulfilled")).toBe(true);
    expect(f.submit).toHaveBeenCalledTimes(1);
    expect((await f.read()).job.state).toBe("submitted");
  });
  it("polls the original ID on a later explicit invocation without another submission", async () => {
    const f = await fixture();
    expect((await f.processor().processOne(f.job.id, owner)).state).toBe("submitted");
    expect((await f.processor().processOne(f.job.id, other)).state).toBe("completed");
    expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).toHaveBeenCalledExactlyOnceWith(receipt);
    expect(f.loadInput).toHaveBeenCalledTimes(1);
  });
  it.each(["failed", "canceled"] as const)("preserves confirmed provider terminal %s without retry", async status => {
    const f = await fixture(); f.submit.mockResolvedValueOnce({ status, receipt });
    const result = await f.processor().processOne(f.job.id, owner);
    expect(result.state).toBe("failed");
    const sequence = f.storage.sequence;
    await f.processor().processOne(f.job.id, other);
    expect(f.storage.sequence).toBe(sequence); expect(f.submit).toHaveBeenCalledTimes(1);
    expect(f.poll).not.toHaveBeenCalled(); expect(f.validateResult).not.toHaveBeenCalled();
  });
  it("completed jobs are no-ops, even across processor restarts", async () => {
    const f = await fixture(); await f.processor().processOne(f.job.id, owner);
    const done = await f.processor().processOne(f.job.id, other), sequence = f.storage.sequence;
    expect(await f.processor().processOne(f.job.id, owner)).toEqual(done);
    expect(f.storage.sequence).toBe(sequence); expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).toHaveBeenCalledTimes(1);
  });
  it("ignores a live lease and recovers only expired never-submitted work", async () => {
    const f = await fixture();
    await f.jobs.apply(await f.read(), { type: "acquire", ownerId: owner, ttlMs: 100 }, 100);
    expect((await f.processor().processOne(f.job.id, other)).state).toBe("leased");
    expect(f.submit).not.toHaveBeenCalled();
    f.clock.value = 200;
    expect((await f.processor().processOne(f.job.id, other)).state).toBe("submitted");
    expect(f.submit).toHaveBeenCalledTimes(1);
  });
  it("expired submitting work without retained evidence stays unknown across repeated invocations", async () => {
    const f = await fixture(); await f.begin(); f.clock.value = 200;
    for (let n = 0; n < 3; n++)
      expect((await f.processor().processOne(f.job.id, other)).state).toBe("unknown");
    expect(f.submit).not.toHaveBeenCalled(); expect(f.poll).not.toHaveBeenCalled();
  });
  it("reconciles acceptance evidence saved before an interrupted journal update", async () => {
    const f = await fixture(), submitting = await f.begin();
    await f.evidence.saveProvider(submitting, receipt); f.clock.value = 200;
    expect((await f.processor().processOne(f.job.id, other)).state).toBe("completed");
    expect(f.submit).not.toHaveBeenCalled(); expect(f.poll).toHaveBeenCalledExactlyOnceWith(receipt);
  });
  it.each(["room-analysis", "initial-render", "revision-render"] as const)(
    "does not resubmit %s after a synchronous or asynchronous response loss", async operation => {
      const f = await fixture();
      const job = (await f.jobs.create({ ...identity, operation }, 100)).job;
      f.loadInput.mockResolvedValueOnce({ identity: job.identity as typeof identity, bytes });
      f.submit.mockRejectedValueOnce(new Error("Mock response lost"));
      if (operation === "room-analysis") f.deps.provider = { name: "managed-openai", mode: "synchronous", submit: f.submit };
      await expect(f.processor().processOne(job.id, owner)).rejects.toThrow("Mock response lost");
      expect((await f.jobs.read(job.id))!.job.state).toBe("unknown");
      f.clock.value = 200;
      expect((await f.processor().processOne(job.id, other)).state).toBe("unknown");
      expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).not.toHaveBeenCalled();
    },
  );
  it("handles explicit unknown-without-ID responses without automatic or manual-invocation resubmission", async () => {
    const f = await fixture(); f.submit.mockResolvedValueOnce({ status: "unknown" });
    for (let n = 0; n < 3; n++)
      expect((await f.processor().processOne(f.job.id, owner)).state).toBe("unknown");
    expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).not.toHaveBeenCalled();
  });
  it("completes synchronous retained output without inventing a pollable ID", async () => {
    const f = await fixture();
    f.deps.provider = { name: "managed-openai", mode: "synchronous", submit: f.submit };
    f.submit.mockResolvedValueOnce({ status: "succeeded", output });
    expect((await f.processor().processOne(f.job.id, owner)).state).toBe("completed");
    expect(await f.evidence.readProvider((await f.read()).job)).toBeNull();
    expect(f.poll).not.toHaveBeenCalled();
  });
  it("does not submit if the durable submission-boundary write fails", async () => {
    const f = await fixture(), write = f.storage.writeDurableDraftJob.bind(f.storage);
    vi.spyOn(f.storage, "writeDurableDraftJob").mockImplementation(async (...args) => {
      if (JSON.parse(args[1].toString()).state === "submitting") throw new Error("Journal write unavailable");
      return write(...args);
    });
    await expect(f.processor().processOne(f.job.id, owner)).rejects.toThrow("Journal write unavailable");
    expect(f.submit).not.toHaveBeenCalled(); expect(f.poll).not.toHaveBeenCalled();
  });
  it("a lost submission-boundary acknowledgment never grants permission to retry", async () => {
    const f = await fixture(), write = f.storage.writeDurableDraftJob.bind(f.storage);
    let fail = true;
    vi.spyOn(f.storage, "writeDurableDraftJob").mockImplementation(async (...args) => {
      await write(...args);
      if (fail && JSON.parse(args[1].toString()).state === "submitting") { fail = false; throw new Error("Boundary response lost"); }
    });
    await expect(f.processor().processOne(f.job.id, owner)).rejects.toThrow("Boundary response lost");
    f.clock.value = 200;
    expect((await f.processor().processOne(f.job.id, other)).state).toBe("unknown");
    expect(f.submit).not.toHaveBeenCalled();
  });
  it.each([false, true])("blocks resubmission when receipt persistence fails (write committed=%s)", async committed => {
    const f = await fixture(), create = f.storage.create.bind(f.storage);
    let fail = true;
    vi.spyOn(f.storage, "create").mockImplementation(async (key, value) => {
      if (fail && key.endsWith("provider.json")) {
        fail = false; if (committed) await create(key, value); throw new Error("Receipt write interrupted");
      }
      return create(key, value);
    });
    await expect(f.processor().processOne(f.job.id, owner)).rejects.toThrow("Receipt write interrupted");
    f.clock.value = 200;
    expect((await f.processor().processOne(f.job.id, other)).state).toBe(committed ? "completed" : "unknown");
    expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).toHaveBeenCalledTimes(committed ? 1 : 0);
  });
  it("retains provider evidence when the acceptance journal update fails", async () => {
    const f = await fixture(), write = f.storage.writeDurableDraftJob.bind(f.storage);
    let fail = true;
    vi.spyOn(f.storage, "writeDurableDraftJob").mockImplementation(async (...args) => {
      if (fail && JSON.parse(args[1].toString()).state === "submitted") { fail = false; throw new Error("Acceptance interrupted"); }
      await write(...args);
    });
    await expect(f.processor().processOne(f.job.id, owner)).rejects.toThrow("Acceptance interrupted");
    expect(await f.evidence.readProvider((await f.read()).job)).toEqual(receipt);
    f.clock.value = 200;
    expect((await f.processor().processOne(f.job.id, other)).state).toBe("completed");
    expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).toHaveBeenCalledExactlyOnceWith(receipt);
  });
  it("retains acceptance after a long submission loses its lease", async () => {
    const f = await fixture(), started = deferred<void>(), response = deferred<DurableDraftObservation>();
    f.submit.mockImplementationOnce(async () => { started.resolve(); return response.promise; });
    const old = f.processor().processOne(f.job.id, owner); await started.promise;
    f.clock.value = 200;
    expect((await f.processor().processOne(f.job.id, other)).state).toBe("unknown");
    response.resolve({ status: "running", receipt });
    await expect(old).rejects.toThrow("Lease expired or missing");
    expect(await f.evidence.readProvider((await f.read()).job)).toEqual(receipt);
    expect((await f.processor().processOne(f.job.id, other)).state).toBe("completed");
    expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).toHaveBeenCalledTimes(1);
  });
  it("stale pollers retain authentic output but cannot complete after another lease takes over", async () => {
    const f = await fixture(); await f.processor().processOne(f.job.id, owner);
    const started = deferred<void>(), response = deferred<DurableDraftObservation>();
    f.poll.mockImplementationOnce(async () => { started.resolve(); return response.promise; });
    f.poll.mockResolvedValueOnce({ status: "running", receipt });
    const old = f.processor().processOne(f.job.id, owner); await started.promise; f.clock.value = 200;
    await f.processor().processOne(f.job.id, other);
    response.resolve({ status: "succeeded", receipt, output });
    await expect(old).rejects.toThrow("Lease expired or missing");
    expect((await f.read()).job.state).toBe("submitted");
    expect(await f.evidence.readResult((await f.read()).job)).toEqual(output);
    expect((await f.processor().processOne(f.job.id, other)).state).toBe("completed");
    expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).toHaveBeenCalledTimes(2);
  });
  it.each([false, true])("recovers completion-write interruption (write committed=%s) without another AI call", async committed => {
    const f = await fixture(), write = f.storage.writeDurableDraftJob.bind(f.storage);
    f.submit.mockResolvedValueOnce({ status: "succeeded", receipt, output });
    let fail = true;
    vi.spyOn(f.storage, "writeDurableDraftJob").mockImplementation(async (...args) => {
      if (fail && JSON.parse(args[1].toString()).state === "completed") {
        fail = false; if (committed) await write(...args); throw new Error("Completion interrupted");
      }
      await write(...args);
    });
    await expect(f.processor().processOne(f.job.id, owner)).rejects.toThrow("Completion interrupted");
    f.clock.value = 200;
    expect((await f.processor().processOne(f.job.id, other)).state).toBe("completed");
    expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).not.toHaveBeenCalled();
  });
  it("does not declare completion when result metadata cannot be stored", async () => {
    const f = await fixture(), create = f.storage.create.bind(f.storage);
    f.submit.mockResolvedValueOnce({ status: "succeeded", receipt, output });
    let fail = true;
    vi.spyOn(f.storage, "create").mockImplementation(async (key, value) => {
      if (fail && key.endsWith("result.json")) { fail = false; throw new Error("Result storage interrupted"); }
      return create(key, value);
    });
    await expect(f.processor().processOne(f.job.id, owner)).rejects.toThrow("Result storage interrupted");
    expect((await f.read()).job.result).toBeNull(); f.clock.value = 200;
    expect((await f.processor().processOne(f.job.id, other)).state).toBe("completed");
    expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).toHaveBeenCalledExactlyOnceWith(receipt);
  });
  it("retains failed-validation output without bypassing the validator or re-rendering", async () => {
    const f = await fixture(); f.submit.mockResolvedValueOnce({ status: "succeeded", receipt, output });
    f.validateResult.mockRejectedValue(new Error("Mock quality rejection"));
    await expect(f.processor().processOne(f.job.id, owner)).rejects.toThrow("quality rejection");
    expect((await f.read()).job.state).toBe("unknown");
    expect(await f.evidence.readResult((await f.read()).job)).toEqual(output);
    f.clock.value = 200;
    await expect(f.processor().processOne(f.job.id, other)).rejects.toThrow("quality rejection");
    expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).not.toHaveBeenCalled();
    expect((await f.read()).job.result).toBeNull();
  });
  it("poll errors retain the original ID and never cause another submission", async () => {
    const f = await fixture(); await f.processor().processOne(f.job.id, owner);
    f.poll.mockRejectedValueOnce(new Error("Mock polling timeout"));
    await expect(f.processor().processOne(f.job.id, other)).rejects.toThrow("polling timeout");
    expect((await f.read()).job.provider).toEqual(receipt); f.clock.value = 200;
    expect((await f.processor().processOne(f.job.id, owner)).state).toBe("completed");
    expect(f.submit).toHaveBeenCalledTimes(1); expect(f.poll).toHaveBeenCalledTimes(2);
  });
  it("rejects a polling response for a different prediction without replacing the original receipt", async () => {
    const f = await fixture(); await f.processor().processOne(f.job.id, owner);
    f.poll.mockResolvedValueOnce({ status: "succeeded", receipt: { ...receipt, requestId: "other" }, output });
    await expect(f.processor().processOne(f.job.id, other)).rejects.toThrow("identity changed");
    expect(await f.evidence.readProvider((await f.read()).job)).toEqual(receipt);
    expect((await f.read()).job.result).toBeNull(); expect(f.submit).toHaveBeenCalledTimes(1);
  });
  it.each(["room", "attempt", "hash", "bytes"] as const)("rejects wrong %s inputs before any provider action", async field => {
    const f = await fixture();
    const input = { identity: { ...identity }, bytes };
    if (field === "room") input.identity.draftId = other;
    if (field === "attempt") input.identity.attemptId = other;
    if (field === "hash") input.identity.inputSha256 = "a".repeat(64);
    if (field === "bytes") input.bytes = Buffer.from("wrong-input");
    f.loadInput.mockResolvedValueOnce(input);
    await expect(f.processor().processOne(f.job.id, owner)).rejects.toThrow(/identity mismatch|hash mismatch/);
    expect((await f.read()).job.state).toBe("failed");
    expect(f.submit).not.toHaveBeenCalled(); expect(f.poll).not.toHaveBeenCalled();
  });
  it("reports both processing and journal-recording failure rather than silently claiming recovery", async () => {
    const f = await fixture(), write = f.storage.writeDurableDraftJob.bind(f.storage);
    f.submit.mockRejectedValueOnce(new Error("Provider response lost"));
    vi.spyOn(f.storage, "writeDurableDraftJob").mockImplementation(async (...args) => {
      if (JSON.parse(args[1].toString()).state === "unknown") throw new Error("Journal unavailable");
      return write(...args);
    });
    await expect(f.processor().processOne(f.job.id, owner)).rejects.toThrow("outcome could not be recorded");
    expect((await f.read()).job.state).toBe("submitting"); expect(f.submit).toHaveBeenCalledTimes(1);
  });
});
