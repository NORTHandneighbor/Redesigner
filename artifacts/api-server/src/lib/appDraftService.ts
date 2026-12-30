import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  prepareDraftOnlyRender, executeDraftOnlyRender, sha256,
  type FrozenDraftInput,
} from "./draftOnlyRender.js";
import { savedPlanHash } from "./savedPlanExecution.js";
import { buildAppDraftPlan } from "./appDraftPlan.js";
import { DRAFT_SECTIONAL_POLICY } from "./draftSectionalConfiguration.js";
import { DRAFT_USER_BRIEF_POLICY_V1 } from "./draftUserRendererBrief.js";
import type { V2RendererCatalogCandidate } from "./designDirectorRendererV2.js";
import type { UnmeasuredLayoutProposal, LayoutProduct, CustomerLayoutProposal, CustomerLayoutProduct, PhotoAwareLayoutProposal } from "./roomLayoutPlan.js";
import type { PhotoRoomAnalysis, CustomerMeasurements, EffectiveMeasurements } from "./roomAnalysisPhoto.js";
import type { ReferenceCapacity } from "./referenceCapacity.js";
import { saveCustomerSelection, prepareSavedCustomerSelection, type SavedSelection } from "./appCustomerSelection.js";
import { withCustomerPlacementOptions } from "./customerPlacementOptions.js";
import { beginCustomerRoomAnalysis, finishCustomerRoomAnalysis, updateSavedMeasurements, updateSavedArrangement } from "./customerRoomAnalysisFlow.js";
import { correctedRoomAnalysis, eligibleCabinetry, type HomeownerObjectCorrection } from "./homeownerObjectCorrections.js";
import type { SavedArrangementUpdate } from "@workspace/api-zod";
import { validateSavedReplacementRoles } from "./customerReplacementPlanning.js";
import { DraftReviewService } from "./draftReviewService.js";
import type { SaveDraftCorrections, CreateDraftRevision } from "@workspace/api-zod";
import type { renderDraftRevision } from "./draftRevisionRenderer.js";
import type { GuidedRevisionInput, GuidedRevisionProduct } from "@workspace/api-zod";
import type { CustomerChangeCategoryId } from "@workspace/catalog-browser";

