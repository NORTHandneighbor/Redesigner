import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import sharp from "sharp";
import { AppDraftService, type AppDraftDependencies } from "./appDraftService.js";
import { sha256 } from "./draftOnlyRender.js";
import { revisionRequestBody } from "./draftRevisionRenderer.js";
import type { GuidedRevisionInput, GuidedRevisionProduct } from "@workspace/api-zod";

const id = "00000000-0000-4000-8000-000000000001";
const region = { x: .1, y: .2, width: .3, height: .3 };
let service: AppDraftService, d: AppDraftDependencies, files: Map<string, Buffer>, pixels: Buffer;
const p = (productId: string, name: string, category: string, widthIn: number, depthIn: number,
  color = "beige", variantIds: string[] = []): GuidedRevisionProduct =>
  ({ productId, name, category, widthIn, depthIn, color, variantIds, placementIntent: "", productSource: "catalog" });
const catalog = [p("sofa", "Original Sofa", "sofa", 96, 40, "beige", ["small", "dark"]),
  p("small", "Smaller Sofa", "sofa", 72, 36), p("dark", "Dark Beige Sofa", "sofa", 96, 40, "dark beige"),
  p("rug", "Stripe Rug", "rug", 48, 72, "cream", ["big-rug"]),
  p("big-rug", "Larger Stripe Rug", "rug", 72, 108, "cream"),
  p("huge-rug", "Oversize Rug", "rug", 200, 300), p("light", "Fixed Chandelier", "chandelier", 20, 20),
  p("cabinet", "Private Find Cabinet", "cabinet", 36, 18)];
const input = (changes: GuidedRevisionInput["changes"], expectedVersion = 0, baseRevisionId = "draft-1"): GuidedRevisionInput =>
  ({ expectedVersion, baseRevisionId, changes });
