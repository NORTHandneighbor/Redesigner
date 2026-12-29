import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import express from "express";
import request from "supertest";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppDraftService, type AppDraftDependencies, type DraftPrepareInput } from "./appDraftService.js";
import { proposeUnmeasuredRoomLayout, proposePhotoAwareRoomLayout } from "./roomLayoutPlan.js";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import { RADLEY_REFERENCE_ID } from "./draftSectionalConfiguration.js";
import { assertDraftOnlyOutbound, DRAFT_ONLY_POLICY, sha256 } from "./draftOnlyRender.js";
import { createAppDraftRouter } from "../routes/appDrafts.js";

const ids = Array.from({ length: 12 }, (_, i) => `10000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`);
let objects: Map<string, Buffer>, d: AppDraftDependencies, service: AppDraftService, image: Buffer;
const key = (id: string, file: string) => `${id}/${file}`;
const data = (count: number): DraftPrepareInput => ({
  customerFlow: true, storageKey: "/objects/uploads/30000000-0000-4000-8000-000000000001",
  sourceToken: "4102444800.offline", roomType: "living-room", direction: "",
  products: ids.slice(0, count).map(productId => ({ productId, placementIntent: "" })),
});
async function analyze(state: Awaited<ReturnType<AppDraftService["prepare"]>>) {
  const claim = await service.claimAnalysis(state.id);
  await service.runAnalysis(claim);
  return service.status(claim.id);
}
beforeEach(async () => {
  objects = new Map();
  image = await sharp({ create: { width: 24, height: 18, channels: 3, background: "#bac" } }).png().toBuffer();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("All external transport is forbidden in this test"); }));
  d = {
    source: vi.fn(async () => image),
    product: vi.fn(async id => ({ candidate: { id, name: `Catalog chair ${id.slice(-2)}`, category: "chair" }, bytes: image })),
    read: async (id, file) => { const bytes = objects.get(key(id, file)); if (!bytes) throw new Error("not found"); return bytes; },
    write: async (id, file, bytes, exclusive = true) => {
      if (exclusive && objects.has(key(id, file))) throw new Error("already claimed");
      objects.set(key(id, file), Buffer.from(bytes));
    },
    proposeLayout: vi.fn(async products => proposeUnmeasuredRoomLayout(products)),
    analyzeRoom: vi.fn(async ({ sourceSha256 }) => offlinePhotoAnalysis(sourceSha256)),
    planRoom: vi.fn(async (analysis, measured, products, changes) => proposePhotoAwareRoomLayout(analysis, measured, products, changes)),
  };
  service = new AppDraftService(d);
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

