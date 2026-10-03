import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { DraftReview, DraftRevision, SaveDraftCorrections, CreateDraftRevision, GuidedRevisionInput } from "@workspace/api-zod";
import type { AppDraftDependencies, DraftState, Manifest } from "./appDraftService.js";
import { sha256 } from "./draftOnlyRender.js";
import { correctedRoomAnalysis } from "./homeownerObjectCorrections.js";
import { renderDraftRevision, revisionRequestBody, compositeRevision, type RevisionRenderInput } from "./draftRevisionRenderer.js";
import { prepareGuidedArrangement, revisionOptions } from "./guidedRevision.js";

const json = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2));
const labels = { move: "Move", "resize-reposition": "Resize/reposition", remove: "Remove", restore: "Restore",
  "wrong-product": "Match saved product photo", orientation: "Fix orientation", scale: "Fix scale", other: "Other correction" };
export class DraftReviewService {
  private readonly instance = randomUUID();
  constructor(private readonly d: AppDraftDependencies) {}
  private async root(id: string): Promise<DraftState> {
    const root = JSON.parse((await this.d.read(id, "state.json")).toString()) as DraftState;
    assert.equal(root.status, "draft-review-required", "A successfully rendered draft is required");
    return root;
  }
  async get(id: string): Promise<DraftReview> {
    const root = await this.root(id);
    let bytes: Buffer | undefined;
    try { bytes = await this.d.read(id, "review-state.json"); } catch (error) {
      // Only an absent review journal can bootstrap the historical successful image.
      const e = error as { code?: string | number; name?: string; message?: string };
      if (!["404", "ENOENT"].includes(String(e.code)) && e.name !== "ObjectNotFoundError" &&
        !/^(Missing|Not found)$/i.test(e.message ?? "")) throw error;
    }
    if (!bytes) {
      const m = JSON.parse((await this.d.read(id, "input-manifest.json")).toString()) as Manifest;
      const base = await this.d.read(id, "draft.png");
      return { version: 0, requests: [], revisions: [{
        id: "draft-1", number: 1, status: "rendered", approved: root.approved,
        assetName: "draft.png", imageSha256: sha256(base), createdAt: root.createdAt,
        productIds: m.products.map(p => p.candidate.id),
      }] };
    }
    const review = JSON.parse(bytes.toString()) as DraftReview;
    for (const rev of review.revisions) if (rev.status === "rendering" && rev.instance !== this.instance) {
      rev.status = "interrupted"; rev.error = "Server restarted. No retry or recovery was made. Save a new correction request before another paid attempt.";
    }
    return review;
  }
  private available(review: DraftReview) {
    assert(!review.revisions.some(r => r.status === "rendering"), "A revision is already rendering");
  }
  private async commit(id: string, review: DraftReview) {
    review.version++;
    if (this.d.writeReview) await this.d.writeReview(id, review.version - 1, json(review));
    else await this.d.write(id, "review-state.json", json(review), false);
    return review;
  }
  async approve(id: string, revisionId: string) {
    const review = await this.get(id); this.available(review);
    const revision = review.revisions.find(r => r.id === revisionId && r.status === "rendered");
    assert(revision?.assetName, "Only a rendered revision can be approved");
    if (revision.approved) return review;
    revision.approved = true; revision.approvedAt = new Date().toISOString();
    await this.d.write(id, `review-approval-${randomUUID()}.json`, json({ revisionId, approvedAt: revision.approvedAt }));
    return this.commit(id, review);
  }
  async save(id: string, input: SaveDraftCorrections) {
    const review = await this.get(id); this.available(review);
    assert.equal(input.expectedVersion, review.version, "Review changed; reload before saving");
    const base = review.revisions.find(r => r.id === input.baseRevisionId && r.status === "rendered");
    assert(base, "Correction base is not a rendered draft");
    const root = await this.root(id);
    assert(input.corrections.length > 0 && input.corrections.length <= 20, "Choose one to twenty corrections");
    for (const c of input.corrections) {
      assert(c.kind in labels && c.text.trim() && c.text.length <= 1000, "Invalid correction text or type");
      assert(c.productId === null || base.productIds.includes(c.productId), "Product is not in this revision");
      assert(["restore", "other"].includes(c.kind) || c.productId, "Choose the product to change");
      assert(typeof c.architectureChange === "boolean", "Architectural consent must be explicit");
      const r = c.region;
      assert([r.x, r.y, r.width, r.height].every(Number.isFinite) &&
        r.x >= 0 && r.y >= 0 && r.width >= .005 && r.height >= .005 &&
        r.x + r.width <= 1.000001 && r.y + r.height <= 1.000001, "Mark a valid correction area");
      assert(c.architectureChange || !/\b(?:remove|move|replace|alter|change|resize)\s+(?:(?:the|existing|original|permanent|all)\s+){0,3}(?:walls?|windows?|doors?|ceiling|flooring|built-ins?|millwork)\b/i.test(c.text),
        "Architectural changes require explicit consent; all other architecture stays locked");
    }
    const changed = new Set(input.corrections.map(c => c.productId).filter(Boolean));
    const summary = input.corrections.map(c => `${labels[c.kind]}${c.productId ? ` ${root.products.find(p => p.productId === c.productId)?.name ?? c.productId}` : ""}: ${c.text}` +
      (c.architectureChange ? " (Explicit architectural exception in marked area only)" : ""));
    for (const p of root.products) if (p.productId && base.productIds.includes(p.productId) && !changed.has(p.productId))
      summary.push(`Keep ${p.name} unchanged`);
    summary.push("Keep all unrequested objects and architecture unchanged; preserve pixels outside marked areas.");
    const request = { id: randomUUID(), createdAt: new Date().toISOString(), baseRevisionId: base.id,
      corrections: structuredClone(input.corrections), summary };
    // Required changed references + original evidence must fit before any paid claim.
    assert(1 + new Set(input.corrections.filter(c => c.productId && c.kind !== "remove").map(c => c.productId)).size <= 7,
      "Too many changed product references for one edit; split the correction request");
    await this.d.write(id, `review-request-${request.id}.json`, json(request));
    review.requests.push(request); review.currentRequestId = request.id;
    return this.commit(id, review);
  }
  async guidedOptions(id: string, baseRevisionId: string) {
    const root = await this.root(id), review = await this.get(id);
    const m = JSON.parse((await this.d.read(id, "input-manifest.json")).toString()) as Manifest;
    return revisionOptions(this.d, id, root, m, review, baseRevisionId);
  }
  async prepareGuided(id: string, input: GuidedRevisionInput) {
    const review = await this.get(id); this.available(review);
    assert.equal(input.expectedVersion, review.version, "The saved draft changed. Reload before preparing");
    const root = await this.root(id);
    const m = JSON.parse((await this.d.read(id, "input-manifest.json")).toString()) as Manifest;
    const requestId = randomUUID();
    const result = await prepareGuidedArrangement(this.d, id, requestId, root, m, review, input);
    const request = { id: requestId, createdAt: new Date().toISOString(), baseRevisionId: input.baseRevisionId, ...result };
    await this.d.write(id, `review-request-${request.id}.json`, json(request));
    review.requests.push(request); review.currentRequestId = request.id;
    return this.commit(id, review);
  }
  private async renderInput(id: string, review: DraftReview, revision: DraftRevision): Promise<RevisionRenderInput> {
    const request = review.requests.find(r => r.id === revision.correctionSetId);
    const baseRev = review.revisions.find(r => r.id === revision.baseRevisionId && r.status === "rendered");
    assert(request && baseRev?.assetName, "Saved correction evidence is missing");
    assert.deepEqual(request, JSON.parse((await this.d.read(id, `review-request-${request.id}.json`)).toString()),
      "Saved correction request changed");
    const m = JSON.parse((await this.d.read(id, "input-manifest.json")).toString()) as Manifest;
    const original = await this.d.read(id, "original-room.png");
    assert.equal(sha256(original), m.source.sha256, "Original room changed");
    const base = await this.d.read(id, baseRev.assetName);
    assert.equal(sha256(base), baseRev.imageSha256, "Previous draft changed");
    const changedIds = new Set(request.corrections.filter(c => c.kind !== "remove").map(c => c.productId));
    const references = [];
    if (request.preparedArrangement) {
      assert.equal(request.preparedArrangement.architectureLocked, true, "Architecture must remain locked");
      for (const p of request.preparedArrangement.products) {
        if (!changedIds.has(p.productId)) continue;
        assert(p.referenceName && p.referenceSha256 && p.candidate, "Prepared product reference missing");
        const bytes = await this.d.read(id, p.referenceName);
        assert.equal(sha256(bytes), p.referenceSha256, "Prepared product reference changed");
        references.push({ productId: p.productId, name: p.name,
          candidate: p.candidate as unknown as Manifest["products"][number]["candidate"], bytes });
      }
      return { base, original, references, request, architectureLocks: request.preparedArrangement.inheritedContext };
    }
    for (const [i, p] of m.products.entries()) {
      const bytes = await this.d.read(id, `product-${i + 2}.png`);
      assert.equal(sha256(bytes), p.sha256, "Saved product reference changed");
      if (changedIds.has(p.candidate.id)) references.push({ productId: p.candidate.id, name: p.candidate.name, candidate: p.candidate, bytes });
    }
    for (const [i, p] of (m.additionalReferences ?? []).entries()) {
      const bytes = await this.d.read(id, `reference-${m.products.length + 2 + i}.png`);
      assert.equal(sha256(bytes), p.sha256, "Saved additional product reference changed");
      if (changedIds.has(p.productId)) references.push({ productId: p.productId,
        name: `${m.products.find(x => x.candidate.id === p.productId)?.candidate.name ?? p.productId} detail`,
        candidate: m.products.find(x => x.candidate.id === p.productId)?.candidate, bytes });
    }
    const ctx = m.customerRoomContext;
    return { base, original, references, request, architectureLocks: ctx ? {
      observations: correctedRoomAnalysis(ctx.roomAnalysis, ctx.objectCorrections).observations,
      measurements: ctx.measurements, existingArchitectureRequest: ctx.architectureRequest,
    } : { preserveBaseAndOriginalArchitecture: true } };
  }
  async claim(id: string, input: CreateDraftRevision) {
    const review = await this.get(id); this.available(review);
    assert.equal(input.expectedVersion, review.version, "Review changed; read the summary again");
    assert.equal(input.correctionSetId, review.currentRequestId, "Only the current saved correction summary can be rendered");
    const request = review.requests.find(r => r.id === input.correctionSetId);
    assert(request, "Save corrections before creating a revised picture");
    if (request.preparedArrangement) assert.equal(input.arrangementAccepted, true, "Review the revised arrangement before authorizing one render");
    assert(!review.revisions.some(r => r.correctionSetId === request.id), "This correction request was already attempted; no retry");
    // The authenticated saved-draft capability authorizes a correction to its
    // retained image. Do not force a fresh upload/selection after upload-token expiry.
    const base = review.revisions.find(r => r.id === request.baseRevisionId && r.status === "rendered");
    assert(base, "Requested base draft is unavailable");
    const removed = new Set(request.corrections.filter(c => c.kind === "remove").map(c => c.productId));
    const revision: DraftRevision = { id: randomUUID(), number: review.revisions.length + 1, status: "rendering",
      approved: false, createdAt: new Date().toISOString(), instance: this.instance,
       baseRevisionId: base.id, correctionSetId: request.id,
       productIds: request.preparedArrangement?.products.map(p => p.productId) ?? base.productIds.filter(id => !removed.has(id)) };
    const inputData = await this.renderInput(id, review, revision);
    const body = await revisionRequestBody(inputData); // provider-free preflight
    // Persistent exclusive claim covers multiple processes, duplicate clicks and reloads.
    await this.d.write(id, `revision-claim-${request.id}.json`, json({ revision, maximumAttempts: 1 }));
    await this.d.write(id, `revision-${revision.id}-request.json`, Buffer.from(body));
    await this.d.write(id, `revision-${revision.id}-manifest.json`, json({
      revision, baseSha256: sha256(inputData.base), originalSha256: sha256(inputData.original),
      requestBodySha256: sha256(body), request, architectureLocks: inputData.architectureLocks,
      references: inputData.references.map(p => ({ productId: p.productId, sha256: sha256(p.bytes) })),
    }));
    review.revisions.push(revision);
    return this.commit(id, review);
  }
  async run(id: string, revisionId: string) {
    const review = await this.get(id), revision = review.revisions.find(r => r.id === revisionId);
    if (!revision || revision.status !== "rendering" || revision.instance !== this.instance) return;
    try { await this.d.write(id, `revision-${revision.id}-continuation.json`, json({ instance: this.instance })); }
    catch { return; }
    try {
      const input = await this.renderInput(id, review, revision);
      const expectedBody = (await this.d.read(id, `revision-${revision.id}-request.json`)).toString();
      let dispatched = false;
      const result = await (this.d.revise ?? renderDraftRevision)(input, async body => {
        assert.equal(body, expectedBody, "Paid revision differs from saved summary and references");
        await this.d.write(id, `revision-${revision.id}-dispatch.json`, json({ requestBodySha256: sha256(body), maximumAttempts: 1 }));
        dispatched = true;
      }, prediction => this.d.write(id, `revision-${revision.id}-prediction-${randomUUID()}.json`, json(prediction)));
      assert(dispatched, "Renderer bypassed explicit submission boundary");
      // Preserve raw provider evidence separately; never overwrite the base or initial draft.
      await this.d.write(id, `revision-${revision.id}-raw.bin`, result.bytes);
      const bytes = await compositeRevision(input.base, result.bytes, input.request);
      revision.assetName = `revision-${revision.id}.png`;
      await this.d.write(id, revision.assetName, bytes);
      revision.imageSha256 = sha256(bytes); revision.status = "rendered";
      await this.d.write(id, `revision-${revision.id}-completion.json`, json({ revision, requestBodySha256: sha256(expectedBody) }));
    } catch (error) {
      revision.status = "stopped";
      revision.error = `Revision stopped: ${error instanceof Error ? error.message.slice(0, 400) : "Unknown error"}. No automatic retry or recovery. Previous drafts are unchanged.`;
      await this.d.write(id, `revision-${revision.id}-failure.json`, json({ error: revision.error })).catch(() => {});
    }
    await this.commit(id, review);
  }
}