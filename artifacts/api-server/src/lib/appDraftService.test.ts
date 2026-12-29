import express from "express";
import request from "supertest";
import sharp from "sharp";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { AppDraftService, type AppDraftDependencies, type DraftPrepareInput } from "./appDraftService.js";
import { createAppDraftRouter } from "../routes/appDrafts.js";
import { compileV2RendererInput, V2RendererPromptBudgetError } from "./designDirectorRendererV2.js";
import { buildAppDraftPlan } from "./appDraftPlan.js";
import { RADLEY_REFERENCE_ID } from "./draftSectionalConfiguration.js";

const ids = ["10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000002"];
let objects: Map<string, Buffer>;
let deps: AppDraftDependencies;
let service: AppDraftService;
let data: DraftPrepareInput;
let output: Buffer;
const fetchMock = vi.fn();
const key = (id: string, file: string) => `${id}/${file}`;
beforeEach(async () => {
  objects = new Map();
  const source = await sharp({ create: { width: 32, height: 24, channels: 3, background: "#aaccee" } }).jpeg().toBuffer();
  output = await sharp({ create: { width: 16, height: 12, channels: 3, background: "#ccbbaa" } }).png().toBuffer();
  deps = {
    source: vi.fn(async () => source),
    product: vi.fn(async id => ({ candidate: { id, name: `Test product ${id.slice(-1)}`, category: "sofa" }, bytes: output })),
    read: async (id, file) => {
      const bytes = objects.get(key(id, file));
      if (!bytes) throw new Error("not found"); return bytes;
    },
    write: async (id, file, bytes, exclusive = true) => {
      if (exclusive && objects.has(key(id, file))) throw new Error("already claimed");
      objects.set(key(id, file), Buffer.from(bytes));
    },
  };
  service = new AppDraftService(deps);
  data = {
    storageKey: "/objects/uploads/30000000-0000-4000-8000-000000000001",
    sourceToken: "4102444800.offline-source", roomType: "living-room", direction: "Use the selected pieces only.",
    products: [{ productId: ids[0], placementIntent: "Place it against the left wall, facing the window." }],
  };
  vi.stubEnv("REPLICATE_API_TOKEN", "offline-only-placeholder");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (_url, init) => init?.method === "POST"
    ? new Response(JSON.stringify({ id: "offline-only", status: "succeeded", output: "https://replicate.delivery/offline.png" }))
    : new Response(output, { headers: { "Content-Type": "image/png" } }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("app draft flow — private storage and all provider transport mocked", () => {
  it("keeps full Direction and a couch note beyond the former 240-character cutoff; compiles under the draft budget", async () => {
    const candidates = [
      { id: RADLEY_REFERENCE_ID, name: "Macy's Radley Couch", category: "sofa" },
      { id: "d7629033-3501-4209-8935-01aea122b8f0", name: "Everett Long Wood Foyer Table", category: "console" },
      { id: ids[1], name: "Selected vintage-pattern washable rug", category: "rug" },
    ];
    deps.product = vi.fn(async id => ({ candidate: candidates.find(p => p.id === id)!, bytes: output }));
    data.direction = "Preserve the room, camera, framing and architecture. Use these three products. Keep the sectional's catalog configuration exact. Put Everett against the back wall opposite the couch. Keep circulation clear.";
    expect(data.direction.length).toBe(206);
    data.products = [
      { productId: candidates[0].id, placementIntent: "Rotate the entire Radley toward the focal wall. Preserve left chaise, two middle seats, corner and backed right return; do not mirror or rearrange modules. From behind, the catalog-left chaise belongs image-right near the window. Never turn the backed return into another chaise." },
      { productId: candidates[1].id, placementIntent: "Place Everett against the back wall opposite the couch, not behind the couch or floating in the room." },
      { productId: candidates[2].id, placementIntent: "Place the rug beneath the couch seating zone without changing the room or camera." },
    ];
    expect(data.products[0].placementIntent.length).toBeGreaterThan(240);
    const planProducts = data.products.map(p => ({
      candidate: candidates.find(c => c.id === p.productId)!,
      placementIntent: p.placementIntent,
    }));
    // Prove the former fresh compiler ignored Direction, not that React sent stale state.
    const longerDirection = `${data.direction} Keep all modules connected; never mirror, rearrange or add a new chaise`;
    expect(longerDirection.length).toBe(278);
    const legacyCounts = [data.direction, longerDirection].map(direction => {
      try {
        return compileV2RendererInput({
          plan: buildAppDraftPlan(data.roomType, direction, planProducts),
          originalRoomImage: "offline://room",
          eligibleCatalogCandidates: candidates.map(c => ({ ...c, primaryReferenceImage: { url: `offline://${c.id}` } })),
          freshCatalogFurnishing: true,
        }).wordCount;
      } catch (e) {
        if (e instanceof V2RendererPromptBudgetError) return e.wordCount;
        throw e;
      }
    });
    expect(legacyCounts[0]).toBe(legacyCounts[1]);
    const router = createAppDraftRouter({ service, enabled: () => true, validSource: () => true,
      token: () => "offline-capability", validToken: () => true, read: deps.read });
    const app = express().use(express.json()).use("/api", router);
    const response = await request(app).post("/api/image-gen/drafts").send(data).expect(201);
    const state = response.body;
    const prompt = JSON.parse((await deps.read(state.id, "outbound-request-body.json")).toString()).input.prompt;
    expect(prompt).toContain(data.direction);
    for (const p of data.products) expect(prompt).toContain(p.placementIntent);
    expect(prompt).toContain("never mirror, rearrange modules or convert a backed return into another chaise");
    expect(prompt).toContain("do not reframe, zoom, raise the viewpoint or resize openings");
    expect(state.compilerWordCount).toBe(prompt.trim().split(/\s+/).length);
    expect(state.compilerWordCount).toBeLessThanOrEqual(700);
    expect(prompt).toContain("warm, golden, cozy editorial lighting");
    expect(state.products.map((p: { placementIntent: string }) => p.placementIntent)).toEqual(data.products.map(p => p.placementIntent));
    expect(fetchMock).not.toHaveBeenCalled();
    // Transport changes must really reach compilation, not a cached preparation.
    data.direction = "Keep every room and camera feature unchanged. Use the three selected products and exact placements only.";
    const updated = await request(app).post("/api/image-gen/drafts").send(data).expect(201);
    expect(updated.body.id).not.toBe(state.id);
    expect(updated.body.compilerWordCount).toBeLessThan(state.compilerWordCount);
    const updatedPrompt = JSON.parse((await deps.read(updated.body.id, "outbound-request-body.json")).toString()).input.prompt;
    expect(updatedPrompt).toContain(data.direction);
    expect(updatedPrompt).not.toContain("User direction (subject to preservation and catalog locks): Preserve the room,");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects an over-budget draft explicitly instead of cutting user instructions", async () => {
    data.direction = "exact ".repeat(49).trim();
    data.products = ids.map(productId => ({ productId, placementIntent: "in ".repeat(160).trim() }));
    await expect(service.prepare(data)).rejects.toThrow(/No instructions were truncated/);
    expect(objects.size).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("prepares a new room offline, retains exact upload and frozen references, executes once and downloads exact PNG", async () => {
    const state = await service.prepare(data);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "prepared", approved: false, estimatedFit: true });
    const body = (await deps.read(state.id, "outbound-request-body.json")).toString();
    expect(JSON.parse(body).input.prompt).toContain(data.products[0].placementIntent);
    expect(JSON.parse(body).input.input_images).toHaveLength(2);
    expect(await deps.read(state.id, "source-upload.bin")).toEqual(await deps.source(data.storageKey));
    const claim = await service.claim(state.id);
    await service.run(claim);
    expect(await service.status(state.id)).toMatchObject({ status: "draft-review-required", approved: false });
    const savedDraft = await deps.read(state.id, "draft.png");
    const sourceSize = await sharp(await deps.read(state.id, "original-room.png")).metadata();
    const draftSize = await sharp(savedDraft).metadata();
    expect(draftSize.width! / draftSize.height!).toBeCloseTo(sourceSize.width! / sourceSize.height!, 2);
    const receipt = JSON.parse((await deps.read(state.id, "completion-receipt.json")).toString());
    expect(receipt).toMatchObject({ liveGradingCalls: 0, planningCalls: 0, corrections: 0, retries: 0, registeredProductionJob: false, automaticRecovery: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].body).toBe(body);
    await expect(service.claim(state.id)).rejects.toThrow();
    await service.run(claim); // durable provider claim also rejects accidental second continuation
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("claims atomically across concurrent requests and never resumes after restart", async () => {
    const state = await service.prepare(data);
    const claims = await Promise.allSettled([service.claim(state.id), service.claim(state.id)]);
    expect(claims.filter(x => x.status === "fulfilled")).toHaveLength(1);
    const restarted = new AppDraftService(deps);
    expect(await restarted.status(state.id)).toMatchObject({ status: "interrupted" });
    await expect(restarted.claim(state.id)).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([402, 429, 500])("stops on HTTP %s without grading, retry, correction or recovery", async status => {
    fetchMock.mockResolvedValue(new Response("offline provider failure", { status }));
    const state = await service.prepare(data);
    await service.run(await service.claim(state.id));
    expect(await service.status(state.id)).toMatchObject({ status: "stopped", approved: false });
    await expect(service.claim(state.id)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect([...objects.keys()].some(k => k.includes("failure-"))).toBe(true);
  });
  it("never resubmits after ambiguous transport loss", async () => {
    fetchMock.mockRejectedValue(new Error("offline transport loss"));
    const state = await service.prepare(data);
    await service.run(await service.claim(state.id));
    expect((await service.status(state.id)).status).toBe("stopped");
    await expect(service.claim(state.id)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("rejects changed prepared requests before provider submission", async () => {
    const state = await service.prepare(data);
    objects.set(key(state.id, "outbound-request-body.json"), Buffer.from("{}"));
    await service.run(await service.claim(state.id));
    expect((await service.status(state.id)).status).toBe("stopped");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("never creates a new plan or render when catalog reference retrieval fails", async () => {
    deps.product = vi.fn(async () => { throw new Error("missing reference"); });
    await expect(service.prepare(data)).rejects.toThrow("missing reference");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("supports two selected products without inheriting Everett or the historical room layout", async () => {
    data.products.push({ productId: ids[1], placementIntent: "Center it on the wall beside the door." });
    const state = await service.prepare(data);
    const body = JSON.parse((await deps.read(state.id, "outbound-request-body.json")).toString());
    expect(body.input.input_images).toHaveLength(3);
    expect(body.input.prompt).toContain(data.products[1].placementIntent);
    expect(body.input.prompt).not.toContain("Everett");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("protects preparation, execution intent, read-only status and downloadable PNG through HTTP", async () => {
    const router = createAppDraftRouter({
      service, enabled: () => true, read: deps.read,
      validSource: (_key, token) => token === data.sourceToken,
      token: id => `offline:${id}`, validToken: (id, token) => token === `offline:${id}`,
    });
    const app = express().use(express.json()).use("/api", router);
    await request(app).post("/api/image-gen/drafts").send({ ...data, sourceToken: "bad" }).expect(403);
    await request(app).post("/api/image-gen/drafts").send({ ...data, products: [...data.products, ...data.products] }).expect(400);
    const prepared = await request(app).post("/api/image-gen/drafts").send(data).expect(201);
    const { id, token } = prepared.body;
    expect(fetchMock).not.toHaveBeenCalled();
    await request(app).get(`/api/image-gen/drafts/${id}`).expect(403);
    await request(app).post(`/api/image-gen/drafts/${id}/execute`).set("X-Draft-Token", token).expect(400);
    await request(app).post(`/api/image-gen/drafts/${id}/execute`).set("X-Draft-Token", token)
      .set("X-Draft-Intent", "single-attempt-no-grading").expect(202);
    await expect.poll(async () => (await service.status(id)).status).toBe("draft-review-required");
    await request(app).get(`/api/image-gen/drafts/${id}`).set("X-Draft-Token", token).expect(200);
    const download = await request(app).get(`/api/image-gen/drafts/${id}/assets/draft.png`).set("X-Draft-Token", token).expect(200);
    expect(download.headers["content-type"]).toContain("image/png");
    const sourceSize = await sharp(await deps.read(id, "original-room.png")).metadata();
    const draftSize = await sharp(download.body).metadata();
    expect(draftSize.width! / draftSize.height!).toBeCloseTo(sourceSize.width! / sourceSize.height!, 2);
    await request(app).post(`/api/image-gen/drafts/${id}/execute`).set("X-Draft-Token", token)
      .set("X-Draft-Intent", "single-attempt-no-grading").expect(409);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("is disabled when the route availability policy denies access", async () => {
    const app = express().use(createAppDraftRouter({
      service, enabled: () => false, read: deps.read, validSource: () => true, token: () => "", validToken: () => true,
    }));
    await request(app).post("/image-gen/drafts").expect(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("does not extend the upload capability's generation expiry", async () => {
    data.sourceToken = "1.offline-expired";
    const state = await service.prepare(data);
    await expect(service.claim(state.id)).rejects.toThrow("expired");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("freezes sectional instructions into new app preparations and rejects old unexecuted preparations", async () => {
    data.products[0].productId = "78195134-5e0b-415c-bd1e-162e22838420";
    const state = await service.prepare(data);
    const manifest = JSON.parse((await deps.read(state.id, "input-manifest.json")).toString());
    expect(manifest.sectionalConfigurationPolicy).toBe("catalog-rigid-assembly-v1");
    const body = JSON.parse((await deps.read(state.id, "outbound-request-body.json")).toString());
    expect(body.input.prompt).toContain("catalog-left chaise appears image-right");
    delete manifest.sectionalConfigurationPolicy;
    objects.set(key(state.id, "input-manifest.json"), Buffer.from(JSON.stringify(manifest)));
    await expect(service.claim(state.id)).rejects.toThrow("predates sectional configuration locks");
    expect(objects.has(key(state.id, "execution-claim.json"))).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});