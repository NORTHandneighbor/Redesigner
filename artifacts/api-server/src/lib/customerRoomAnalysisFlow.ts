import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AppDraftDependencies, DraftState } from "./appDraftService.js";
import { validateProposal, type SavedSelection } from "./appCustomerSelection.js";
import { proposePhotoAwareRoomLayout } from "./roomLayoutPlan.js";
import { CUSTOMER_PHOTO_POLICY, applyCustomerMeasurements, validateCustomerMeasurements, validatePhotoObservations, type CustomerMeasurements, type PhotoRoomAnalysis } from "./roomAnalysisPhoto.js";
import { catalogConfigurationGuidance } from "./draftSectionalConfiguration.js";
import { sha256 } from "./draftOnlyRender.js";
import { correctedRoomAnalysis, eligibleCabinetry } from "./homeownerObjectCorrections.js";
import { selectionWithCurrentNotes } from "./savedArrangementPreferences.js";
import { withCustomerPlacementOptions } from "./customerPlacementOptions.js";
import type { SavedArrangementUpdate } from "@workspace/api-zod";
import { logger } from "./logger.js";
import { roomTypeFallbackAnalysis } from "./roomTypeFallbackAnalysis.js";
import { resolveCustomerAutoLayout } from "./customerAutoLayout.js";
const json = (x: unknown) => Buffer.from(JSON.stringify(x, null, 2) + "\n");
const savedSelection = async (d: AppDraftDependencies, id: string): Promise<SavedSelection> =>
  JSON.parse((await d.read(id, "customer-selection.json")).toString());
