import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AppDraftDependencies, DraftPrepareInput, DraftState, CustomerCatalogSelection, Manifest } from "./appDraftService.js";
import type { CustomerLayoutProposal, UnmeasuredLayoutProposal } from "./roomLayoutPlan.js";
import { validateCustomerMeasurements } from "./roomAnalysisPhoto.js";
import { catalogConfigurationGuidance, DRAFT_SECTIONAL_POLICY } from "./draftSectionalConfiguration.js";
import { DRAFT_USER_BRIEF_POLICY } from "./draftUserRendererBrief.js";
import { checkReferenceCapacity } from "./referenceCapacity.js";
import { prepareDraftOnlyRender, sha256, type FrozenDraftInput } from "./draftOnlyRender.js";
import { buildAppDraftPlan } from "./appDraftPlan.js";
import { savedPlanHash } from "./savedPlanExecution.js";
import { validateSavedReplacementRoles } from "./customerReplacementPlanning.js";
import { correctedRoomAnalysis } from "./homeownerObjectCorrections.js";
import { selectionWithCurrentNotes } from "./savedArrangementPreferences.js";
import { settleCustomerAutoPreparation } from "./customerAutoLayout.js";
import {
  customerChangeCategoriesForRoom, matchingCustomerChangeCategories, productAllowedForCustomerChanges,
  type CustomerChangeCategoryId,
} from "@workspace/catalog-browser";

