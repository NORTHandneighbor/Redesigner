import { writeFile } from "node:fs/promises";
import path from "node:path";
import express from "express";
import request from "supertest";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppDraftService, type AppDraftDependencies } from "./appDraftService.js";
import { proposePhotoAwareRoomLayout } from "./roomLayoutPlan.js";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import { assertDraftOnlyOutbound, DRAFT_ONLY_POLICY, sha256 } from "./draftOnlyRender.js";
import { createAppDraftRouter } from "../routes/appDrafts.js";

const products = [
  { id: "10000000-0000-4000-8000-000000000001", name: "Macy's Radley Couch", category: "sectional" },
  { id: "10000000-0000-4000-8000-000000000002", name: "Carter's by DaVinci Arlo Recliner Cozy Cream", category: "chair" },
  { id: "10000000-0000-4000-8000-000000000003", name: "Lucca Iron Chandelier", category: "lamp" },
  { id: "10000000-0000-4000-8000-000000000004", name: "Classic Voile Sheer Curtain Set of 2", category: "curtains" },
  { id: "10000000-0000-4000-8000-000000000005", name: "Oak living room console", category: "console" },
];
const changeCategories = ["sofa-sectional", "accent-chairs", "lighting", "window-treatments", "console-table"];

let objects: Map<string, Buffer>, d: AppDraftDependencies, service: AppDraftService, image: Buffer;
const key = (id: string, file: string) => `${id}/${file}`;

beforeEach(async () => {
  objects = new Map();
  image = await sharp({ create: { width: 24, height: 18, channels: 3, background: "#cba" } }).png().toBuffer();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("All external transport is forbidden in this test"); }));
  d = {
    source: vi.fn(async () => image),
    product: vi.fn(async id => {
      const product = products.find(item => item.id === id)!;
      return { candidate: product, bytes: image };
    }),
    selection: vi.fn(async id => {
      const product = products.find(item => item.id === id)!;
      return { candidate: product, references: [{ bytes: image }] };
    }),
    read: async (id, file) => { const bytes = objects.get(key(id, file)); if (!bytes) throw new Error("not found"); return bytes; },
    write: async (id, file, bytes, exclusive = true) => {
      if (exclusive && objects.has(key(id, file))) throw new Error("already claimed");
      objects.set(key(id, file), Buffer.from(bytes));
    },
    analyzeRoom: vi.fn(async ({ sourceSha256 }) => offlinePhotoAnalysis(sourceSha256)),
    planRoom: vi.fn(async (analysis, measured, selected, changes) => proposePhotoAwareRoomLayout(analysis, measured, selected, "", changes)),
    execute: vi.fn(async prepared => {
      assertDraftOnlyOutbound(prepared, prepared.body);
      await prepared.beforeDispatch?.();
      await writeFile(path.join(prepared.input.outputDir, "draft.png"), image);
      const receipt = { ...DRAFT_ONLY_POLICY, renderAttempts: 1, imageFile: "draft.png", imageSha256: sha256(image),
        imageContentType: "image/png", requestBodySha256: prepared.bodySha256, planHash: prepared.input.expectedPlanHash,
        stoppedBeforeGrading: true, completedAt: "offline" };
      await writeFile(path.join(prepared.input.outputDir, "completion-receipt.json"), JSON.stringify(receipt));
      return receipt;
    }),
  };
  service = new AppDraftService(d);
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

async function analyze(id: string) {
  const claim = await service.claimAnalysis(id);
  await service.runAnalysis(claim);
  return service.status(id);
}

