import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AppDraftDependencies, DraftState } from "./appDraftService.js";
import { validateProposal, type SavedSelection } from "./appCustomerSelection.js";
import { proposePhotoAwareRoomLayout } from "./roomLayoutPlan.js";
import { CUSTOMER_PHOTO_POLICY, applyCustomerMeasurements, validateCustomerMeasurements, validatePhotoObservations, type CustomerMeasurements } from "./roomAnalysisPhoto.js";
import { catalogConfigurationGuidance } from "./draftSectionalConfiguration.js";
import { sha256 } from "./draftOnlyRender.js";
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
  const analysis = state.roomAnalysis!;
  assert.equal(analysis.version, 2, "Customer analysis must use the photo-grounded contract");
  assert.equal(analysis.sourceSha256, saved.sourceSha256, "Room Analysis belongs to a different photograph");
  validatePhotoObservations(analysis.observations, { allowLegacy: analysis.policy !== CUSTOMER_PHOTO_POLICY });
  const effectiveMeasurements = applyCustomerMeasurements(analysis, state.measurements ?? {});
  const products = saved.products.map(p => ({ ...p.candidate, ...p.dimensions,
    placementPreference: p.preference, configurationGuidance: catalogConfigurationGuidance(p.candidate) }));
  const proposal = d.planRoom ? await d.planRoom(analysis, effectiveMeasurements, products, state.architectureRequest ?? "")
    : proposePhotoAwareRoomLayout(analysis, effectiveMeasurements, products, state.architectureRequest ?? "");
  validateProposal(proposal, saved);
  if (proposal.mode !== "photo-aware") throw new Error("Photo-informed planning is required; generic fallback is forbidden");
  for (const id of state.referenceCapacity?.missingProductIds ?? []) proposal.conflicts.push({
    code: "missing-reference", productIds: [id], blocking: true,
    message: `${saved.products.find(p => p.candidate.id === id)!.candidate.name}: a required product photo is missing. The item remains selected.`,
  });
  return { ...state, status: "layout-review", proposal, effectiveMeasurements, analysisError: undefined,
    products: saved.products.map(p => ({ productId: p.candidate.id, name: p.candidate.name, preference: p.preference,
      placementIntent: proposal.items.find(i => i.productId === p.candidate.id)!.placementIntent,
      referenceAvailable: Boolean(p.references[0]?.sha256) })) };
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
  try {
    const saved = await savedSelection(d, claim.id);
    const original = await d.read(claim.id, "original-room.png");
    assert.equal(sha256(original), saved.sourceSha256, "Saved photograph changed before analysis");
    if (!d.analyzeRoom) throw new Error("Room vision analysis is unavailable");
    const analysis = await d.analyzeRoom({ id: claim.id, sourceSha256: saved.sourceSha256,
      roomType: saved.roomType, attempt: claim.analysisAttempt! });
    if (!analysis) throw new Error("Vision did not return reliable room observations");
    const next = await replan(d, { ...claim, roomAnalysis: analysis }, saved);
    if (!await isCurrent()) return; // A newer explicit retry owns the state, not this stale continuation.
    await d.write(claim.id, `room-analysis-${claim.analysisAttempt}.json`, json(analysis));
    await d.write(claim.id, "state.json", json(next), false);
  } catch {
    if (!await isCurrent()) return;
    // No generic placements, substitutions, render or automatic retry on any failure.
    await d.write(claim.id, "state.json", json({ ...claim, status: "analysis-failed",
      roomAnalysis: undefined, proposal: undefined, effectiveMeasurements: undefined,
      analysisError: "Room analysis needs to be retried. Your photograph, every product, preferences and measurements are still saved. No image was generated." }), false);
  }
}
export async function updateSavedMeasurements(d: AppDraftDependencies, state: DraftState, measurements: CustomerMeasurements): Promise<DraftState> {
  validateCustomerMeasurements(measurements);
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