async function editable(d: AppDraftDependencies, state: DraftState): Promise<DraftState> {
  if (state.status === "analyzing" || state.status === "rendering")
    throw new Error("This selection already has an active attempt. Read its status before changing it.");
  const saved = await savedSelection(d, state.id); // legacy evidence is not a customer selection
  if (["analysis-required", "analysis-failed", "layout-review"].includes(state.status)) return state;
  // Never overwrite a frozen request, result, or historical evidence.
  const id = randomUUID();
  const files = new Set(["source-upload.bin", "original-room.png", "customer-selection.json",
    ...saved.products.flatMap(p => p.references.filter(r => r.sha256).map(r => r.file))]);
  for (const file of files) await d.write(id, file, await d.read(state.id, file));
  const next: DraftState = { ...state, id, status: state.roomAnalysis ? "layout-review" : "analysis-required",
    createdAt: new Date().toISOString(), instance: undefined, error: undefined, compilerWordCount: undefined };
  await d.write(id, "state.json", json(next), false);
  return next;
}
async function replan(d: AppDraftDependencies, state: DraftState, saved: SavedSelection): Promise<DraftState> {
  const originalSelection = saved;
  saved = selectionWithCurrentNotes(saved, state);
  const analysis = state.roomAnalysis!;
  assert.equal(analysis.version, 2, "Customer analysis must use the photo-grounded contract");
  assert.equal(analysis.sourceSha256, saved.sourceSha256, "Room Analysis belongs to a different photograph");
  validatePhotoObservations(analysis.observations, { allowLegacy: analysis.policy !== CUSTOMER_PHOTO_POLICY });
  const effectiveMeasurements = applyCustomerMeasurements(analysis, state.measurements ?? {});
  const products = saved.products.map(p => ({ ...p.candidate, ...p.dimensions,
    ...state.measurements?.productDimensionsIn?.[p.candidate.id],
    placementPreference: p.preference, configurationGuidance: catalogConfigurationGuidance(p.candidate) }));
  const planningAnalysis = correctedRoomAnalysis(analysis, state.objectCorrections);
  const proposal = d.planRoom ? await d.planRoom(planningAnalysis, effectiveMeasurements, products, state.architectureRequest ?? "", saved.changeCategories, saved.keepCategories)
    : proposePhotoAwareRoomLayout(planningAnalysis, effectiveMeasurements, products, state.architectureRequest ?? "", saved.changeCategories, saved.keepCategories);
  validateProposal(proposal, saved);
  if (proposal.mode !== "photo-aware") throw new Error("Photo-informed planning is required; generic fallback is forbidden");
  for (const candidate of proposal.replacementCandidates) {
    const correction = state.objectCorrections?.find(c => c.classification === "removable" &&
      candidate.existingObjectIds.includes(c.observationId));
    if (correction) {
      candidate.classificationCorrection = correction;
      for (const item of proposal.items.filter(i => i.replacementCandidateId === candidate.id)) {
        item.warnings.push(`Only ${correction.observationId} is user-confirmed removable; the original photo observation is retained. Preserve the TV at its observed location, wall, openings, fixed architecture and camera. TV support and installation remain unverified.`);
      }
    }
  }
  for (const id of state.referenceCapacity?.missingProductIds ?? []) proposal.conflicts.push({
    code: "missing-reference", productIds: [id], blocking: true,
    message: `${saved.products.find(p => p.candidate.id === id)!.candidate.name}: a required product photo is missing. The item remains selected.`,
  });
  const activeProducts = saved.products.map(p => ({ productId: p.candidate.id, name: p.candidate.name, preference: p.preference,
      ...(p.productSource ? { productSource: p.productSource } : {}),
      placementIntent: proposal.items.find(i => i.productId === p.candidate.id)!.placementIntent,
      shopUrl: p.candidate.shopUrl ?? (typeof p.findSnapshot?.sourceUrl === "string" ? p.findSnapshot.sourceUrl : null),
      price: p.candidate.price ?? (typeof p.findSnapshot?.price === "number" ? p.findSnapshot.price : null),
      currency: typeof p.findSnapshot?.currency === "string" ? p.findSnapshot.currency : "USD",
      referenceAvailable: Boolean(p.references[0]?.sha256) }));
  return resolveCustomerAutoLayout(withCustomerPlacementOptions({ ...state, status: "layout-review", proposal, effectiveMeasurements, analysisError: undefined,
    changeCategories: saved.changeCategories ?? state.changeCategories,
    keepCategories: saved.keepCategories ?? state.keepCategories,
    products: state.products.map(p => activeProducts.find(a => a.productId === p.productId) ?? p) }, originalSelection));
}
export async function updateSavedArrangement(
  d: AppDraftDependencies, state: DraftState, input: SavedArrangementUpdate,
): Promise<DraftState> {
  // Edits cannot touch frozen evidence, active attempts or an unanalyzed room.
  assert.equal(state.status, "layout-review", "Only a saved arrangement in layout review can be edited");
  assert(state.roomAnalysis, "Saved Room Analysis is required; no automatic analysis");
  assert.equal(input.expectedRevision, state.arrangementRevision ?? 0, "Arrangement changed; reload before saving");
  assert((input.placements?.length ?? 0) + (input.objectCorrections?.length ?? 0) > 0 || input.omittedProductIds !== undefined, "No changes supplied");
  const saved = await savedSelection(d, state.id), next = structuredClone(state);
  const placements = input.placements ?? [], updates = input.objectCorrections ?? [];
  if (input.omittedProductIds !== undefined) {
    assert.equal(new Set(input.omittedProductIds).size, input.omittedProductIds.length, "Duplicate excluded products");
    assert(input.omittedProductIds.every(id => saved.products.some(p => p.candidate.id === id)), "Excluded product is not selected");
    assert(input.omittedProductIds.length < saved.products.length, "Keep at least one selected product in this arrangement");
    next.omittedProductIds = [...input.omittedProductIds];
  }
  assert.equal(new Set(placements.map(p => p.productId)).size, placements.length, "Duplicate product notes");
  assert.equal(new Set(updates.map(c => c.observationId)).size, updates.length, "Duplicate object corrections");
  for (const edit of placements) {
    assert(saved.products.some(p => p.candidate.id === edit.productId), "Product is not selected");
    assert(typeof edit.placementIntent === "string" && edit.placementIntent.length <= 500, "Placement notes cannot exceed 500 characters");
    const p = next.products.find(p => p.productId === edit.productId);
    assert(p, "Saved product metadata is missing");
    p.preference = edit.placementIntent;
  }
  next.objectCorrections ??= [];
  for (const edit of updates) {
    const original = eligibleCabinetry(state.roomAnalysis.observations).find(f => f.id === edit.observationId);
    assert(original, "Only the specifically identified media/storage cabinetry can be corrected");
    assert(["removable", "permanent", "unknown"].includes(edit.classification), "Invalid correction choice");
    next.objectCorrections = next.objectCorrections.filter(c => c.observationId !== edit.observationId);
    next.objectCorrections.push({ ...edit, provenance: "user-supplied", updatedAt: new Date().toISOString(),
      originalObservation: structuredClone(original) });
  }
  // Validate and compute everything before committing. A failed plan never
  // destroys analysis, measurements, notes or the previous accepted proposal.
  const planned = await replan(d, next, saved);
  planned.arrangementRevision = (state.arrangementRevision ?? 0) + 1;
  await d.write(state.id, `arrangement-review-${randomUUID()}.json`, json({
    sourceSha256: saved.sourceSha256, revision: planned.arrangementRevision,
    products: planned.products.map(p => ({ productId: p.productId, preference: p.preference })),
    objectCorrections: planned.objectCorrections, omittedProductIds: planned.omittedProductIds,
  }));
  await d.write(state.id, "state.json", json(planned), false);
  return planned;
}
export async function beginCustomerRoomAnalysis(d: AppDraftDependencies, state: DraftState, instance: string): Promise<DraftState> {
  if (state.roomAnalysis?.policy === CUSTOMER_PHOTO_POLICY && state.proposal?.mode === "photo-aware")
    throw new Error("This room is already analyzed. Update measurements to replan without another vision call.");
  const current = await editable(d, state);
  const saved = await savedSelection(d, current.id);
  const attempt = (current.analysisAttempt ?? 0) + 1;
  await d.write(current.id, `analysis-claim-${attempt}.json`, json({ attempt, sourceSha256: saved.sourceSha256 }));
  const next: DraftState = { ...current, status: "analyzing", instance, analysisAttempt: attempt,
    proposal: undefined, roomAnalysis: undefined, effectiveMeasurements: undefined, analysisError: undefined };
  await d.write(current.id, "state.json", json(next), false);
  return next;
}
export async function finishCustomerRoomAnalysis(d: AppDraftDependencies, claim: DraftState, instance: string): Promise<void> {
  const isCurrent = async () => {
    const state = JSON.parse((await d.read(claim.id, "state.json")).toString()) as DraftState;
    return state.status === "analyzing" && state.instance === instance && state.analysisAttempt === claim.analysisAttempt;
  };
  const current = JSON.parse((await d.read(claim.id, "state.json")).toString()) as DraftState;
  if (current.status !== "analyzing" || current.instance !== instance || current.analysisAttempt !== claim.analysisAttempt) return;
  try { await d.write(claim.id, `analysis-continuation-${claim.analysisAttempt}.json`, json({ attempt: claim.analysisAttempt })); }
  catch { return; }
  let visionFailed = false;
  try {
    const saved = await savedSelection(d, claim.id);
    const original = await d.read(claim.id, "original-room.png");
    assert.equal(sha256(original), saved.sourceSha256, "Saved photograph changed before analysis");
    if (!d.analyzeRoom) throw new Error("Room vision analysis is unavailable");
    let analysis: PhotoRoomAnalysis | null = null;
    try {
      analysis = await d.analyzeRoom({ id: claim.id, sourceSha256: saved.sourceSha256,
        roomType: saved.roomType, attempt: claim.analysisAttempt! });
    } catch (error) {
      visionFailed = true;
      logger.error({ draftId: claim.id, step: "room-analysis", err: error instanceof Error ? error.message : String(error) },
        "Customer room analysis failed");
    }
    if (!analysis) {
      visionFailed = true;
      logger.error({ draftId: claim.id, step: "room-analysis", roomType: saved.roomType },
        "Customer room analysis returned no observations; continuing with the selected room type");
      analysis = roomTypeFallbackAnalysis(saved.sourceSha256, saved.roomType);
    }
    const next = await replan(d, { ...claim, roomAnalysis: analysis }, saved);
    if (!await isCurrent()) return; // A newer explicit retry owns the state, not this stale continuation.
    await d.write(claim.id, `room-analysis-${claim.analysisAttempt}.json`, json(analysis));
    await d.write(claim.id, "state.json", json(next), false);
  } catch (error) {
    if (!await isCurrent()) return;
    logger.error({ draftId: claim.id, step: "room-analysis", err: error instanceof Error ? error.message : String(error) },
      "Customer room analysis failed");
    const saved = visionFailed ? await savedSelection(d, claim.id).catch(() => null) : null;
    if (saved) {
      try {
        const analysis = roomTypeFallbackAnalysis(saved.sourceSha256, saved.roomType);
        const next = await replan(d, { ...claim, roomAnalysis: analysis }, saved);
        if (!await isCurrent()) return;
        logger.error({ draftId: claim.id, step: "room-analysis-fallback", roomType: saved.roomType },
          "Customer redesign continued with the selected room type after room analysis failed");
        await d.write(claim.id, `room-analysis-${claim.analysisAttempt}.json`, json(analysis));
        await d.write(claim.id, "state.json", json(next), false);
        return;
      } catch (fallbackError) {
        logger.error({ draftId: claim.id, step: "room-analysis-fallback",
          err: fallbackError instanceof Error ? fallbackError.message : String(fallbackError) },
          "Customer room analysis fallback failed");
      }
    }
    await d.write(claim.id, "state.json", json({ ...claim, status: "analysis-failed",
      roomAnalysis: undefined, proposal: undefined, effectiveMeasurements: undefined,
      analysisError: "Room analysis needs to be retried. Your photograph, every product, preferences and measurements are still saved. No image was generated." }), false);
  }
}
export async function updateSavedMeasurements(d: AppDraftDependencies, state: DraftState, measurements: CustomerMeasurements): Promise<DraftState> {
  validateCustomerMeasurements(measurements, state.products.flatMap(p => p.productId ? [p.productId] : []));
  const current = await editable(d, state);
  const updated = { ...current, measurements: structuredClone(measurements) };
  // Save input first, even if downstream layout validation later fails.
  await d.write(current.id, "state.json", json(updated), false);
  if (!updated.roomAnalysis) return updated;
  try {
    const next = await replan(d, updated, await savedSelection(d, current.id));
    await d.write(current.id, "state.json", json(next), false);
    return next;
  } catch {
    const failed: DraftState = { ...updated, status: "analysis-failed", proposal: undefined,
      roomAnalysis: undefined, effectiveMeasurements: undefined,
      analysisError: "Room analysis needs to be retried before placement preparation. Your updated measurements and all selections are saved." };
    await d.write(current.id, "state.json", json(failed), false);
    return failed;
  }
}