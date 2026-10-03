import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import sharp from "sharp";
import { AppDraftService, type AppDraftDependencies } from "./appDraftService.js";
import { sha256 } from "./draftOnlyRender.js";
import { revisionRequestBody, revisionPrompt } from "./draftRevisionRenderer.js";
import { SaveDraftCorrectionsBody, CreateDraftRevisionBody } from "@workspace/api-zod";
import type { SaveDraftCorrections } from "@workspace/api-zod";
import { createAppDraftRouter } from "../routes/appDrafts.js";

const id = "11111111-1111-4111-8111-111111111111";
let service: AppDraftService, d: AppDraftDependencies, files: Map<string, Buffer>, base: Buffer, original: Buffer;
const png = (color: string) => sharp({ create: { width: 100, height: 80, channels: 3, background: color } }).png().toBuffer();
const correction = () => ({ kind: "move" as const, productId: "cabinet", text: "Move Cameron left; keep every other item unchanged.",
  region: { x: .1, y: .2, width: .3, height: .4 }, architectureChange: false });
const saveInput = (expectedVersion = 0): SaveDraftCorrections => ({ expectedVersion, baseRevisionId: "draft-1", corrections: [correction()] });
beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Live network forbidden"); }));
  base = await png("#123456"); original = await png("#abcdef");
  const product = await png("#999999");
  files = new Map();
  const manifest = { source: { sha256: sha256(original) }, products: [
    { candidate: { id: "cabinet", name: "Cameron" }, sha256: sha256(product) },
    { candidate: { id: "couch", name: "Radley" }, sha256: sha256(product) },
    { candidate: { id: "rug", name: "Stripe Rug" }, sha256: sha256(product) },
    { candidate: { id: "light", name: "Lucca" }, sha256: sha256(product) },
  ] };
  const root = { id, status: "draft-review-required", createdAt: new Date().toISOString(), approved: false,
    estimatedFit: true, executeBefore: Date.now() + 3600000, products: manifest.products.map(p => ({ productId: p.candidate.id, name: p.candidate.name })),
    measurements: { roomWidthFt: 14 }, roomAnalysis: { immutable: true }, objectCorrections: [{ immutable: true }] };
  files.set("state.json", Buffer.from(JSON.stringify(root)));
  files.set("input-manifest.json", Buffer.from(JSON.stringify(manifest)));
  files.set("original-room.png", original); files.set("draft.png", base);
  for (let i = 2; i <= 5; i++) files.set(`product-${i}.png`, product);
  d = {
    read: async (_id, f) => { const value = files.get(f); if (!value) throw Object.assign(new Error("Not found"), { code: "ENOENT" }); return value; },
    write: async (_id, f, bytes, exclusive = true) => { if (exclusive && files.has(f)) throw new Error("Already exists"); files.set(f, bytes); },
    source: vi.fn(async () => { throw new Error("Upload forbidden"); }),
    product: vi.fn(async () => { throw new Error("Refetch forbidden"); }),
    analyzeRoom: vi.fn(async () => { throw new Error("Vision forbidden"); }),
    execute: vi.fn(async () => { throw new Error("Original renderer forbidden"); }),
    revise: vi.fn(async (input, hook) => {
      const body = await revisionRequestBody(input); await hook(body);
      return { bytes: await png("#ff0000"), contentType: "image/png", requestBodySha256: sha256(body) };
    }),
  };
  service = new AppDraftService(d);
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled(); expect(d.source).not.toHaveBeenCalled();
  expect(d.product).not.toHaveBeenCalled(); expect(d.analyzeRoom).not.toHaveBeenCalled(); expect(d.execute).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
