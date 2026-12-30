import { writeFile } from "node:fs/promises";
import path from "node:path";
import express from "express";
import request from "supertest";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildStudioDraftRequest } from "@workspace/catalog-browser";
import { AppDraftService, type AppDraftDependencies } from "./appDraftService.js";
import { proposePhotoAwareRoomLayout } from "./roomLayoutPlan.js";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import { assertDraftOnlyOutbound, DRAFT_ONLY_POLICY, sha256 } from "./draftOnlyRender.js";
import { createAppDraftRouter } from "../routes/appDrafts.js";

const sofaId = "10000000-0000-4000-8000-000000000001";
let objects: Map<string, Buffer>, d: AppDraftDependencies, service: AppDraftService, image: Buffer;
const key = (id: string, file: string) => `${id}/${file}`;

beforeEach(async () => {
  objects = new Map();
  image = await sharp({ create: { width: 24, height: 18, channels: 3, background: "#bca" } }).png().toBuffer();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("All external transport is forbidden in this test"); }));
  d = {
    source: vi.fn(async () => image),
    product: vi.fn(async id => ({ candidate: { id, name: "Macy's Radley Couch", category: "sofa" }, bytes: image })),
    selection: vi.fn(async id => ({ candidate: { id, name: "Macy's Radley Couch", category: "sofa" }, references: [{ bytes: image }] })),
    read: async (id, file) => { const bytes = objects.get(key(id, file)); if (!bytes) throw new Error("not found"); return bytes; },
    write: async (id, file, bytes, exclusive = true) => {
      if (exclusive && objects.has(key(id, file))) throw new Error("already claimed");
      objects.set(key(id, file), Buffer.from(bytes));
    },
    analyzeRoom: vi.fn(async ({ sourceSha256 }) => {
      const analysis = offlinePhotoAnalysis(sourceSha256);
      analysis.observations.existingFurniture[0].zoneId = "main-zone";
      return analysis;
    }),
    planRoom: vi.fn(async (analysis, measured, products, _request, changes, keep) =>
      proposePhotoAwareRoomLayout(analysis, measured, products, "", changes, keep)),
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

async function studioDraft(keepCategories: string[]) {
  const router = createAppDraftRouter({ service, enabled: () => true, validSource: () => true,
    token: () => "offline", validToken: (_id, token) => token === "offline", read: d.read });
  const app = express().use(express.json()).use("/api", router);
  const body = buildStudioDraftRequest({
    storageKey: "/objects/uploads/30000000-0000-4000-8000-000000000001",
    sourceToken: "4102444800.offline", roomType: "living-room", keepCategories,
    products: [{ productId: sofaId, placementIntent: "Place the sofa on the back wall." }],
  });
  expect(body).not.toHaveProperty("changeCategories");
  const saved = await request(app).post("/api/image-gen/drafts").send(body).expect(201);
  expect(saved.body.customerAutoFlow).toBeUndefined();
  const claim = await service.claimAnalysis(saved.body.id);
  await service.runAnalysis(claim);
  return { app, id: saved.body.id as string };
}

describe("studio keep list", () => {
  it("keeps a checked sofa in the saved project and the render prompt", async () => {
    const { app, id } = await studioDraft(["sofa-sectional"]);
    const status = await request(app).get(`/api/image-gen/drafts/${id}`).set("X-Draft-Token", "offline").expect(200);
    expect(status.body.keepCategories).toEqual(["sofa-sectional"]);
    expect(status.body.products.map((product: { name: string }) => product.name)).toContain("Macy's Radley Couch");
    const prepared = await request(app).post(`/api/image-gen/drafts/${id}/prepare`).set("X-Draft-Token", "offline").expect(200);
    expect(prepared.body.keepCategories).toEqual(["sofa-sectional"]);
    const prompt = JSON.parse((await d.read(id, "outbound-request-body.json")).toString()).input.prompt as string;
    expect(prompt).toContain("Keep these exactly as photographed, same piece, position, and look: Sofa / sectional.");
    expect(prompt).toContain("Same camera position, same framing, same lens perspective");
    expect(prompt).toContain("Never add, remove, enlarge or move windows, doors, openings, or walls.");
    expect(prompt).toContain("warm, golden, cozy editorial lighting");
    expect(prompt).toContain("Reproduce each product exactly as in its reference photo");
    expect(prompt).toContain("Macy's Radley Couch");
  });

  it("prepares a studio draft when nothing is kept", async () => {
    const { app, id } = await studioDraft([]);
    const prepared = await request(app).post(`/api/image-gen/drafts/${id}/prepare`).set("X-Draft-Token", "offline").expect(200);
    expect(prepared.body.status).toBe("prepared");
    expect(prepared.body.keepCategories).toBeUndefined();
    const prompt = JSON.parse((await d.read(id, "outbound-request-body.json")).toString()).input.prompt as string;
    expect(prompt).not.toContain("Keep these exactly as photographed");
    expect(prompt).toContain("Macy's Radley Couch");
  });
});
