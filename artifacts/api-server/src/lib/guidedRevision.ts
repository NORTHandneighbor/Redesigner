import assert from "node:assert/strict";
import type { DraftReview, GuidedRevisionProduct, GuidedRevisionOptions, GuidedRevisionInput,
  GuidedRevisionArrangement, DraftCorrection } from "@workspace/api-zod";
import { classifyProduct } from "@workspace/catalog-browser";
import type { AppDraftDependencies, DraftState, Manifest } from "./appDraftService.js";
import type { SavedSelection } from "./appCustomerSelection.js";
import { sha256 } from "./draftOnlyRender.js";
import sharp from "sharp";

export function sameRevisionProductType(a: GuidedRevisionProduct, b: GuidedRevisionProduct) {
  const ca = classifyProduct(a), cb = classifyProduct(b);
  return ca.browseCategory === cb.browseCategory && ca.browseSubcategory === cb.browseSubcategory;
}
const dimensions = (v: { widthIn?: number | null; depthIn?: number | null; heightIn?: number | null } = {}) =>
  Object.fromEntries(Object.entries(v).filter(([k, n]) => ["widthIn", "depthIn", "heightIn"].includes(k) &&
    typeof n === "number" && Number.isFinite(n) && n > 0));

export async function initialRevisionProducts(d: AppDraftDependencies, id: string, root: DraftState, m: Manifest): Promise<GuidedRevisionProduct[]> {
  let selection: SavedSelection | undefined;
  try { selection = JSON.parse((await d.read(id, "customer-selection.json")).toString()); }
  catch (e) {
    const err = e as { code?: string | number; name?: string; message?: string };
    if (!["ENOENT", "404"].includes(String(err.code)) && err.name !== "ObjectNotFoundError" &&
      !/^(Not found|Missing)$/i.test(err.message ?? "")) throw e;
  }
  return m.products.map((p, i) => {
    const saved = selection?.products.find(x => x.candidate.id === p.candidate.id);
    const item = root.proposal?.items.find(x => x.productId === p.candidate.id);
    return { productId: p.candidate.id, name: p.candidate.name, category: p.candidate.category ?? "Other",
      productSource: saved?.productSource ?? root.products.find(x => x.productId === p.candidate.id)?.productSource ?? "catalog",
      variantIds: [], color: p.candidate.visualAttributes?.dominantColor,
      ...dimensions(saved?.dimensions), ...dimensions(root.measurements?.productDimensionsIn?.[p.candidate.id]),
      placementIntent: item?.placementIntent ?? saved?.preference ?? root.products.find(x => x.productId === p.candidate.id)?.placementIntent ?? "",
      zoneId: item && "zoneId" in item && typeof item.zoneId === "string" ? item.zoneId : null,
      orientation: item && "orientation" in item && typeof item.orientation === "string" ? item.orientation : undefined,
      referenceName: `product-${i + 2}.png`, referenceSha256: p.sha256,
      candidate: { ...structuredClone(p.candidate) } };
  });
}

export async function revisionOptions(d: AppDraftDependencies, id: string, root: DraftState, m: Manifest,
  review: DraftReview, baseRevisionId: string): Promise<GuidedRevisionOptions> {
  const base = review.revisions.find(r => r.id === baseRevisionId && r.status === "rendered");
  assert(base, "Choose a completed draft");
  const prior = review.requests.find(q => q.id === base.correctionSetId)?.preparedArrangement;
  let products = prior ? structuredClone(prior.products) :
    (await initialRevisionProducts(d, id, root, m)).filter(p => base.productIds.includes(p.productId));
  const catalog = await d.revisionCatalog?.() ?? [];
  products = products.map(p => ({ ...p, variantIds: p.productSource === "catalog"
    ? catalog.find(x => x.productId === p.productId)?.variantIds ?? [] : [],
    styleTags: p.styleTags ?? (p.productSource === "catalog" ? catalog.find(x => x.productId === p.productId)?.styleTags : []) }));
  return { products, catalog, zones: (root.roomAnalysis?.observations.usableFurnitureZones ?? [])
    .map(z => ({ id: z.id, description: z.description ?? z.id })) };
}

export function validateGuidedRegion(region: GuidedRevisionInput["changes"][number]["region"]) {
  const r = region;
  assert([r.x, r.y, r.width, r.height].every(Number.isFinite) && r.x >= 0 && r.y >= 0 &&
    r.width >= .005 && r.height >= .005 && r.x + r.width <= 1.000001 && r.y + r.height <= 1.000001,
    "Mark a valid area on the draft");
  assert(r.width * r.height <= .45, "Mark only the item and its destination, not the entire room");
}