describe("post-render review — fully offline", () => {
  it("bootstraps Draft 1 without writing evidence or generating", async () => {
    const before = new Map(files);
    const r = await service.getReview(id);
    expect(r.revisions[0]).toMatchObject({ id: "draft-1", assetName: "draft.png", approved: false, number: 1 });
    expect(files).toEqual(before); expect(d.revise).not.toHaveBeenCalled();
  });
  it("approves a particular image, persists approval across reload, and never renders", async () => {
    const untouched = Buffer.from(files.get("state.json")!);
    await service.approveRevision(id, "draft-1");
    expect((await new AppDraftService(d).getReview(id)).revisions[0].approved).toBe(true);
    expect(files.get("state.json")).toEqual(untouched);
    expect(d.revise).not.toHaveBeenCalled();
  });
  it("saves correction summaries and unchanged product inventory without changing frozen evidence", async () => {
    const before = new Map(files);
    const r = await service.saveCorrections(id, saveInput());
    expect(r.requests[0].summary.join(" ")).toContain("Keep Radley unchanged");
    expect(r.requests[0].summary.join(" ")).toContain("Keep Stripe Rug unchanged");
    expect(r.requests[0].summary.join(" ")).toContain("Keep Lucca unchanged");
    for (const [key, bytes] of before) expect(files.get(key)).toEqual(bytes);
    expect((await new AppDraftService(d).getReview(id)).requests).toEqual(r.requests);
    expect(d.revise).not.toHaveBeenCalled();
  });
  it("claims only a saved summary; dispatches exactly once and retains every previous image", async () => {
    const before = new Map(files), saved = await service.saveCorrections(id, saveInput());
    const claim = await service.claimRevision(id, { expectedVersion: saved.version, correctionSetId: saved.currentRequestId! });
    expect(d.revise).not.toHaveBeenCalled();
    const rev = claim.revisions[1];
    await Promise.all([service.runRevision(id, rev.id), service.runRevision(id, rev.id)]);
    expect(d.revise).toHaveBeenCalledTimes(1);
    const final = await service.getReview(id);
    expect(final.revisions[1]).toMatchObject({ status: "rendered", number: 2, approved: false });
    for (const [key, bytes] of before) expect(files.get(key)).toEqual(bytes);
    await expect(service.claimRevision(id, { expectedVersion: final.version, correctionSetId: saved.currentRequestId! })).rejects.toThrow("already attempted");
    expect(d.revise).toHaveBeenCalledTimes(1);
  });
  it("composites only the marked area, keeping every outside pixel exactly identical", async () => {
    const saved = await service.saveCorrections(id, saveInput());
    const claimed = await service.claimRevision(id, { expectedVersion: saved.version, correctionSetId: saved.currentRequestId! });
    await service.runRevision(id, claimed.revisions[1].id);
    const rev = (await service.getReview(id)).revisions[1];
    const a = await sharp(base).removeAlpha().raw().toBuffer(), b = await sharp(files.get(rev.assetName!)!).removeAlpha().raw().toBuffer();
    for (let y = 0; y < 80; y++) for (let x = 0; x < 100; x++) {
      const offset = (y * 100 + x) * 3;
      if (x < 10 || x >= 40 || y < 16 || y >= 48) expect(b.subarray(offset, offset + 3)).toEqual(a.subarray(offset, offset + 3));
      else expect(b[offset]).toBe(255);
    }
  });
  it("chains Draft 3 from Draft 2 without restarting selection, and persists per-image approval", async () => {
    let r = await service.saveCorrections(id, saveInput());
    r = await service.claimRevision(id, { expectedVersion: r.version, correctionSetId: r.currentRequestId! });
    const second = r.revisions[1].id; await service.runRevision(id, second);
    r = await service.getReview(id);
    r = await service.saveCorrections(id, { ...saveInput(r.version), baseRevisionId: second });
    r = await service.claimRevision(id, { expectedVersion: r.version, correctionSetId: r.currentRequestId! });
    await service.runRevision(id, r.revisions[2].id);
    r = await service.getReview(id);
    expect(r.revisions.map(v => v.number)).toEqual([1, 2, 3]);
    expect(r.revisions[2].baseRevisionId).toBe(second);
    await service.approveRevision(id, second);
    r = await new AppDraftService(d).getReview(id);
    expect(r.revisions.map(v => v.approved)).toEqual([false, true, false]);
  });
  it("removes only explicitly selected products from future revision inventory", async () => {
    let r = await service.saveCorrections(id, { ...saveInput(), corrections: [{ ...correction(), kind: "remove" }] });
    r = await service.claimRevision(id, { expectedVersion: r.version, correctionSetId: r.currentRequestId! });
    await service.runRevision(id, r.revisions[1].id);
    r = await service.getReview(id);
    expect(r.revisions[0].productIds).toContain("cabinet");
    expect(r.revisions[1].productIds).toEqual(["couch", "rug", "light"]);
    expect((d.revise as ReturnType<typeof vi.fn>).mock.calls[0][0].references).toEqual([]);
  });
  it("stops on provider failure and requires a newly saved request for a new explicit attempt", async () => {
    d.revise = vi.fn(async () => { throw new Error("Mock provider failed"); });
    let r = await service.saveCorrections(id, saveInput());
    r = await service.claimRevision(id, { expectedVersion: r.version, correctionSetId: r.currentRequestId! });
    await service.runRevision(id, r.revisions[1].id);
    r = await service.getReview(id);
    expect(r.revisions[1].status).toBe("stopped");
    expect(files.get("draft.png")).toEqual(base);
    await expect(service.claimRevision(id, { expectedVersion: r.version, correctionSetId: r.currentRequestId! })).rejects.toThrow("already attempted");
    expect(d.revise).toHaveBeenCalledTimes(1);
  });
  it("does not recover or render after a server restart", async () => {
    let r = await service.saveCorrections(id, saveInput());
    r = await service.claimRevision(id, { expectedVersion: r.version, correctionSetId: r.currentRequestId! });
    const restarted = new AppDraftService(d);
    expect((await restarted.getReview(id)).revisions[1].status).toBe("interrupted");
    await restarted.runRevision(id, r.revisions[1].id);
    expect(d.revise).not.toHaveBeenCalled();
  });
  it.each(["state", "original", "reference", "base"])("rejects changed %s evidence before provider dispatch", async kind => {
    let r = await service.saveCorrections(id, saveInput());
    if (kind === "state") {
      const s = JSON.parse(files.get("state.json")!.toString()); s.status = "prepared"; files.set("state.json", Buffer.from(JSON.stringify(s)));
    } else files.set(kind === "original" ? "original-room.png" : kind === "base" ? "draft.png" : "product-2.png", await png("#fff"));
    await expect(service.claimRevision(id, { expectedVersion: r.version, correctionSetId: r.currentRequestId! })).rejects.toThrow();
    expect(d.revise).not.toHaveBeenCalled();
  });
  it.each(["bad-region", "unknown-product", "overlong", "architecture", "stale", "missing-product"])(
    "rejects %s correction atomically with no changes", async kind => {
      const before = new Map(files), input = saveInput();
      if (kind === "bad-region") input.corrections[0].region.x = .99;
      if (kind === "unknown-product") input.corrections[0].productId = "not-selected";
      if (kind === "overlong") input.corrections[0].text = "x".repeat(1001);
      if (kind === "architecture") input.corrections[0].text = "Remove the wall";
      if (kind === "stale") input.expectedVersion = 7;
      if (kind === "missing-product") input.corrections[0].productId = null;
      await expect(service.saveCorrections(id, input)).rejects.toThrow();
      expect(files).toEqual(before); expect(d.revise).not.toHaveBeenCalled();
    });
  it("requires explicit scoped architectural consent and carries all default locks", async () => {
    let r = await service.saveCorrections(id, { ...saveInput(), corrections: [{ ...correction(), kind: "other", productId: null,
      text: "Change the wall color inside this marked area.", architectureChange: true }] });
    r = await service.claimRevision(id, { expectedVersion: r.version, correctionSetId: r.currentRequestId! });
    await service.runRevision(id, r.revisions[1].id);
    const input = (d.revise as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(revisionPrompt(input)).toContain("it never releases other locks");
    expect(revisionPrompt(input)).toContain("Preserve every product not explicitly changed");
  });
  it("does not silently bootstrap history on storage errors", async () => {
    const read = d.read;
    d.read = async (id, name) => { if (name === "review-state.json") throw new Error("Storage transport failure"); return read(id, name); };
    await expect(service.getReview(id)).rejects.toThrow("Storage transport failure");
  });
  it("uses the saved-draft capability rather than requiring a new upload after upload-token expiry", async () => {
    const root = JSON.parse(files.get("state.json")!.toString());
    root.executeBefore = 0; files.set("state.json", Buffer.from(JSON.stringify(root)));
    const saved = await service.saveCorrections(id, saveInput());
    const claim = await service.claimRevision(id, { expectedVersion: saved.version, correctionSetId: saved.currentRequestId! });
    expect(claim.revisions[1].status).toBe("rendering"); expect(d.revise).not.toHaveBeenCalled();
  });
  it("rejects another paid claim while rendering and rejects approval without an image", async () => {
    let r = await service.saveCorrections(id, saveInput());
    r = await service.claimRevision(id, { expectedVersion: r.version, correctionSetId: r.currentRequestId! });
    await expect(service.saveCorrections(id, saveInput(r.version))).rejects.toThrow("already rendering");
    await expect(service.approveRevision(id, r.revisions[1].id)).rejects.toThrow();
  });
  it("prevents concurrent sessions from silently overwriting the review journal", async () => {
    d.writeReview = async (_id, expected, bytes) => {
      const current = files.get("review-state.json");
      if ((current ? JSON.parse(current.toString()).version : 0) !== expected)
        throw new Error("Review changed; reload before saving");
      files.set("review-state.json", bytes);
    };
    const other = new AppDraftService(d);
    const results = await Promise.allSettled([
      service.saveCorrections(id, saveInput()),
      other.saveCorrections(id, { ...saveInput(), corrections: [{ ...correction(), text: "Move Cameron right." }] }),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(r => r.status === "rejected")).toHaveLength(1);
    expect((await service.getReview(id)).requests).toHaveLength(1);
    expect(d.revise).not.toHaveBeenCalled();
  });
  it("allows only one durable paid claim across independent server instances", async () => {
    const saved = await service.saveCorrections(id, saveInput()), other = new AppDraftService(d);
    const input = { expectedVersion: saved.version, correctionSetId: saved.currentRequestId! };
    const results = await Promise.allSettled([service.claimRevision(id, input), other.claimRevision(id, input)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(files.has(`revision-claim-${saved.currentRequestId}.json`)).toBe(true);
    expect(d.revise).not.toHaveBeenCalled();
  });
  it("validates the complete API request contracts", () => {
    expect(SaveDraftCorrectionsBody.safeParse(saveInput()).success).toBe(true);
    expect(SaveDraftCorrectionsBody.safeParse({ ...saveInput(), corrections: [{ ...correction(), region: null }] }).success).toBe(false);
    expect(CreateDraftRevisionBody.safeParse({ correctionSetId: "x" }).success).toBe(false);
  });
  it("rejects HTTP revision creation without the explicit paid intent header", async () => {
    const router = createAppDraftRouter({ service, read: d.read, enabled: () => true, token: () => "offline", validSource: () => true, validToken: () => true });
    const handler = router.stack.find((layer: any) => layer.route?.path.endsWith("/revise"))!.route!.stack[0].handle;
    const jsonResponse = vi.fn(), res: any = { status: vi.fn().mockReturnThis(), json: jsonResponse };
    await handler({ get: () => undefined, body: {}, params: { id } } as any, res, () => {});
    expect(res.status).toHaveBeenCalledWith(400); expect(d.revise).not.toHaveBeenCalled();
  });
});