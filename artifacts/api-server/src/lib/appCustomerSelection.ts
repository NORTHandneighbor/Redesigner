import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AppDraftDependencies, DraftPrepareInput, DraftState, CustomerCatalogSelection, Manifest } from "./appDraftService.js";
import { proposeUnmeasuredRoomLayout, type UnmeasuredLayoutProposal } from "./roomLayoutPlan.js";
import { catalogConfigurationGuidance, DRAFT_SECTIONAL_POLICY } from "./draftSectionalConfiguration.js";
import { DRAFT_USER_BRIEF_POLICY } from "./draftUserRendererBrief.js";
import { checkReferenceCapacity } from "./referenceCapacity.js";
import { prepareDraftOnlyRender, sha256, type FrozenDraftInput } from "./draftOnlyRender.js";
import { buildAppDraftPlan } from "./appDraftPlan.js";
import { savedPlanHash } from "./savedPlanExecution.js";

const json = (x: unknown) => Buffer.from(JSON.stringify(x, null, 2) + "\n");
interface SavedSelection {
  roomType: string; direction: string; sourceSha256: string;
  products: Array<{
    candidate: CustomerCatalogSelection["candidate"];
    preference: string;
    references: Array<{ file: string; sha256?: string; error?: string }>;
  }>;
}
function validateProposal(proposal: UnmeasuredLayoutProposal, saved: SavedSelection): void {
  assert.equal(proposal.verifiedFit, false, "Unmeasured layout cannot claim verified fit");
  assert.equal(proposal.roomDimensions, null, "Room dimensions must not be invented");
  assert.equal(proposal.mode, "unmeasured-concept");
  assert.deepEqual(proposal.items.map(i => i.productId).sort(), saved.products.map(p => p.candidate.id).sort(),
    "Proposed layout must account for every selected item exactly once");
  for (const p of saved.products) {
    const item = proposal.items.find(i => i.productId === p.candidate.id)!;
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
  const id = randomUUID();
  const original = await d.source(data.storageKey);
  const sourceBytes = await png(original);
  const saved: SavedSelection = { roomType: data.roomType, direction: data.direction,
    sourceSha256: sha256(sourceBytes), products: [] };
  const planningProducts = [];
  const files = new Map<string, Buffer>([["source-upload.bin", original], ["original-room.png", sourceBytes]]);
  for (const [i, selected] of data.products.entries()) {
    let resolved: CustomerCatalogSelection;
    try {
      const legacy = d.selection ? null : await d.product(selected.productId);
      resolved = d.selection ? await d.selection(selected.productId)
        : { candidate: legacy!.candidate, references: [{ bytes: legacy!.bytes }] };
      assert.equal(resolved.candidate.id, selected.productId, "Catalog resolver changed selected product identity");
    } catch {
      // Explicit unavailable entry, not an invented furniture substitute. It blocks image preparation.
      resolved = { candidate: { id: selected.productId, name: "Unavailable catalog product", category: "unknown" },
        references: [{ error: "The selected catalog product or required photo is unavailable." }] };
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
    saved.products.push({ candidate: resolved.candidate, preference, references });
    planningProducts.push({ ...resolved.candidate, widthIn: resolved.widthIn, depthIn: resolved.depthIn,
      heightIn: resolved.heightIn, placementPreference: preference,
      configurationGuidance: catalogConfigurationGuidance(resolved.candidate) });
  }
  const proposal = d.proposeLayout ? await d.proposeLayout(planningProducts) : proposeUnmeasuredRoomLayout(planningProducts);
  validateProposal(proposal, saved);
  const capacity = checkReferenceCapacity(saved.products.map(p => ({
    productId: p.candidate.id, required: p.references.length, available: p.references.filter(r => r.sha256).length,
  })));
  for (const productId of capacity.missingProductIds) proposal.conflicts.push({
    code: "missing-reference", productIds: [productId], blocking: true,
    message: `${saved.products.find(p => p.candidate.id === productId)!.candidate.name}: a required product photo is missing. The item remains selected.`,
  });
  const state: DraftState = {
    id, status: "layout-review", approved: false, estimatedFit: true,
    roomType: data.roomType, direction: data.direction,
    createdAt: new Date().toISOString(), executeBefore: Number(data.sourceToken.split(".")[0]) * 1000,
    products: saved.products.map(p => ({ productId: p.candidate.id, name: p.candidate.name,
      preference: p.preference, placementIntent: proposal.items.find(i => i.productId === p.candidate.id)!.placementIntent,
      referenceAvailable: Boolean(p.references[0]?.sha256) })),
    proposal, referenceCapacity: capacity,
  };
  for (const [file, bytes] of files) await d.write(id, file, bytes);
  await d.write(id, "customer-selection.json", json(saved));
  await d.write(id, "state.json", json(state), false);
  return state;
}
export async function prepareSavedCustomerSelection(d: AppDraftDependencies, state: DraftState): Promise<DraftState> {
  if (state.status === "prepared" && state.proposal) return state; // safe idempotent repeat
  if (state.status !== "layout-review") throw new Error("This selection is already prepared or no longer editable.");
  if (!state.executeBefore || Date.now() > state.executeBefore) throw new Error("Photo authorization expired. The selection remains saved; upload the room again before preparing an image.");
  const saved = JSON.parse((await d.read(state.id, "customer-selection.json")).toString()) as SavedSelection;
  validateProposal(state.proposal!, saved);
  const capacity = checkReferenceCapacity(saved.products.map(p => ({
    productId: p.candidate.id, required: p.references.length, available: p.references.filter(r => r.sha256).length,
  })));
  if (!capacity.withinCapacity) throw new Error(capacity.message);
  if (state.proposal!.conflicts.some(c => c.blocking)) throw new Error("Resolve the highlighted layout conflicts before preparing an image. Every selected item remains saved.");
  const sourceBytes = await d.read(state.id, "original-room.png");
  assert.equal(sha256(sourceBytes), saved.sourceSha256, "Saved source room changed");
  const products = await Promise.all(saved.products.map(async p => ({
    candidate: p.candidate, bytes: await d.read(state.id, p.references[0].file), sha256: p.references[0].sha256!,
    placementIntent: state.proposal!.items.find(i => i.productId === p.candidate.id)!.placementIntent,
  })));
  const additionalReferences = [];
  for (const p of saved.products) for (const ref of p.references.slice(1))
    additionalReferences.push({ productId: p.candidate.id, bytes: await d.read(state.id, ref.file), sha256: ref.sha256! });
  const plan = buildAppDraftPlan(saved.roomType, saved.direction.trim() ||
    "Arrange every selected catalog product coherently while preserving the original room and camera.", products);
  const temp = await mkdtemp(path.join(tmpdir(), "customer-preparation-"));
  try {
    const input: FrozenDraftInput = {
      outputDir: path.join(temp, "prepared"), plan, expectedPlanHash: savedPlanHash(plan),
      userPlacementIntents: plan.catalogSelections.map(s => s.placementIntent),
      sectionalConfigurationPolicy: DRAFT_SECTIONAL_POLICY, userAuthoredDraftBrief: DRAFT_USER_BRIEF_POLICY,
      customerSelection: true, additionalReferences,
      source: { bytes: sourceBytes, sha256: saved.sourceSha256 }, products,
    };
    await prepareDraftOnlyRender(input);
    const manifest: Manifest = {
      plan, expectedPlanHash: input.expectedPlanHash, userPlacementIntents: input.userPlacementIntents,
      sectionalConfigurationPolicy: input.sectionalConfigurationPolicy, userAuthoredDraftBrief: input.userAuthoredDraftBrief,
      customerSelection: true, source: { sha256: saved.sourceSha256 },
      products: products.map(p => ({ candidate: p.candidate, sha256: p.sha256 })),
      additionalReferences: additionalReferences.map(({ productId, sha256 }) => ({ productId, sha256 })),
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