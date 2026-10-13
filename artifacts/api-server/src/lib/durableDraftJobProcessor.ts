import assert from "node:assert/strict";
import type {
  DurableDraftAction, DurableDraftJob, DraftLeaseToken, DraftProviderReceipt,
} from "./durableDraftJob.js";
import { DurableDraftJobStore } from "./durableDraftJobStore.js";
import { DurableDraftJobEvidenceStore } from "./durableDraftJobEvidenceStore.js";
import {
  validateDurableDraftInput, validateDraftProviderReceipt, validateDurableDraftObservation,
  type DurableDraftProvider, type DurableDraftObservation, type FrozenDurableDraftInput, type DurableDraftOutput,
} from "./durableDraftProvider.js";

export interface DurableDraftProcessorDependencies {
  jobs: DurableDraftJobStore;
  evidence: DurableDraftJobEvidenceStore;
  provider: DurableDraftProvider;
  loadInput(job: DurableDraftJob): Promise<FrozenDurableDraftInput>;
  validateResult(job: DurableDraftJob, output: DurableDraftOutput): Promise<void>;
  now(): number;
  leaseTtlMs: number;
}
/** Dormant, one-job coordinator. No loops, timers, discovery, startup registration,
 * defaults, real provider imports, credit operations, or customer authorization.
 * A future caller must authorize/enroll a job separately; its ID is not an access token. */
export class DurableDraftJobProcessor {
  constructor(private readonly d: DurableDraftProcessorDependencies) {
    assert(["resumable", "synchronous"].includes(d.provider.mode), "Unsupported provider mode");
    assert(["replicate", "managed-openai"].includes(d.provider.name), "Unsupported provider");
    assert(typeof d.validateResult === "function", "Explicit result validator required");
  }
  async processOne(id: string, ownerId: string): Promise<DurableDraftJob> {
    const first = await this.d.jobs.read(id);
    assert(first, "Job not found");
    if (["completed", "failed"].includes(first.job.state)) return first.job;
    if (first.job.lease && first.job.lease.expiresAt > this.d.now()) return first.job;
    const acquired = await this.d.jobs.apply(first, {
      type: "acquire", ownerId, ttlMs: this.d.leaseTtlMs,
    }, this.d.now());
    const token: DraftLeaseToken = { ownerId, epoch: acquired.leaseEpoch };
    const read = async () => {
      const current = await this.d.jobs.read(id);
      assert(current, "Job disappeared");
      return current;
    };
    const apply = async (action: Exclude<DurableDraftAction, { type: "acquire" }>) =>
      this.d.jobs.apply(await read(), action, this.d.now());
    const release = async () => {
      await apply({ type: "release", lease: token });
      return (await read()).job;
    };
    const complete = async (job: DurableDraftJob, result: DurableDraftOutput) => {
      // All validators are injected; no existing customer quality gate is bypassed or called.
      await this.d.validateResult(structuredClone(job), { ...result, bytes: Buffer.from(result.bytes) });
      await apply({ type: "complete", lease: token,
        receipt: { artifactName: result.artifactName, sha256: result.sha256 } });
      return (await read()).job;
    };
    const observe = async (job: DurableDraftJob, observation: DurableDraftObservation) => {
      // Preserve a valid returned ID before journal coordination/output validation.
      // This write is intentionally allowed after lease loss; journal updates remain fenced.
      let accepted: DraftProviderReceipt | undefined;
      if (observation?.receipt !== undefined) {
        validateDraftProviderReceipt(observation.receipt, this.d.provider.name);
        if (job.provider) assert.deepEqual(observation.receipt, job.provider, "Provider request identity changed");
        accepted = { ...observation.receipt };
        await this.d.evidence.saveProvider(job, accepted);
      }
      validateDurableDraftObservation(observation, this.d.provider, job.provider ?? accepted);
      if (observation.status === "succeeded") {
        // Returned output survives lease loss too; only promotion to completion is fenced.
        await this.d.evidence.saveResult(job, observation.output);
      }
      if (accepted) await apply({ type: "provider-accepted", lease: token, receipt: accepted });
      switch (observation.status) {
        case "succeeded": {
          const saved = await this.d.evidence.readResult(job);
          assert(saved, "Result missing after persistence");
          return complete((await read()).job, saved);
        }
        case "failed":
        case "canceled":
          await apply({ type: "provider-failed", lease: token, status: observation.status });
          return (await read()).job;
        case "unknown":
          await apply({ type: "unknown", lease: token });
          return release();
        case "running":
          return release();
      }
    };
    try {
      let current = (await read()).job;
      let receipt: DraftProviderReceipt | null = await this.d.evidence.readProvider(current);
      if (!receipt && current.provider) {
        validateDraftProviderReceipt(current.provider, this.d.provider.name);
        await this.d.evidence.saveProvider(current, current.provider);
        receipt = current.provider;
      }
      if (receipt) {
        validateDraftProviderReceipt(receipt, this.d.provider.name);
        await apply({ type: "provider-accepted", lease: token, receipt });
        current = (await read()).job;
      }
      const result = await this.d.evidence.readResult(current);
      if (result) return await complete(current, result);
      if (current.state === "leased") {
        const loaded = await this.d.loadInput(structuredClone(current));
        // Copy before hashing/awaiting so an external loader cannot mutate the submitted input.
        let input: FrozenDurableDraftInput;
        try {
          validateDurableDraftInput(loaded, current.identity);
          input = { identity: structuredClone(loaded.identity), bytes: Buffer.from(loaded.bytes) };
          validateDurableDraftInput(input, current.identity);
        }
        catch (error) {
          await apply({ type: "fail-before-submit", lease: token });
          throw error;
        }
        const submitting = await apply({ type: "begin-submission", lease: token });
        const lastCheck = (await read()).job;
        assert(lastCheck.state === "submitting" && lastCheck.lease?.ownerId === token.ownerId &&
          lastCheck.lease.epoch === token.epoch && lastCheck.lease.expiresAt > this.d.now(), "Submission lease lost");
        // Exactly one call site. No submission retry or provider fallback exists.
        const observation = await this.d.provider.submit(input);
        return await observe(submitting, observation);
      }
      if (receipt && this.d.provider.mode === "resumable") {
        const observation = await this.d.provider.poll({ ...receipt });
        return await observe(current, observation);
      }
      // Unknown without an ID, or a synchronous call without retained output:
      // no resubmission, polling guess, replacement provider, or implied failure.
      await apply({ type: "unknown", lease: token });
      return await release();
    } catch (error) {
      try {
        const current = (await read()).job;
        if (current.lease?.ownerId === token.ownerId && current.lease.epoch === token.epoch &&
          current.lease.expiresAt > this.d.now() && ["submitting", "submitted", "unknown"].includes(current.state)) {
          await apply({ type: "unknown", lease: token });
        }
      } catch (recordingError) {
        throw new AggregateError([error, recordingError], "Processing failed; journal outcome could not be recorded");
      }
      throw error;
    }
  }
}
