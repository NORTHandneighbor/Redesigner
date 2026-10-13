import assert from "node:assert/strict";
import {
  createDurableDraftJob, durableDraftJobId, transitionDurableDraftJob, validateDurableDraftJob,
  type DurableDraftAction, type DurableDraftIdentity, type DurableDraftJob,
} from "./durableDraftJob.js";

export interface StoredDurableDraftJob { bytes: Buffer; generation: string }
export interface DurableDraftJobPage { ids: string[]; nextPageToken?: string }
export interface DurableDraftJobStorage {
  readDurableDraftJob(id: string): Promise<StoredDurableDraftJob | null>;
  writeDurableDraftJob(id: string, bytes: Buffer, expectedGeneration: string): Promise<void>;
  listDurableDraftJobIds(pageToken?: string, pageSize?: number): Promise<DurableDraftJobPage>;
}
export interface DurableDraftSnapshot { job: DurableDraftJob; generation: string }
export class DurableDraftConflictError extends Error {
  constructor() { super("Durable draft journal changed; reread before another action"); this.name = "DurableDraftConflictError"; }
}
const generationValid = (value: string) => /^[1-9][0-9]*$/.test(value);
const conflict = (error: unknown) => Number((error as { code?: unknown } | null)?.code) === 412;

/** Not instantiated by routes or startup. All persistence is injected. */
export class DurableDraftJobStore {
  constructor(private readonly storage: DurableDraftJobStorage) {}
  async read(id: string): Promise<DurableDraftSnapshot | null> {
    assert(/^[0-9a-f]{64}$/.test(id), "Invalid journal ID");
    let saved: StoredDurableDraftJob | null;
    try { saved = await this.storage.readDurableDraftJob(id); }
    catch (error) { if (conflict(error)) throw new DurableDraftConflictError(); throw error; }
    if (!saved) return null;
    assert(generationValid(saved.generation), "Missing journal generation");
    assert(saved.bytes.length <= 32_768, "Journal exceeds metadata budget");
    const job = JSON.parse(saved.bytes.toString()) as DurableDraftJob;
    validateDurableDraftJob(job);
    assert.equal(job.id, id, "Stored journal identity mismatch");
    return { job, generation: saved.generation };
  }
  async create(identity: DurableDraftIdentity, now: number): Promise<{ created: boolean; job: DurableDraftJob }> {
    const job = createDurableDraftJob(identity, now);
    try {
      await this.storage.writeDurableDraftJob(job.id, Buffer.from(JSON.stringify(job)), "0");
      return { created: true, job };
    } catch (error) {
      if (!conflict(error)) throw error; // An ambiguous write is NOT permission for provider dispatch.
      const existing = await this.read(job.id);
      if (!existing) throw new DurableDraftConflictError();
      assert.deepEqual(existing.job.identity, identity, "Attempt already exists with different immutable inputs");
      return { created: false, job: existing.job };
    }
  }
  async apply(snapshot: DurableDraftSnapshot, action: DurableDraftAction, now: number): Promise<DurableDraftJob> {
    assert(generationValid(snapshot.generation), "Invalid journal generation");
    const current = await this.read(snapshot.job.id);
    if (!current || current.generation !== snapshot.generation) throw new DurableDraftConflictError();
    assert.deepEqual(snapshot.job, current.job, "Caller changed the saved journal snapshot");
    const next = transitionDurableDraftJob(current.job, action, now);
    try {
      await this.storage.writeDurableDraftJob(next.id, Buffer.from(JSON.stringify(next)), snapshot.generation);
    } catch (error) {
      if (conflict(error)) throw new DurableDraftConflictError();
      throw error;
    }
    // No metadata reread masquerading as this write's generation. A new action needs a fresh snapshot.
    return next;
  }
  async discover(now: number, pageToken?: string, pageSize = 100): Promise<{
    candidates: DurableDraftSnapshot[]; nextPageToken?: string;
  }> {
    assert(Number.isSafeInteger(now) && now >= 0, "Invalid discovery time");
    assert(Number.isSafeInteger(pageSize) && pageSize > 0 && pageSize <= 100, "Invalid page size");
    const page = await this.storage.listDurableDraftJobIds(pageToken, pageSize);
    const candidates: DurableDraftSnapshot[] = [];
    for (const id of page.ids) {
      const snapshot = await this.read(id);
      if (snapshot && !["completed", "failed"].includes(snapshot.job.state) &&
        (!snapshot.job.lease || snapshot.job.lease.expiresAt <= now)) candidates.push(snapshot);
    }
    // Discovery never acquires a lease, changes status, or invokes a provider.
    return { candidates, ...(page.nextPageToken ? { nextPageToken: page.nextPageToken } : {}) };
  }
}
