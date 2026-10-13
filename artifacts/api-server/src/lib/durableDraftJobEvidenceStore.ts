import assert from "node:assert/strict";
import {
  validateDurableDraftJob, type DurableDraftJob, type DurableDraftIdentity, type DraftProviderReceipt,
} from "./durableDraftJob.js";
import {
  exactDraftFields, validateDraftProviderReceipt, validateDurableDraftOutput, type DurableDraftOutput,
} from "./durableDraftProvider.js";

/** Adapter must implement atomic create-if-absent; ambiguous writes must throw.
 * No cloud adapter is supplied or registered in Phase 2. */
export interface DurableDraftEvidenceStorage {
  read(key: string): Promise<Buffer | null>;
  create(key: string, bytes: Buffer): Promise<boolean>;
}
interface ProviderEvidence { version: 1; identity: DurableDraftIdentity; receipt: DraftProviderReceipt }
interface ResultEvidence { version: 1; identity: DurableDraftIdentity; artifactName: string; sha256: string }
export class DurableDraftEvidenceConflictError extends Error {
  constructor() { super("Conflicting immutable draft evidence"); this.name = "DurableDraftEvidenceConflictError"; }
}
function identity(job: DurableDraftJob): DurableDraftIdentity {
  validateDurableDraftJob(job);
  const { draftId, attemptId, operation, inputSha256 } = job.identity;
  return { draftId, attemptId, operation, inputSha256 };
}
function prefix(job: DurableDraftJob): string {
  identity(job);
  return `durable-draft-evidence/v1/${job.id}/`;
}
function parse<T extends ProviderEvidence | ResultEvidence>(bytes: Buffer, job: DurableDraftJob, fields: string[]): T {
  assert(bytes.length <= 32_768, "Evidence metadata exceeds budget");
  const saved = JSON.parse(bytes.toString()) as T;
  exactDraftFields(saved, fields);
  assert.equal(saved.version, 1, "Unsupported evidence version");
  assert.deepEqual(saved.identity, identity(job), "Evidence attempt/input identity mismatch");
  return saved;
}
/** Append-only receipts and output. Stale workers may preserve authentic returned
 * evidence, but this store cannot grant ownership or complete the journal. */
export class DurableDraftJobEvidenceStore {
  constructor(private readonly storage: DurableDraftEvidenceStorage) {}
  private async putOnce(key: string, bytes: Buffer): Promise<void> {
    await this.storage.create(key, Buffer.from(bytes));
    const saved = await this.storage.read(key);
    assert(saved, "Evidence was not durably readable after create");
    if (!saved.equals(bytes)) throw new DurableDraftEvidenceConflictError();
  }
  async readProvider(job: DurableDraftJob): Promise<DraftProviderReceipt | null> {
    const saved = await this.storage.read(`${prefix(job)}provider.json`);
    if (!saved) return null;
    const evidence = parse<ProviderEvidence>(saved, job, ["version", "identity", "receipt"]);
    validateDraftProviderReceipt(evidence.receipt);
    if (job.provider) assert.deepEqual(evidence.receipt, job.provider, "Journal/provider evidence mismatch");
    return { ...evidence.receipt };
  }
  async saveProvider(job: DurableDraftJob, receipt: DraftProviderReceipt): Promise<void> {
    assert(["submitting", "submitted", "unknown"].includes(job.state), "No authorized submission for provider evidence");
    validateDraftProviderReceipt(receipt);
    if (job.provider) assert.deepEqual(receipt, job.provider, "Provider identity changed");
    const record: ProviderEvidence = { version: 1, identity: identity(job),
      receipt: { provider: receipt.provider, requestId: receipt.requestId } };
    await this.putOnce(`${prefix(job)}provider.json`, Buffer.from(JSON.stringify(record)));
  }
  async readResult(job: DurableDraftJob): Promise<DurableDraftOutput | null> {
    const base = prefix(job), saved = await this.storage.read(`${base}result.json`);
    if (!saved) return null;
    const evidence = parse<ResultEvidence>(saved, job, ["version", "identity", "artifactName", "sha256"]);
    // Validate the name/hash BEFORE using them to construct a storage key.
    assert(typeof evidence.artifactName === "string" && /^[a-z0-9][a-z0-9.-]{0,199}$/.test(evidence.artifactName) &&
      !evidence.artifactName.includes(".."), "Invalid artifact name");
    assert(typeof evidence.sha256 === "string" && /^[0-9a-f]{64}$/.test(evidence.sha256), "Invalid artifact hash");
    const bytes = await this.storage.read(`${base}artifacts/${evidence.sha256}-${evidence.artifactName}`);
    assert(bytes, "Result evidence references missing bytes");
    const result = { artifactName: evidence.artifactName, sha256: evidence.sha256, bytes: Buffer.from(bytes) };
    validateDurableDraftOutput(result);
    if (job.result) assert.deepEqual({ artifactName: result.artifactName, sha256: result.sha256 }, job.result,
      "Journal/result evidence mismatch");
    return result;
  }
  async saveResult(job: DurableDraftJob, output: DurableDraftOutput): Promise<void> {
    assert(["submitting", "submitted", "unknown"].includes(job.state), "No authorized submission for result evidence");
    validateDurableDraftOutput(output);
    const record: ResultEvidence = { version: 1, identity: identity(job),
      artifactName: output.artifactName, sha256: output.sha256 };
    const base = prefix(job);
    const existing = await this.readResult(job);
    if (existing && (existing.artifactName !== output.artifactName || existing.sha256 !== output.sha256))
      throw new DurableDraftEvidenceConflictError();
    await this.putOnce(`${base}artifacts/${output.sha256}-${output.artifactName}`, output.bytes);
    await this.putOnce(`${base}result.json`, Buffer.from(JSON.stringify(record)));
    await this.readResult(job); // Verify metadata and bytes together, not just successful upload acknowledgments.
  }
}