describe("customer prepare conflicts — mocked vision and render only", () => {
  it("keeps studio conflict review and lets the customer path reach render", async () => {
    const router = createAppDraftRouter({ service, enabled: () => true, validSource: () => true,
      token: () => "offline", validToken: (_id, token) => token === "offline", read: d.read });
    const app = express().use(express.json()).use("/api", router);
    const payload = {
      customerFlow: true, storageKey: "/objects/uploads/30000000-0000-4000-8000-000000000001",
      sourceToken: "4102444800.offline", roomType: "living-room",
      products: products.map(product => ({ productId: product.id })),
    };

    const studio = await request(app).post("/api/image-gen/drafts").send(payload).expect(201);
    await analyze(studio.body.id);
    const studioState = await service.status(studio.body.id);
    expect(studioState.proposal!.conflicts.some(conflict => conflict.blocking && conflict.productIds.includes(products[2].id))).toBe(true);
    expect(studioState.proposal!.conflicts.find(conflict => conflict.blocking)?.code).toBe("replacement-review-required");
    await request(app).post(`/api/image-gen/drafts/${studio.body.id}/prepare`).set("X-Draft-Token", "offline").expect(422);

    const customer = await request(app).post("/api/image-gen/drafts").send({ ...payload, changeCategories }).expect(201);
    expect(customer.body.customerAutoFlow).toBe(true);
    const analyzed = await analyze(customer.body.id);
    expect(analyzed.proposal!.conflicts.some(conflict => conflict.blocking)).toBe(false);
    const chandelier = analyzed.proposal!.items.find(item => item.productId === products[2].id);
    expect(chandelier && "action" in chandelier ? chandelier.action : undefined).toBe("add");
    const prepared = await request(app).post(`/api/image-gen/drafts/${customer.body.id}/prepare`)
      .set("X-Draft-Token", "offline").set("X-Customer-Auto-Flow", "1").expect(200);
    expect(prepared.body.status).toBe("prepared");
    await request(app).post(`/api/image-gen/drafts/${customer.body.id}/execute`).set("X-Draft-Token", "offline")
      .set("X-Draft-Intent", "single-attempt-no-grading").expect(202);
    await expect.poll(async () => (await service.status(customer.body.id)).status).toBe("draft-review-required");
    expect(d.execute).toHaveBeenCalledTimes(1);
    expect(await d.read(customer.body.id, "draft.png")).toEqual(image);
    const prompt = JSON.parse((await d.read(customer.body.id, "outbound-request-body.json")).toString()).input.prompt;
    expect(prompt).toContain("Lucca Iron Chandelier");
    expect(prompt).toContain("Relight the whole scene");
    expect(prompt).toContain("warm, golden, cozy editorial lighting");
    expect(prompt).toContain("Same camera position, same framing, same lens perspective");
    expect(prompt).toContain("Never add, remove, enlarge or move windows, doors, openings, or walls. If no window is visible, do not create one.");
    expect(prompt).toContain("Hang curtains and window treatments ONLY on these existing windows.");
    expect(prompt).toContain("Classic Voile Sheer Curtain Set of 2");
    expect(prompt).toContain("Keep the existing rug and its pattern exactly as photographed");
    expect(prompt).toContain("sectional with chaise");
    expect(prompt).toContain("Reproduce each product exactly as in its reference photo");
    const body = JSON.parse((await d.read(customer.body.id, "outbound-request-body.json")).toString()).input;
    expect(body.input_images).toHaveLength(prepared.body.products.length + 1);
    expect(body.aspect_ratio).not.toBe("1:1");
    expect(prompt).toContain("Macy's Radley Couch (Image 2)");
  });

  it("drops a saved foyer table when a customer draft is prepared again", async () => {
    const foyer = { id: "10000000-0000-4000-8000-000000000006", name: "Everett Long Wood Foyer Table", category: "console" };
    d.selection = vi.fn(async id => {
      const product = [...products, foyer].find(item => item.id === id)!;
      return { candidate: product, references: [{ bytes: image }] };
    });
    const saved = await service.prepare({
      customerFlow: true, customerAutoFlow: true, changeCategories: changeCategories as never,
      storageKey: "/objects/uploads/30000000-0000-4000-8000-000000000001",
      sourceToken: "4102444800.offline", roomType: "living-room", direction: "",
      products: [...products, foyer].map(product => ({ productId: product.id, placementIntent: "" })),
    });
    await analyze(saved.id);
    const prepared = await service.prepareSelection(saved.id, true);
    expect(prepared.products.map(product => product.name)).not.toContain(foyer.name);
    const prompt = JSON.parse((await d.read(saved.id, "outbound-request-body.json")).toString()).input.prompt;
    expect(prompt).not.toContain(foyer.name);
    expect(prompt).toContain("Do not place a console table or foyer table in the middle of the living room.");
  });

  it("skips curtains when the empty room has no confirmed window", async () => {
    d.analyzeRoom = vi.fn(async ({ sourceSha256 }) => {
      const analysis = offlinePhotoAnalysis(sourceSha256);
      analysis.observations.windows = [];
      analysis.observations.existingFurniture = [];
      analysis.observations.permanentFeatures = [];
      return analysis;
    });
    const saved = await service.prepare({
      customerFlow: true, customerAutoFlow: true, changeCategories: changeCategories as never,
      storageKey: "/objects/uploads/30000000-0000-4000-8000-000000000001",
      sourceToken: "4102444800.offline", roomType: "living-room", direction: "",
      products: products.map(product => ({ productId: product.id, placementIntent: "" })),
    });
    await analyze(saved.id);
    const prepared = await service.prepareSelection(saved.id, true);
    expect(prepared.products.map(product => product.name)).not.toContain("Classic Voile Sheer Curtain Set of 2");
    expect(prepared.products.map(product => product.name)).toContain("Macy's Radley Couch");
    const prompt = JSON.parse((await d.read(saved.id, "outbound-request-body.json")).toString()).input.prompt;
    expect(prompt).not.toContain("Classic Voile Sheer Curtain Set of 2");
    expect(prompt).toContain("Never add, remove, enlarge or move windows, doors, openings, or walls. If no window is visible, do not create one.");
    expect(prompt).toContain("No window is confirmed in this photograph. Do not add curtains, drapes, shades, blinds, curtain rods, or a window.");
    expect(prompt).toContain("Hang sconces, curtain rods, art, and mirrors only on walls that are already visible.");
  });

  it("retries an already analyzed customer draft without the saved auto-flow flag", async () => {
    const saved = await service.prepare({
      customerFlow: true, storageKey: "/objects/uploads/30000000-0000-4000-8000-000000000001",
      sourceToken: "4102444800.offline", roomType: "living-room", direction: "",
      products: products.map(product => ({ productId: product.id, placementIntent: "" })),
    });
    const analyzed = await analyze(saved.id);
    expect(analyzed.customerAutoFlow).toBeUndefined();
    expect(analyzed.proposal!.conflicts.some(conflict => conflict.blocking)).toBe(true);
    await expect(service.prepareSelection(saved.id)).rejects.toThrow(/conflicts/);
    const prepared = await service.prepareSelection(saved.id, true);
    expect(prepared.status).toBe("prepared");
    expect(prepared.proposal!.conflicts.some(conflict => conflict.blocking)).toBe(false);
  });
});