export interface DraftPrepareInput {
  storageKey: string; sourceToken: string; roomType: string; direction: string;
  customerFlow?: boolean;
  customerProjectId?: string;
  changeCategories?: CustomerChangeCategoryId[];
  keepCategories?: CustomerChangeCategoryId[];
  customerAutoFlow?: boolean;
  measurements?: CustomerMeasurements;
  architectureRequest?: string;
  products: Array<{ productId: string; placementIntent: string; productSource?: "catalog" | "customer_find" }>;
}
export interface DraftState {
  id: string; status: "analysis-required" | "analyzing" | "analysis-failed" | "layout-review" | "prepared" | "rendering" | "draft-review-required" | "stopped" | "interrupted";
  approved: boolean; estimatedFit: true; products: Array<{ productId?: string; name: string; placementIntent?: string; preference?: string; referenceAvailable?: boolean; productSource?: "catalog" | "customer_find"; shopUrl?: string | null; price?: number | null; currency?: string | null }>;
  changeCategories?: CustomerChangeCategoryId[];
  keepCategories?: CustomerChangeCategoryId[];
  customerAutoFlow?: boolean;
  customerProjectId?: string;
  roomType?: string; direction?: string;
  compilerWordCount?: number;
  proposal?: CustomerLayoutProposal;
  roomAnalysis?: PhotoRoomAnalysis;
  arrangementRevision?: number;
  omittedProductIds?: string[];
  objectCorrections?: HomeownerObjectCorrection[];
  correctionOptions?: Array<Omit<HomeownerObjectCorrection["originalObservation"], "id"> & { observationId: string }>;
  measurements?: CustomerMeasurements;
  effectiveMeasurements?: EffectiveMeasurements;
  architectureRequest?: string;
  analysisError?: string;
  analysisAttempt?: number;
  referenceCapacity?: ReferenceCapacity;
  executeBefore?: number;
  createdAt: string; error?: string; instance?: string;
}
export interface AppDraftDependencies {
  read(id: string, file: string): Promise<Buffer>;
  write(id: string, file: string, bytes: Buffer, exclusive?: boolean): Promise<void>;
  source(key: string): Promise<Buffer>;
  product(id: string): Promise<{ candidate: V2RendererCatalogCandidate & { id: string }; bytes: Buffer }>;
  selection?(id: string): Promise<CustomerCatalogSelection>;
  findSelection?(projectId: string, id: string): Promise<CustomerCatalogSelection>;
  proposeLayout?(products: Array<LayoutProduct & { id: string; placementPreference?: string; configurationGuidance?: string[] }>): Promise<UnmeasuredLayoutProposal>;
  analyzeRoom?(input: { id: string; sourceSha256: string; roomType: string; attempt: number }): Promise<PhotoRoomAnalysis | null>;
  planRoom?(analysis: PhotoRoomAnalysis, measurements: EffectiveMeasurements, products: CustomerLayoutProduct[], architectureRequest: string, changeCategories?: CustomerChangeCategoryId[], keepCategories?: CustomerChangeCategoryId[]): Promise<PhotoAwareLayoutProposal>;
  execute?: typeof executeDraftOnlyRender;
  revise?: typeof renderDraftRevision;
  writeReview?(id: string, expectedVersion: number, bytes: Buffer): Promise<void>;
  revisionCatalog?(): Promise<GuidedRevisionProduct[]>;
}
export interface CustomerCatalogSelection {
  productSource?: "catalog" | "customer_find";
  findSnapshot?: Record<string, unknown>;
  dimensionProvenance?: "customer-supplied" | "product-page" | "unknown";
  candidate: V2RendererCatalogCandidate & { id: string };
  references: Array<{ bytes?: Buffer; error?: string }>;
  widthIn?: number | null; depthIn?: number | null; heightIn?: number | null;
}
export type Manifest = Omit<FrozenDraftInput, "outputDir" | "source" | "products" | "additionalReferences"> & {
  source: { sha256: string };
  products: Array<{ candidate: V2RendererCatalogCandidate & { id: string }; sha256: string; file?: string }>;
  additionalReferences?: Array<{ productId: string; sha256: string; file?: string }>;
};
const json = (x: unknown) => Buffer.from(JSON.stringify(x, null, 2) + "\n");
const png = async (bytes: Buffer) => {
  if (bytes.length > 12 * 1024 * 1024) throw new Error("Photo exceeds 12 MB.");
  const image = sharp(bytes, { failOn: "error", limitInputPixels: 20_000_000 });
  const meta = await image.metadata();
  if (!["png", "jpeg", "webp", "heif"].includes(meta.format ?? "")) throw new Error("Use a PNG, JPEG, WebP, or iPhone HEIC photo.");
  // Decode/orient without cropping/resizing. Original uploaded bytes are also retained.
  return image.rotate().png().toBuffer();
};
export class AppDraftService {
  private readonly instance = randomUUID();
  private readonly edits = new Map<string, Promise<void>>();
  private readonly review: DraftReviewService;
  constructor(private readonly d: AppDraftDependencies) { this.review = new DraftReviewService(d); }
  getReview(id: string) { return this.review.get(id); }
  getRevisionOptions(id: string, revisionId: string) { return this.review.guidedOptions(id, revisionId); }
  prepareRevision(id: string, input: GuidedRevisionInput) {
    return this.edit(id, () => this.review.prepareGuided(id, input));
  }
  approveRevision(id: string, revisionId: string) {
    return this.edit(id, () => this.review.approve(id, revisionId));
  }
  saveCorrections(id: string, input: SaveDraftCorrections) {
    return this.edit(id, () => this.review.save(id, input));
  }
  claimRevision(id: string, input: CreateDraftRevision) {
    return this.edit(id, () => this.review.claim(id, input));
  }
  runRevision(id: string, revisionId: string) { return this.review.run(id, revisionId); }
  private async edit<T>(id: string, work: () => Promise<T>): Promise<T> {
    const previous = this.edits.get(id) ?? Promise.resolve();
    let release!: () => void;
    const done = new Promise<void>(resolve => { release = resolve; });
    this.edits.set(id, done);
    await previous;
    try { return await work(); }
    finally { release(); if (this.edits.get(id) === done) this.edits.delete(id); }
  }
  private async saveState(state: DraftState) {
    await this.d.write(state.id, "state.json", json(state), false);
  }
  async status(id: string): Promise<DraftState> {
    const state = JSON.parse((await this.d.read(id, "state.json")).toString()) as DraftState;
    // Read-only observation, NOT provider polling or recovery after process loss.
    if (state.status === "rendering" && state.instance !== this.instance)
      return { ...state, status: "interrupted", error: "Server restarted during this attempt. No retry or recovery is permitted." };
    if (state.status === "analyzing" && state.instance !== this.instance)
      return { ...state, status: "analysis-failed", analysisError: "Room analysis needs to be retried. The server restarted; nothing will resume automatically." };
    if (state.roomAnalysis && state.proposal?.items.some(i => "role" in i &&
      (i.role === "storage" || i.role === "media-storage"))) {
      state.correctionOptions = eligibleCabinetry(state.roomAnalysis.observations).map(({ id, ...f }) => ({ ...f, observationId: id }));
    }
    if (state.status === "layout-review" && state.roomAnalysis && state.proposal?.mode === "photo-aware") {
      const saved = JSON.parse((await this.d.read(id, "customer-selection.json")).toString()) as SavedSelection;
      return withCustomerPlacementOptions(state, saved);
    }
    return state;
  }
  private async frozen(id: string, outputDir: string): Promise<FrozenDraftInput> {
    const m = JSON.parse((await this.d.read(id, "input-manifest.json")).toString()) as Manifest;
    const source = { ...m.source, bytes: await this.d.read(id, "original-room.png") };
    const products = await Promise.all(m.products.map(async (p, i) => ({
      ...p, bytes: await this.d.read(id, p.file ?? `product-${i + 2}.png`),
    })));
    const additionalReferences = await Promise.all((m.additionalReferences ?? []).map(async (p, i) => ({
      ...p, bytes: await this.d.read(id, p.file ?? `reference-${m.products.length + 2 + i}.png`),
    })));
    return { ...m, source, products, additionalReferences: m.additionalReferences ? additionalReferences : undefined, outputDir };
  }
  async prepare(data: DraftPrepareInput): Promise<DraftState> {
    if (data.customerFlow) return saveCustomerSelection(this.d, data, png);
    const id = randomUUID();
    const temp = await mkdtemp(path.join(tmpdir(), "app-draft-"));
    try {
      const original = await this.d.source(data.storageKey);
      const sourceBytes = await png(original);
      const products = [];
      for (const p of data.products) {
        const resolved = await this.d.product(p.productId);
        products.push({ ...resolved, bytes: await png(resolved.bytes), placementIntent: p.placementIntent });
      }
      const plan = buildAppDraftPlan(data.roomType, data.direction, products);
      const input: FrozenDraftInput = {
        outputDir: path.join(temp, "prepared"), plan, expectedPlanHash: savedPlanHash(plan),
        userPlacementIntents: data.products.map(p => p.placementIntent),
        sectionalConfigurationPolicy: DRAFT_SECTIONAL_POLICY,
        userAuthoredDraftBrief: DRAFT_USER_BRIEF_POLICY_V1,
        source: { bytes: sourceBytes, sha256: sha256(sourceBytes) },
        products: products.map(p => ({ candidate: p.candidate, bytes: p.bytes, sha256: sha256(p.bytes) })),
      };
      const prepared = await prepareDraftOnlyRender(input); // compiler/request checks only, zero providers
      const manifest: Manifest = {
        plan, expectedPlanHash: input.expectedPlanHash, userPlacementIntents: input.userPlacementIntents,
        sectionalConfigurationPolicy: input.sectionalConfigurationPolicy,
        userAuthoredDraftBrief: input.userAuthoredDraftBrief,
        source: { sha256: input.source.sha256 },
        products: input.products.map(p => ({ candidate: p.candidate, sha256: p.sha256 })),
      };
      await this.d.write(id, "source-upload.bin", original);
      await this.d.write(id, "input-manifest.json", json(manifest));
      for (const name of await readdir(input.outputDir))
        await this.d.write(id, name, await readFile(path.join(input.outputDir, name)));
      const state: DraftState = {
        id, status: "prepared", approved: false, estimatedFit: true,
        products: products.map(p => ({ name: p.candidate.name, placementIntent: p.placementIntent })),
        roomType: data.roomType, direction: data.direction, createdAt: new Date().toISOString(),
        compilerWordCount: prepared.compilation.wordCount,
        executeBefore: Number(data.sourceToken.split(".")[0]) * 1000,
      };
      await this.saveState(state);
      return state;
    } finally { await rm(temp, { recursive: true, force: true }); }
  }
  async prepareSelection(id: string, customerAutoFlow = false): Promise<DraftState> {
    return this.edit(id, async () => {
      const state = await this.status(id);
      return prepareSavedCustomerSelection(this.d, customerAutoFlow ? { ...state, customerAutoFlow: true } : state);
    });
  }
  async claimAnalysis(id: string): Promise<DraftState> {
    return this.edit(id, async () => beginCustomerRoomAnalysis(this.d, await this.status(id), this.instance));
  }
  async runAnalysis(claim: DraftState): Promise<void> {
    return finishCustomerRoomAnalysis(this.d, claim, this.instance);
  }
  async updateMeasurements(id: string, measurements: CustomerMeasurements): Promise<DraftState> {
    return this.edit(id, async () => updateSavedMeasurements(this.d, await this.status(id), measurements));
  }
  async updateArrangement(id: string, input: SavedArrangementUpdate): Promise<DraftState> {
    return this.edit(id, async () => updateSavedArrangement(this.d, await this.status(id), input));
  }
  async claim(id: string): Promise<DraftState> {
    const state = await this.status(id);
    if (state.status !== "prepared") throw new Error("This draft attempt cannot be resubmitted.");
    if (!Number.isFinite(state.executeBefore) || Date.now() > state.executeBefore!)
      throw new Error("Upload authorization expired; upload the photo again for a new draft.");
    const manifest = JSON.parse((await this.d.read(id, "input-manifest.json")).toString()) as Manifest;
    if (manifest.customerSelection && !manifest.customerRoomContext)
      throw new Error("This customer selection needs photo analysis before image generation. Its saved preparation remains unchanged.");
    if (manifest.customerRoomContext) {
      const context = manifest.customerRoomContext;
      validateSavedReplacementRoles(correctedRoomAnalysis(context.roomAnalysis, context.objectCorrections).observations, manifest.products.map(p => ({
        ...p.candidate, placementPreference: context.proposal.items.find(i => i.productId === p.candidate.id)?.preference,
      })), context.proposal, context.changeCategories as import("@workspace/catalog-browser").CustomerChangeCategoryId[] | undefined,
        context.keepCategories as import("@workspace/catalog-browser").CustomerChangeCategoryId[] | undefined);
    }
    if (manifest.sectionalConfigurationPolicy !== DRAFT_SECTIONAL_POLICY)
      throw new Error("This preparation predates sectional configuration locks. Prepare a new draft; the saved evidence is unchanged.");
    // Atomic, persistent object-creation precondition protects double click/multi-process/reload.
    await this.d.write(id, "execution-claim.json", json({
      instance: this.instance, claimedAt: new Date().toISOString(),
      maximumAttempts: 1, recoveryProhibited: true,
    }));
    const next: DraftState = { ...state, status: "rendering", instance: this.instance };
    await this.saveState(next);
    return next;
  }
  /** Called once by the explicit execute handler. Never registered with a queue/worker. */
  async run(claim: DraftState): Promise<void> {
    const current = await this.status(claim.id);
    if (current.status !== "rendering" || current.instance !== this.instance) return;
    try {
      await this.d.write(claim.id, "continuation-claim.json", json({ instance: this.instance }));
    } catch { return; } // Already continued: do not overwrite a successful/failed state.
    const temp = await mkdtemp(path.join(tmpdir(), "app-draft-run-"));
    const outputDir = path.join(temp, "evidence");
    let retainedInStorage = false;
    try {
      const input = await this.frozen(claim.id, outputDir);
      const prepared = await prepareDraftOnlyRender(input);
      if (prepared.body !== (await this.d.read(claim.id, "outbound-request-body.json")).toString())
        throw new Error("Prepared request changed. Attempt stopped before dispatch.");
      prepared.beforeDispatch = () => this.d.write(claim.id, "provider-dispatch.json", json({
        bodySha256: prepared.bodySha256, claimedAt: new Date().toISOString(),
        maximumAttempts: 1, recoveryProhibited: true,
      }));
      const receipt = await (this.d.execute ?? executeDraftOnlyRender)(prepared);
      // Preserve raw provider bytes/evidence before any optional PNG download conversion.
      for (const name of await readdir(outputDir)) {
        if (["dispatch-lock.json", "outbound-request-receipt.json", "completion-receipt.json"].includes(name) ||
            name.startsWith("prediction-") || name.startsWith("draft."))
          await this.d.write(claim.id, name, await readFile(path.join(outputDir, name)));
      }
      if (receipt.imageFile !== "draft.png") {
        const raw = await readFile(path.join(outputDir, receipt.imageFile));
        await this.d.write(claim.id, "draft.png", await sharp(raw).png().toBuffer());
      }
      await this.saveState({ ...claim, status: "draft-review-required" });
      retainedInStorage = true;
    } catch (error) {
      // Retain failure/dispatch/prediction evidence even on ambiguous transport failure.
      for (const name of await readdir(outputDir).catch(() => [])) {
        if (name.startsWith("failure-") || name.startsWith("prediction-") ||
            ["dispatch-lock.json", "outbound-request-receipt.json"].includes(name)) {
          await this.d.write(claim.id, name, await readFile(path.join(outputDir, name))).catch(() => {});
        }
      }
      await this.saveState({ ...claim, status: "stopped",
        error: `Draft attempt stopped: ${error instanceof Error ? error.message.slice(0, 400) : "Execution failed"}. No automatic retry, correction, grading or recovery.` });
    } finally {
      // Failed persistence must not discard the only raw returned image/receipt.
      // Retained local diagnostics are operator-only; never scanned/recovered.
      if (retainedInStorage) await rm(temp, { recursive: true, force: true });
    }
  }
}