/** No model, vision, layout planner, rendering or source-upload dependencies are called here. */
export async function prepareGuidedArrangement(d: AppDraftDependencies, id: string, requestId: string,
  root: DraftState, m: Manifest, review: DraftReview, input: GuidedRevisionInput) {
  const options = await revisionOptions(d, id, root, m, review, input.baseRevisionId);
  const base = review.revisions.find(r => r.id === input.baseRevisionId)!;
  assert(base.assetName && base.imageSha256, "The prior draft evidence is unavailable");
  assert.equal(sha256(await d.read(id, base.assetName)), base.imageSha256, "The prior draft image changed");
  assert.equal(sha256(await d.read(id, "original-room.png")), m.source.sha256, "The original room evidence changed");
  for (const p of options.products) {
    assert(p.referenceName && p.referenceSha256, "Saved product evidence is unavailable");
    assert.equal(sha256(await d.read(id, p.referenceName)), p.referenceSha256, "Saved product reference changed");
  }
  const prior = review.requests.find(q => q.id === base.correctionSetId)?.preparedArrangement;
  const products = structuredClone(options.products), changed = new Set<string>();
  const checks: string[] = [], corrections: DraftCorrection[] = [], summary: string[] = [];
  assert(input.changes.length > 0 && input.changes.length <= 20, "Choose one to twenty changes");
  for (const c of input.changes) {
    validateGuidedRegion(c.region);
    assert(!changed.has(c.productId), "Combine requests for the same item into one change");
    changed.add(c.productId);
    const old = products.find(p => p.productId === c.productId);
    assert(old, "Choose a product already used in this draft");
    assert(c.text.length <= 1000, "Keep each note within 1000 characters");
    assert(!/\b(?:remove|move|replace|alter|change|resize|paint|recolor|add)\s+(?:(?:the|existing|original|permanent|all|new|a)\s+){0,3}(?:walls?|windows?|doors?|ceiling|flooring|built.ins?|millwork|camera|room proportions)\b/i.test(c.text),
      "These revisions cannot change architecture or the camera. Describe only the selected product");
    if (c.action === "other") assert(!/\b(?:color|finish|smaller|larger|bigger|size|swap|replace|remove|add|style|material|fabric|leather|velvet)\b/i.test(c.text),
      "Use a catalog replacement or the Move/Remove presets for this change. Other changes can only correct the selected item's saved appearance or orientation");
    const replacementAction = ["smaller", "larger", "color", "style", "swap"].includes(c.action);
    assert(replacementAction || !c.replacementProductId, "This action cannot replace a product");
    assert(!["move", "other"].includes(c.action) || c.text.trim(), "Describe the selected product change");
    const next = structuredClone(old);
    if (replacementAction) {
      assert(c.replacementProductId && c.replacementProductId !== old.productId, "Choose an actual different catalog product");
      const target = options.catalog.find(p => p.productId === c.replacementProductId);
      assert(target && target.productSource === "catalog" && sameRevisionProductType(old, target),
        "Choose an eligible catalog alternative of the same product type");
      assert(!products.some(p => p.productId === target.productId && p.productId !== old.productId),
        "This product is already in the arrangement");
      if (["smaller", "larger", "color"].includes(c.action)) {
        assert(old.variantIds.includes(target.productId), "This is not a verified catalog variant of the selected item. Use Swap for another product instead");
        if (c.action === "color") assert(old.color && target.color && old.color.toLowerCase() !== target.color.toLowerCase(),
          "Choose a catalog variant with a different verified color");
        else {
          const oldSizes = [old.widthIn, old.depthIn, old.heightIn], newSizes = [target.widthIn, target.depthIn, target.heightIn];
          const pairs = oldSizes.flatMap((n, i) => n && newSizes[i] ? [[n, newSizes[i]!]] : []);
          assert(pairs.length > 0 && pairs.every(([a, b]) => c.action === "smaller" ? b <= a : b >= a) &&
            pairs.some(([a, b]) => c.action === "smaller" ? b < a : b > a), "This variant does not have the requested verified size");
        }
      }
      if (c.action === "style") assert(old.styleTags?.length && target.styleTags?.length &&
        target.styleTags.some(tag => !old.styleTags!.includes(tag)), "Choose a product with a verified different catalog style");
      const selected = await d.selection?.(target.productId);
      assert(selected && selected.candidate.id === target.productId && selected.references[0]?.bytes,
        "The catalog product has no validated reference image");
      assert(sameRevisionProductType(old, { ...target, name: selected.candidate.name, category: selected.candidate.category }),
        "The catalog product type changed. Choose another product");
      // Detect dimension/color metadata races between browse and validation.
      for (const key of ["widthIn", "depthIn", "heightIn"] as const)
        assert.equal(selected[key] ?? undefined, target[key], "Catalog measurements changed. Reopen the product options");
      assert.equal(selected.candidate.visualAttributes?.dominantColor, target.color, "Catalog color changed. Reopen the product options");
      const ref = `review-reference-${requestId}-${old.productId}.png`;
      const bytes = await sharp(selected.references[0].bytes, { failOn: "error", limitInputPixels: 40_000_000 }).rotate().png().toBuffer();
      await d.write(id, ref, bytes);
      Object.assign(next, target, { placementIntent: old.placementIntent, zoneId: old.zoneId, orientation: old.orientation,
        referenceName: ref, referenceSha256: sha256(bytes), candidate: structuredClone(selected.candidate) });
    }
    if (c.action === "move") {
      assert(c.destinationZoneId && options.zones.some(z => z.id === c.destinationZoneId), "Choose an observed room location");
      next.zoneId = c.destinationZoneId;
      next.placementIntent = c.text.trim();
      const zone = root.roomAnalysis?.observations.usableFurnitureZones.find(z => z.id === next.zoneId);
      const permanent = root.roomAnalysis?.observations.permanentFeatures ?? [];
      assert(!zone?.blockedBy.some(block => permanent.some(p => p.id === block) &&
        !root.objectCorrections?.some(o => o.observationId === block && o.classification === "removable")),
        "This location is blocked by a permanent room feature");
    }
    if (c.action === "remove") {
      products.splice(products.indexOf(old), 1);
      summary.push(`${old.name}: remove this item`);
    } else {
      // Measurements are checks, never invented geometry or a claim of full-room circulation.
      const zone = next.zoneId ? root.measurements?.zoneDimensionsIn?.[next.zoneId] : undefined;
      const w = next.widthIn, depth = next.depthIn;
      if (zone && w && depth) {
        assert((w <= zone.widthIn && depth <= zone.depthIn) || (depth <= zone.widthIn && w <= zone.depthIn),
          `${next.name} does not fit the measured footprint`);
        checks.push(`${next.name}: measured footprint fits; overall circulation is not verified.`);
      } else checks.push(`${next.name}: fit unverified where product or zone measurements are missing.`);
      if (root.measurements?.roomWidthFt && root.measurements.roomLengthFt && w && depth) {
        const rw = root.measurements.roomWidthFt * 12, rl = root.measurements.roomLengthFt * 12;
        assert((w <= rw && depth <= rl) || (depth <= rw && w <= rl), `${next.name} exceeds the measured room dimensions`);
      }
      if (root.measurements?.ceilingHeightFt && next.heightIn)
        assert(next.heightIn <= root.measurements.ceilingHeightFt * 12, `${next.name} exceeds the measured ceiling height`);
      products[products.indexOf(old)] = next;
      summary.push(`${old.name}: ${replacementAction ? `replace with ${next.name}` : c.action === "move" ? `move to ${next.placementIntent}` : c.text.trim()}${replacementAction && c.text.trim() ? ` — ${c.text.trim()}` : ""}`);
    }
    // Target references are resolved from prepared products; remove still names the old product.
    corrections.push({ productId: c.action === "remove" ? old.productId : next.productId,
      kind: c.action === "remove" ? "remove" : c.action === "move" ? "move" : replacementAction ? "wrong-product" : "other",
      text: summary[summary.length - 1], region: c.region, architectureChange: false });
  }
  assert(products.length > 0, "Keep at least one approved product in the room");
  for (const p of options.products) if (!changed.has(p.productId)) summary.push(`${p.name}: keep unchanged`);
  summary.push("Keep the exact saved room architecture, camera, walls, windows, doors, permanent built-ins and proportions. Keep all unrequested objects and pixels outside marked areas unchanged.");
  assert(new Set(corrections.filter(c => c.kind !== "remove").map(c => c.productId)).size <= 6,
    "One image can use at most six changed product references");
  const inheritedContext = prior ? structuredClone(prior.inheritedContext) : {
    ...structuredClone(m.customerRoomContext ?? {}), measurements: structuredClone(root.measurements ?? {}),
    effectiveMeasurements: structuredClone(root.effectiveMeasurements ?? {}),
    objectCorrections: structuredClone(root.objectCorrections ?? []), roomAnalysis: structuredClone(root.roomAnalysis ?? {}),
    sourceSha256: m.source.sha256, direction: root.direction ?? "", architectureRequest: root.architectureRequest ?? "",
    originalSelections: structuredClone(root.products), customerProjectId: root.customerProjectId,
  };
  // Retain private Find snapshots as evidence, never fetch mutable current Finds.
  if (!prior) {
    try { inheritedContext.customerSelection = JSON.parse((await d.read(id, "customer-selection.json")).toString()); }
    catch (e) {
      const err = e as { code?: string | number; name?: string; message?: string };
      if (!["ENOENT", "404"].includes(String(err.code)) && err.name !== "ObjectNotFoundError" && !/^(Not found|Missing)$/i.test(err.message ?? "")) throw e;
    }
  }
  const preparedArrangement: GuidedRevisionArrangement = { products, changes: structuredClone(input.changes),
    fitChecks: checks, inheritedContext, architectureLocked: true };
  return { corrections, summary, preparedArrangement };
}