describe("customer selections: existing planner + mocked assets/planning/rendering only", () => {
  it.each([4, 7, 8, 12])("saves all %s selections with blank preferences and reopens the whole estimated proposal", async count => {
      const request = data(count);
      if (count === 7) {
        request.direction = "Keep my walnut desk exactly as photographed and retain the original clear walkway.";
        request.products[1]!.placementIntent = "Hang the selected curtains at the existing window.";
        const varied = [
          ["Linen sectional", "sofa"], ["Oatmeal curtains", "curtains"], ["Jute area rug", "rug"],
          ["Oak accent chair", "chair"], ["Everett console table", "console"], ["Aged brass lamp", "lamp"],
          ["Natural planter", "plant"],
        ];
        d.product = vi.fn(async productId => {
          const [name, category] = varied[ids.indexOf(productId)]!;
          return { candidate: { id: productId, name, category }, bytes: image };
        });
      }
      const saved = await service.prepare(request);
    expect(saved.status).toBe("analysis-required");
    expect(saved.proposal).toBeUndefined();
    expect(d.analyzeRoom).not.toHaveBeenCalled();
    const state = await analyze(saved);
    expect(state.status).toBe("layout-review");
    expect(state.products.map(p => p.productId)).toEqual(ids.slice(0, count));
    expect(state.proposal).toMatchObject({ roomDimensions: null, verifiedFit: false, mode: "photo-aware" });
    expect(state.proposal!.items).toHaveLength(count);
    expect(state.proposal!.items.every(p => p.source === "suggested" && p.preference === "" && p.placementIntent)).toBe(true);
    expect(state.proposal!.items.flatMap(p => p.guidance).join(" ")).not.toMatch(/Radley/);
    expect(d.proposeLayout).not.toHaveBeenCalled();
    expect(d.planRoom).toHaveBeenCalledTimes(1);
    expect(state.referenceCapacity).toMatchObject({ required: count, supported: 7, withinCapacity: count <= 7 });
    const reopened = new AppDraftService(d);
    expect(await reopened.status(state.id)).toEqual(state);
    if (count > 7) {
      await expect(service.prepareSelection(state.id)).rejects.toThrow(/saved/);
      expect(await service.status(state.id)).toEqual(state);
      expect(objects.has(key(state.id, "input-manifest.json"))).toBe(false);
    } else {
      const prepared = await service.prepareSelection(state.id);
      expect(prepared.status).toBe("prepared");
      expect(prepared.compilerWordCount).toBeLessThanOrEqual(850);
      const body = JSON.parse((await d.read(state.id, "outbound-request-body.json")).toString()).input;
      expect(body.input_images).toHaveLength(count + 1);
      for (const item of state.proposal!.items) expect(body.prompt).toContain(item.placementIntent);
      expect(body.prompt).toContain("camera position, framing, perspective, windows, doors, ceiling, wall positions, and fixed architecture unchanged");
      expect(body.prompt).not.toContain("PERSISTED ROOM ANALYSIS + AUTHORITATIVE MEASUREMENTS");
      if (count === 7) {
        expect(body.prompt).toContain(request.direction);
        expect(body.prompt).toContain(request.products[1]!.placementIntent);
        expect(body.prompt).toContain("Linen sectional");
        expect(body.prompt).toContain("Oatmeal curtains");
        expect(body.prompt).toContain("warm inviting glow");
      }
      expect(await service.prepareSelection(state.id)).toEqual(prepared);
    }
  });
  it("retains Radley topology, opposite-wall Everett preference and an explicitly unverified rug size", async () => {
    const payload = data(3);
    payload.products[0].productId = RADLEY_REFERENCE_ID;
    payload.products[1].placementIntent = "Place Everett against the back wall opposite the couch.";
    d.product = vi.fn(async id => ({ bytes: image, candidate: { id,
      name: id === RADLEY_REFERENCE_ID ? "Radley Couch" : id === ids[1] ? "Everett Long Wood Foyer Table" : "Variable-size Rug",
      category: id === RADLEY_REFERENCE_ID ? "sofa" : id === ids[1] ? "console" : "rug" } }));
    const state = await analyze(await service.prepare(payload));
    expect(state.proposal!.items[0].guidance.join(" ")).toContain("two middle seats, corner and backed right return");
    expect(state.proposal!.items[1].guidance).toEqual([]);
    expect(state.proposal!.items[1].placementIntent).toBe(payload.products[1].placementIntent);
    expect(state.proposal!.items[2].warnings.join(" ")).toMatch(/size.*not verified/);
    await service.prepareSelection(state.id);
    const prompt = JSON.parse((await d.read(state.id, "outbound-request-body.json")).toString()).input.prompt;
    expect(prompt).toContain(payload.products[1].placementIntent);
    expect(prompt).toContain("never mirror, rearrange modules or convert a backed return into another chaise");
    expect(prompt).not.toMatch(/\b(?:8x10|9x12|widthFt|lengthFt)\b/);
  });
  it("surfaces blocking architecture preferences without changing the saved selection", async () => {
    const payload = data(4); payload.products[0].placementIntent = "Remove the window to put this chair there.";
    const state = await analyze(await service.prepare(payload));
    expect(state.proposal!.items[0].placementIntent).toBe(payload.products[0].placementIntent);
    expect(state.proposal!.conflicts.some(c => c.blocking)).toBe(true);
    await expect(service.prepareSelection(state.id)).rejects.toThrow(/conflicts/);
    expect((await service.status(state.id)).products).toHaveLength(4);
    payload.products[0].placementIntent = "Do not remove the window. Keep the chair clear of it.";
    const safe = await analyze(await service.prepare(payload));
    expect(safe.proposal!.conflicts.some(c => c.code === "architecture-preference")).toBe(false);
  });
  it("counts secondary required views separately and sends every one when capacity permits", async () => {
    const extra = await sharp({ create: { width: 24, height: 18, channels: 3, background: "#abc" } }).png().toBuffer();
    d.selection = async id => ({ candidate: { id, name: `Catalog chair ${id.slice(-2)}`, category: "chair" },
      references: id === ids[0] ? [{ bytes: image }, { bytes: extra }] : [{ bytes: image }] });
    const state = await analyze(await service.prepare(data(5)));
    expect(state.referenceCapacity).toMatchObject({ required: 6, withinCapacity: true });
    await service.prepareSelection(state.id);
    const body = JSON.parse((await d.read(state.id, "outbound-request-body.json")).toString()).input;
    expect(body.input_images).toHaveLength(7);
    expect(sha256(Buffer.from(body.input_images[6].split(",")[1], "base64"))).toBe(sha256(extra));
    expect(body.prompt).toContain("additional required view");
    const over = await analyze(await service.prepare(data(7)));
    expect(over.referenceCapacity).toMatchObject({ required: 8, withinCapacity: false });
    await expect(service.prepareSelection(over.id)).rejects.toThrow(/8 product photos/);
    expect((await service.status(over.id)).products).toHaveLength(7);
  });
  it("retains products with unavailable references and blocks preparing them explicitly", async () => {
    d.selection = async id => ({ candidate: { id, name: "Selected unavailable chair", category: "chair" },
      references: [{ error: "Catalog image missing" }] });
    const state = await analyze(await service.prepare(data(4)));
    expect(state.products).toHaveLength(4);
    expect(state.products.every(p => p.referenceAvailable === false)).toBe(true);
    expect(state.referenceCapacity!.missingProductIds).toEqual(ids.slice(0, 4));
    expect(state.proposal!.conflicts.filter(c => c.code === "missing-reference").every(c => c.blocking)).toBe(true);
    await expect(service.prepareSelection(state.id)).rejects.toThrow(/unavailable/);
  });
  it("rejects mocked plans that omit selections, override preferences, or invent dimensions", async () => {
    d.planRoom = async (a, m, products) => ({ ...proposePhotoAwareRoomLayout(a, m, products), items: [] });
    const missing = await analyze(await service.prepare(data(4)));
    expect(missing.status).toBe("analysis-failed");
    expect(missing.products).toHaveLength(4);
    d.planRoom = async (a, m, products) => ({ ...proposePhotoAwareRoomLayout(a, m, products), roomDimensions: { widthFt: 12 } as never });
    expect((await analyze(await service.prepare(data(4)))).status).toBe("analysis-failed");
  });
  it("supports the protected save -> review -> prepare -> mocked render/download route without live calls", async () => {
    d.execute = vi.fn(async prepared => {
      assertDraftOnlyOutbound(prepared, prepared.body);
      expect(prepared.compilation.references).toHaveLength(6);
      await prepared.beforeDispatch?.();
      await writeFile(path.join(prepared.input.outputDir, "draft.png"), image);
      const receipt = { ...DRAFT_ONLY_POLICY, renderAttempts: 1, imageFile: "draft.png", imageSha256: sha256(image),
        imageContentType: "image/png", requestBodySha256: prepared.bodySha256, planHash: prepared.input.expectedPlanHash,
        stoppedBeforeGrading: true, completedAt: "offline" };
      await writeFile(path.join(prepared.input.outputDir, "completion-receipt.json"), JSON.stringify(receipt));
      expect(await readFile(path.join(prepared.input.outputDir, "original-room.png"))).toEqual(image);
      return receipt;
    });
    const router = createAppDraftRouter({ service, enabled: () => true, validSource: () => true,
      token: () => "offline", validToken: (_id, token) => token === "offline", read: d.read });
    const app = express().use(express.json()).use("/api", router);
    const saved = await request(app).post("/api/image-gen/drafts").send({ ...data(5), direction: undefined,
      products: ids.slice(0, 5).map(productId => ({ productId })) }).expect(201);
    const id = saved.body.id;
    await request(app).post(`/api/image-gen/drafts/${id}/prepare`).set("X-Draft-Token", "offline").expect(422);
    await analyze(saved.body);
    await request(app).post(`/api/image-gen/drafts/${id}/execute`).set("X-Draft-Token", "offline")
      .set("X-Draft-Intent", "single-attempt-no-grading").expect(409);
    await request(app).post(`/api/image-gen/drafts/${id}/prepare`).expect(403);
    await request(app).post(`/api/image-gen/drafts/${id}/prepare`).set("X-Draft-Token", "offline").expect(200);
    await request(app).get(`/api/image-gen/drafts/${id}/assets/product-6.png`).set("X-Draft-Token", "offline").expect(200);
    const claim = await service.claim(id); await service.run(claim);
    expect((await service.status(id)).status).toBe("draft-review-required");
    expect(await d.read(id, "draft.png")).toEqual(image);
    expect(d.execute).toHaveBeenCalledTimes(1);
    await expect(service.claim(id)).rejects.toThrow();
  });
});