const json = (x: unknown) => Buffer.from(JSON.stringify(x, null, 2) + "\n");
export interface SavedSelection {
  roomType: string; direction: string; sourceSha256: string; changeCategories?: CustomerChangeCategoryId[];
  keepCategories?: CustomerChangeCategoryId[];
  products: Array<{
    productSource?: "catalog" | "customer_find";
    findSnapshot?: Record<string, unknown>;
    candidate: CustomerCatalogSelection["candidate"];
    preference: string;
    dimensions?: { widthIn?: number | null; depthIn?: number | null; heightIn?: number | null };
    references: Array<{ file: string; sha256?: string; error?: string }>;
  }>;
}
export function validateProposal(proposal: CustomerLayoutProposal, saved: SavedSelection): void {
  assert.equal(proposal.verifiedFit, false, "Unmeasured layout cannot claim verified fit");
  assert.equal(proposal.roomDimensions, null, "Room dimensions must not be invented");
  assert.equal(proposal.mode, "photo-aware", "Customer placements require photo analysis");
  assert.deepEqual(proposal.items.map(i => i.productId).sort(), saved.products.map(p => p.candidate.id).sort(),
    "Proposed layout must account for every selected item exactly once");
  for (const p of saved.products) {
    const item: UnmeasuredLayoutProposal["items"][number] = proposal.items.find(i => i.productId === p.candidate.id)!;
    assert.equal(item.productName, p.candidate.name, "Planner substituted a catalog product");
    assert.equal(item.preference, p.preference, "Planner changed a placement preference");
    assert(item.placementIntent.trim().length && item.placementIntent.length <= 500, "Layout placement is missing or exceeds its supported length");
    if (p.preference) assert.equal(item.placementIntent, p.preference, "Planner overrode an explicit placement preference");
    item.guidance = catalogConfigurationGuidance(p.candidate);
    if (/\b(rug|carpet)\b/i.test(`${p.candidate.category} ${p.candidate.name}`))
      assert(item.warnings.some(w => /size.*not verified|not verified.*size/i.test(w)), "Rug size must remain explicitly unverified");
  }
  assert(proposal.conflicts.every(c => c.productIds.every(id => saved.products.some(p => p.candidate.id === id))),
    "Layout conflict names an unselected product");
}
export async function saveCustomerSelection(
  d: AppDraftDependencies, data: DraftPrepareInput, png: (bytes: Buffer) => Promise<Buffer>,
): Promise<DraftState> {
  assert(data.products.length >= 1 && data.products.length <= 12, "Save one to twelve selected products");
  assert.equal(new Set(data.products.map(p => p.productId)).size, data.products.length, "Duplicate selected product IDs");
  const roomCategories = customerChangeCategoriesForRoom(data.roomType).categories.map(category => category.id);
  const requestedCategories = data.changeCategories ?? [];
  const keepCategories = data.keepCategories ?? [];
  assert(new Set(keepCategories).size === keepCategories.length, "Choose each kept category only once.");
  assert(keepCategories.every(category => roomCategories.includes(category)),
    "Keep only categories available for this room type.");
  assert(requestedCategories.length === 0 || new Set(requestedCategories).size === requestedCategories.length,
    "Choose each change category only once.");
  assert(requestedCategories.every(category => roomCategories.includes(category)),
    "Choose change categories available for this room type.");
  validateCustomerMeasurements(data.measurements ?? {}, data.products.map(p => p.productId));
  const id = randomUUID();
  const original = await d.source(data.storageKey);
  const sourceBytes = await png(original);
  const saved: SavedSelection = { roomType: data.roomType, direction: data.direction,
    sourceSha256: sha256(sourceBytes), products: [] };
  const files = new Map<string, Buffer>([["source-upload.bin", original], ["original-room.png", sourceBytes]]);
  for (const [i, selected] of data.products.entries()) {
    let resolved: CustomerCatalogSelection;
    try {
      if (selected.productSource === "customer_find") {
        assert(data.customerFlow && data.customerProjectId && d.findSelection, "Authorized Customer Find resolver is required");
        resolved = await d.findSelection(data.customerProjectId, selected.productId);
      } else {
        const legacy = d.selection ? null : await d.product(selected.productId);
        resolved = d.selection ? await d.selection(selected.productId)
          : { candidate: legacy!.candidate, references: [{ bytes: legacy!.bytes }] };
      }
      assert.equal(resolved.candidate.id, selected.productId, "Catalog resolver changed selected product identity");
    } catch (error) {
      if (selected.productSource === "customer_find") throw error;
      // Explicit unavailable entry, not an invented furniture substitute. It blocks image preparation.
      resolved = { candidate: { id: selected.productId, name: "Unavailable catalog product", category: "unknown" },
        references: [{ error: "The selected catalog product or required photo is unavailable." }] };
    }
    if (resolved.productSource === "customer_find" && resolved.dimensionProvenance === "customer-supplied") {
      const dims = { ...data.measurements?.productDimensionsIn?.[selected.productId] };
      for (const k of ["widthIn", "depthIn", "heightIn"] as const)
        if (dims[k] === undefined && resolved[k] != null) dims[k] = resolved[k]!;
      if (Object.keys(dims).length) data.measurements = { ...data.measurements,
        productDimensionsIn: { ...data.measurements?.productDimensionsIn, [selected.productId]: dims } };
    }
    const preference = selected.placementIntent.trim();
    const references = [];
    for (const [j, ref] of (resolved.references.length ? resolved.references : [{ error: "Required product photo is missing." }]).entries()) {
      const file = j === 0 ? `product-${i + 2}.png` : `selection-extra-${i}-${j}.png`;
      try {
        if (!ref.bytes) throw new Error(ref.error ?? "Required product photo is missing.");
        const bytes = await png(ref.bytes);
        files.set(file, bytes); references.push({ file, sha256: sha256(bytes) });
      } catch {
        references.push({ file, error: ref.error ?? "Required product photo could not be retained." });
      }
    }
    saved.products.push({ candidate: resolved.candidate, preference, references,
      ...(resolved.productSource === "customer_find" ? { productSource: resolved.productSource, findSnapshot: resolved.findSnapshot } : {}),
      dimensions: { widthIn: resolved.widthIn, depthIn: resolved.depthIn, heightIn: resolved.heightIn } });
  }
  const inferredCategories = saved.products.flatMap(p =>
    matchingCustomerChangeCategories(p.candidate, data.roomType));
  const changeCategories = [...new Set(requestedCategories.length ? requestedCategories : inferredCategories)];
  assert(changeCategories.length > 0, "Select at least one change category that matches a selected product.");
  for (const product of saved.products) {
    assert(productAllowedForCustomerChanges(product.candidate, changeCategories),
      `${product.candidate.name} does not match the selected change categories. Add its category or remove the product.`);
  }
  saved.changeCategories = changeCategories;
  if (keepCategories.length) saved.keepCategories = keepCategories;
  const capacity = checkReferenceCapacity(saved.products.map(p => ({
    productId: p.candidate.id, required: p.references.length, available: p.references.filter(r => r.sha256).length,
  })));
  const state: DraftState = {
    ...(data.customerProjectId ? { customerProjectId: data.customerProjectId } : {}),
    id, status: "analysis-required", approved: false, estimatedFit: true,
    roomType: data.roomType, direction: data.direction,
    createdAt: new Date().toISOString(), executeBefore: Number(data.sourceToken.split(".")[0]) * 1000,
    products: saved.products.map(p => ({ productId: p.candidate.id, name: p.candidate.name,
      ...(p.productSource ? { productSource: p.productSource } : {}),
      preference: p.preference,
      shopUrl: p.candidate.shopUrl ?? (typeof p.findSnapshot?.sourceUrl === "string" ? p.findSnapshot.sourceUrl : null),
      price: p.candidate.price ?? (typeof p.findSnapshot?.price === "number" ? p.findSnapshot.price : null),
      currency: typeof p.findSnapshot?.currency === "string" ? p.findSnapshot.currency : "USD",
      referenceAvailable: Boolean(p.references[0]?.sha256) })),
    changeCategories, ...(keepCategories.length ? { keepCategories } : {}), referenceCapacity: capacity, measurements: data.measurements ?? {}, architectureRequest: data.architectureRequest ?? "",
    ...(data.customerAutoFlow ? { customerAutoFlow: true } : {}),
  };
  for (const [file, bytes] of files) await d.write(id, file, bytes);
  await d.write(id, "customer-selection.json", json(saved));
  await d.write(id, "state.json", json(state), false);
  return state;
}
export async function prepareSavedCustomerSelection(d: AppDraftDependencies, state: DraftState): Promise<DraftState> {
  if (!state.roomAnalysis || state.proposal?.mode !== "photo-aware" || !state.effectiveMeasurements)
    throw new Error("Room analysis is required before preparing placements or an image. Every selection remains saved.");
  if (state.status === "prepared") return state; // safe idempotent repeat
  if (state.status !== "layout-review") throw new Error("This selection is already prepared or no longer editable.");
  if (!state.executeBefore || Date.now() > state.executeBefore) throw new Error("Photo authorization expired. The selection remains saved; upload the room again before preparing an image.");
  let saved = selectionWithCurrentNotes(JSON.parse((await d.read(state.id, "customer-selection.json")).toString()) as SavedSelection, state);
  if (state.customerAutoFlow) {
    const settled = await settleCustomerAutoPreparation(d, state, saved);
    state = settled.state;
    saved = settled.saved;
  }
  if (!state.roomAnalysis || state.proposal?.mode !== "photo-aware" || !state.effectiveMeasurements)
    throw new Error("Room analysis is required before preparing placements or an image. Every selection remains saved.");
  validateProposal(state.proposal, saved);
  if (saved.changeCategories?.length) assert.deepEqual(state.changeCategories, saved.changeCategories,
    "Saved change categories do not match the accepted room selection.");
  validateSavedReplacementRoles(correctedRoomAnalysis(state.roomAnalysis, state.objectCorrections).observations, saved.products.map(p => ({
    ...p.candidate, placementPreference: p.preference,
  })), state.proposal, saved.changeCategories, saved.keepCategories);
  const capacity = checkReferenceCapacity(saved.products.map(p => ({
    productId: p.candidate.id, required: p.references.length, available: p.references.filter(r => r.sha256).length,
  })));
  if (!capacity.withinCapacity) throw new Error(capacity.message);
  if (state.proposal!.conflicts.some(c => c.blocking)) throw new Error("Resolve the highlighted layout conflicts before preparing an image. Every selected item remains saved.");
  const sourceBytes = await d.read(state.id, "original-room.png");
  assert.equal(sha256(sourceBytes), saved.sourceSha256, "Saved source room changed");
  assert.equal(state.roomAnalysis.sourceSha256, saved.sourceSha256, "Room Analysis belongs to a different photograph");
  const products = await Promise.all(saved.products.map(async p => ({
    candidate: p.candidate, bytes: await d.read(state.id, p.references[0].file), sha256: p.references[0].sha256!,
    placementIntent: state.proposal!.items.find(i => i.productId === p.candidate.id)!.placementIntent,
  })));
  const additionalReferences = [];
  for (const p of saved.products) for (const ref of p.references.slice(1))
    additionalReferences.push({ productId: p.candidate.id, bytes: await d.read(state.id, ref.file), sha256: ref.sha256!, file: ref.file });
  const plan = buildAppDraftPlan(saved.roomType, saved.direction.trim() ||
    "Arrange every selected catalog product coherently while preserving the original room and camera.", products);
  const temp = await mkdtemp(path.join(tmpdir(), "customer-preparation-"));
  try {
    const input: FrozenDraftInput = {
      outputDir: path.join(temp, "prepared"), plan, expectedPlanHash: savedPlanHash(plan),
      userPlacementIntents: plan.catalogSelections.map(s => s.placementIntent),
      sectionalConfigurationPolicy: DRAFT_SECTIONAL_POLICY, userAuthoredDraftBrief: DRAFT_USER_BRIEF_POLICY,
      customerSelection: true, additionalReferences,
      customerRoomContext: {
        roomAnalysis: state.roomAnalysis, measurements: state.measurements ?? {},
        effectiveMeasurements: state.effectiveMeasurements, architectureRequest: state.architectureRequest ?? "",
        proposal: state.proposal, objectCorrections: state.objectCorrections, changeCategories: saved.changeCategories,
        keepCategories: saved.keepCategories,
      },
      source: { bytes: sourceBytes, sha256: saved.sourceSha256 }, products,
    };
    await prepareDraftOnlyRender(input);
    const manifest: Manifest = {
      plan, expectedPlanHash: input.expectedPlanHash, userPlacementIntents: input.userPlacementIntents,
      sectionalConfigurationPolicy: input.sectionalConfigurationPolicy, userAuthoredDraftBrief: input.userAuthoredDraftBrief,
      customerSelection: true, source: { sha256: saved.sourceSha256 },
      customerRoomContext: input.customerRoomContext,
      products: products.map(p => ({ candidate: p.candidate, sha256: p.sha256,
        file: saved.products.find(s => s.candidate.id === p.candidate.id)!.references[0].file })),
      additionalReferences: additionalReferences.map(({ productId, sha256, file }) => ({ productId, sha256, file })),
    };
    // An exclusive preparation claim prevents overlapping requests from freezing divergent bodies.
    await d.write(state.id, "preparation-claim.json", json({ planHash: input.expectedPlanHash }));
    await d.write(state.id, "input-manifest.json", json(manifest));
    for (const file of await readdir(input.outputDir)) {
      if (file === "original-room.png" || /^product-\d+\.png$/.test(file)) continue; // already frozen, never overwrite
      await d.write(state.id, file, await readFile(path.join(input.outputDir, file)));
    }
    const next: DraftState = { ...state, status: "prepared" };
    await d.write(state.id, "state.json", json(next), false);
    return next;
  } finally { await rm(temp, { recursive: true, force: true }); }
}