const change = (productId: string, action: GuidedRevisionInput["changes"][number]["action"],
  replacementProductId?: string): GuidedRevisionInput["changes"][number] =>
  ({ category: "Furniture", productId, action, text: "", region, ...(replacementProductId ? { replacementProductId } : {}) });

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("LIVE NETWORK FORBIDDEN"); }));
  pixels = await sharp({ create: { width: 100, height: 80, channels: 3, background: "#678abc" } }).png().toBuffer();
  files = new Map();
  const selected = ["sofa", "rug", "light", "cabinet"].map(k => catalog.find(x => x.productId === k)!);
  const candidate = (x: GuidedRevisionProduct) => ({ id: x.productId, name: x.name, category: x.category, visualAttributes: { dominantColor: x.color } });
  const root = { id, status: "draft-review-required", approved: true, createdAt: "2026-10-03T16:53:10Z",
    products: selected.map(x => ({ productId: x.productId, name: x.name, productSource: x.productId === "cabinet" ? "customer_find" : "catalog", placementIntent: "Keep saved placement" })),
    measurements: { roomWidthFt: 14, roomLengthFt: 20, ceilingHeightFt: 9, zoneDimensionsIn: { rugZone: { widthIn: 72, depthIn: 120 } } },
    roomAnalysis: { observations: { usableFurnitureZones: [{ id: "rugZone", description: "Center floor", blockedBy: [] },
      { id: "sofaZone", description: "Left wall", blockedBy: [] }], permanentFeatures: [] } },
    objectCorrections: [{ observationId: "gray-cabinet", classification: "removable", originalObservation: { description: "Gray cabinetry" } }],
    proposal: { items: selected.map(x => ({ productId: x.productId, zoneId: x.productId === "rug" ? "rugZone" : "sofaZone", placementIntent: "Keep saved placement", orientation: "unchanged" })) } };
  const manifest = { source: { sha256: sha256(pixels) }, products: selected.map(x => ({ candidate: candidate(x), sha256: sha256(pixels) })) };
  files.set("state.json", Buffer.from(JSON.stringify(root))); files.set("input-manifest.json", Buffer.from(JSON.stringify(manifest)));
  files.set("customer-selection.json", Buffer.from(JSON.stringify({ products: selected.map(x => ({
    candidate: candidate(x), dimensions: { widthIn: x.widthIn, depthIn: x.depthIn },
    productSource: x.productId === "cabinet" ? "customer_find" : "catalog", preference: "User placement note",
    ...(x.productId === "cabinet" ? { findSnapshot: { name: "Private Find Cabinet", version: 7, notes: "Private original note" } } : {}),
  })) })));
  files.set("original-room.png", pixels); files.set("draft.png", pixels);
  for (let i = 2; i <= 5; i++) files.set(`product-${i}.png`, pixels);
  d = {
    read: async (_id, f) => { const b = files.get(f); if (!b) throw Object.assign(new Error("Missing"), { code: "ENOENT" }); return b; },
    write: async (_id, f, b, exclusive = true) => { if (exclusive && files.has(f)) throw new Error("Already exists"); files.set(f, b); },
    revisionCatalog: vi.fn(async () => structuredClone(catalog)),
    selection: vi.fn(async key => { const x = catalog.find(x => x.productId === key)!;
      return { candidate: candidate(x), widthIn: x.widthIn, depthIn: x.depthIn, references: [{ bytes: pixels }] }; }),
    source: vi.fn(async () => { throw new Error("Source upload forbidden"); }),
    product: vi.fn(async () => { throw new Error("Live product refetch forbidden"); }),
    analyzeRoom: vi.fn(async () => { throw new Error("Vision forbidden"); }),
    planRoom: vi.fn(async () => { throw new Error("Planner forbidden"); }),
    execute: vi.fn(async () => { throw new Error("Initial render forbidden"); }),
    revise: vi.fn(async (data, before) => { await before(await revisionRequestBody(data)); return { bytes: pixels, contentType: "image/png", requestBodySha256: "stub" }; }),
  };
  service = new AppDraftService(d);
});
afterEach(() => vi.unstubAllGlobals());
describe("provider-free guided revision preparation", () => {
  it("restores exact selections, Find snapshot and placement notes; exposes only actual variant IDs", async () => {
    const o = await service.getRevisionOptions(id, "draft-1");
    expect(o.products.map(x => x.productId)).toEqual(["sofa", "rug", "light", "cabinet"]);
    expect(o.products[0].variantIds).toEqual(["small", "dark"]);
    expect(o.products[2].variantIds).toEqual([]);
    expect(o.products[3].productSource).toBe("customer_find");
    expect(o.products[3].variantIds).toEqual([]);
    expect(o.products[0].placementIntent).toBe("Keep saved placement");
  });
  it("prepares multiple catalog changes, fit checks and unchanged products without generating or changing original evidence", async () => {
    const before = new Map(files);
    const r = await service.prepareRevision(id, input([change("sofa", "color", "dark"), { ...change("rug", "larger", "big-rug"), category: "Rug" }]));
    const a = r.requests[0].preparedArrangement!;
    expect(a.products.map(x => x.productId)).toEqual(["dark", "big-rug", "light", "cabinet"]);
    expect(a.fitChecks.join(" ")).toContain("measured footprint fits");
    expect(r.requests[0].summary.join(" ")).toContain("Fixed Chandelier: keep unchanged");
    expect(a.inheritedContext.objectCorrections).toEqual(JSON.parse(before.get("state.json")!.toString()).objectCorrections);
    expect(JSON.stringify(a.inheritedContext)).toContain("Private original note");
    for (const [key, bytes] of before) expect(files.get(key)).toEqual(bytes);
    for (const f of [d.analyzeRoom, d.planRoom, d.execute, d.source, d.product, d.revise]) expect(f).not.toHaveBeenCalled();
  });
  it("rejects nonexistent targets, invented chandelier sizes and wrong product types", async () => {
    await expect(service.prepareRevision(id, input([change("light", "smaller", "small")]))).rejects.toThrow("same product type");
    await expect(service.prepareRevision(id, input([change("sofa", "color", "missing")]))).rejects.toThrow("eligible catalog");
    await expect(service.prepareRevision(id, input([change("rug", "larger", "huge-rug")]))).rejects.toThrow("verified catalog variant");
    expect(d.revise).not.toHaveBeenCalled();
  });
  it("rejects measured fit conflicts, architecture edits, broad regions and disguised freeform substitutions", async () => {
    await expect(service.prepareRevision(id, input([change("rug", "swap", "huge-rug")]))).rejects.toThrow("measured footprint");
    await expect(service.prepareRevision(id, input([{ ...change("sofa", "other"), text: "remove the windows" }]))).rejects.toThrow("architecture");
    await expect(service.prepareRevision(id, input([{ ...change("sofa", "other"), text: "Try a different color" }]))).rejects.toThrow("catalog replacement");
    await expect(service.prepareRevision(id, input([{ ...change("sofa", "remove"), region: { x: 0, y: 0, width: 1, height: 1 } }]))).rejects.toThrow("entire room");
  });
  it("requires separate reviewed arrangement consent, claims at most once, chains exact revised products and keeps Draft 1", async () => {
    const r = await service.prepareRevision(id, input([change("sofa", "smaller", "small")]));
    const claimInput = { expectedVersion: r.version, correctionSetId: r.currentRequestId! };
    await expect(service.claimRevision(id, claimInput)).rejects.toThrow("Review the revised arrangement");
    const claimed = await service.claimRevision(id, { ...claimInput, arrangementAccepted: true });
    expect(d.revise).not.toHaveBeenCalled();
    await Promise.all([service.runRevision(id, claimed.revisions[1].id), service.runRevision(id, claimed.revisions[1].id)]);
    expect(d.revise).toHaveBeenCalledTimes(1);
    const after = await service.getReview(id);
    expect(after.revisions[1].productIds).toEqual(["small", "rug", "light", "cabinet"]);
    expect(files.get("draft.png")).toEqual(pixels);
    await expect(service.claimRevision(id, { ...claimInput, expectedVersion: after.version, arrangementAccepted: true })).rejects.toThrow("already attempted");
    const next = await service.prepareRevision(id, input([change("light", "remove")], after.version, after.revisions[1].id));
    expect(next.requests.at(-1)!.preparedArrangement!.products.map(x => x.productId)).toEqual(["small", "rug", "cabinet"]);
    expect(next.requests.at(-1)!.preparedArrangement!.products[0].placementIntent).toBe("Keep saved placement");
    expect(next.revisions[0].number).toBe(1);
  });
  it("permits a scoped move towards a wall without releasing architecture locks", async () => {
    const r = await service.prepareRevision(id, input([{ ...change("sofa", "move"), text: "Move the sofa to the left wall", destinationZoneId: "sofaZone" }]));
    expect(r.requests[0].preparedArrangement!.products[0].placementIntent).toBe("Move the sofa to the left wall");
    expect(r.requests[0].corrections[0].architectureChange).toBe(false);
  });
  it("rejects stale versions and duplicate changes rather than mixing requests", async () => {
    await service.prepareRevision(id, input([change("light", "remove")]));
    await expect(service.prepareRevision(id, input([change("rug", "remove")]))).rejects.toThrow("saved draft changed");
    await expect(service.prepareRevision(id, input([change("rug", "remove"), change("rug", "remove")], 1))).rejects.toThrow();
  });
});