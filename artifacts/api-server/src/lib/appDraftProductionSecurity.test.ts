import { writeFile } from "node:fs/promises";
import path from "node:path";
import express from "express";
import request from "supertest";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createAppDraftRouter } from "../routes/appDrafts.js";
import { AppDraftService, type AppDraftDependencies } from "./appDraftService.js";
import { appDraftRoutePolicy } from "./appDraftRoutePolicy.js";
import { generateTokenFor, isValidGenerateToken, statusTokenFor, isValidStatusToken } from "./shopToken.js";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import { proposePhotoAwareRoomLayout } from "./roomLayoutPlan.js";
import { DRAFT_ONLY_POLICY, sha256 } from "./draftOnlyRender.js";

const sourceKey = "/objects/uploads/30000000-0000-4000-8000-000000000001";
const productId = "10000000-0000-4000-8000-000000000001";
const base = "/api/image-gen/drafts";
const production = appDraftRoutePolicy({ NODE_ENV: "production" });
const token = (id: string, ttl?: number) => statusTokenFor(`draft:${id}`, ttl);
const resumeToken = (id: string, ttl?: number) => statusTokenFor(`saved-selection:${id}`, ttl);
let objects: Map<string, Buffer>, image: Buffer, d: AppDraftDependencies, service: AppDraftService;
let api: ReturnType<typeof express>;
let limits: Mock<(scope: "prepare" | "execute" | "analyze", key: string) => Promise<boolean>>;
let authorizeFinds: Mock<(projectId: string, token: string, ids: string[]) => Promise<boolean>>;
let read: Mock<AppDraftDependencies["read"]>;

function input() {
  return { customerFlow: true, storageKey: sourceKey, sourceToken: generateTokenFor(sourceKey),
    roomType: "living-room", direction: "Use my selected chair.",
    products: [{ productId, placementIntent: "Keep the chair facing the back wall." }],
    measurements: { roomWidthFt: 12, wallWidthsIn: { "back-wall": 80 } } };
}
async function save() {
  return (await request(api).post(base).send(input()).expect(201)).body as { id: string; token: string };
}
async function prepare(id: string) {
  await request(api).post(`${base}/${id}/analyze`).set("X-Draft-Token", token(id)).expect(202);
  await expect.poll(async () => (await service.status(id)).status).toBe("layout-review");
  await request(api).post(`${base}/${id}/prepare`).set("X-Draft-Token", token(id)).expect(200);
}
beforeEach(async () => {
  vi.stubEnv("SESSION_SECRET", "isolated-route-security-test-secret");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External network is forbidden"); }));
  objects = new Map();
  image = await sharp({ create: { width: 24, height: 18, channels: 3, background: "#fed" } }).png().toBuffer();
  read = vi.fn(async (id: string, name: string) => {
    const bytes = objects.get(`${id}/${name}`);
    if (!bytes) throw new Error("Missing");
    return bytes;
  });
  d = {
    source: async () => image, read,
    write: async (id, name, bytes, exclusive = true) => {
      if (exclusive && objects.has(`${id}/${name}`)) throw new Error("Already claimed");
      objects.set(`${id}/${name}`, Buffer.from(bytes));
    },
    product: vi.fn(async id => ({ candidate: { id, name: "Selected chair", category: "chair" }, bytes: image })),
    selection: vi.fn(async id => ({ candidate: { id, name: "Selected chair", category: "chair" },
      widthIn: 30, depthIn: 20, references: [{ bytes: image }] })),
    analyzeRoom: vi.fn(async ({ sourceSha256 }) => offlinePhotoAnalysis(sourceSha256)),
    planRoom: vi.fn(async (a, m, p, changes) => proposePhotoAwareRoomLayout(a, m, p, changes)),
    execute: vi.fn(async prepared => {
      await prepared.beforeDispatch?.();
      await writeFile(path.join(prepared.input.outputDir, "draft.png"), image);
      const receipt = { ...DRAFT_ONLY_POLICY, renderAttempts: 1, imageFile: "draft.png",
        imageSha256: sha256(image), imageContentType: "image/png", requestBodySha256: prepared.bodySha256,
        planHash: prepared.input.expectedPlanHash, stoppedBeforeGrading: true, completedAt: "offline" };
      await writeFile(path.join(prepared.input.outputDir, "completion-receipt.json"), JSON.stringify(receipt));
      return receipt;
    }),
  };
  service = new AppDraftService(d);
  limits = vi.fn(async (_scope: "prepare" | "execute" | "analyze", _key: string) => true);
  authorizeFinds = vi.fn(async (_projectId: string, _token: string, _ids: string[]) => false);
  api = express().use(express.json()).use("/api", createAppDraftRouter({
    service, read, enabled: () => production.enabled, customerOnly: () => production.customerOnly,
    validSource: isValidGenerateToken, token, validToken: (id, value) => isValidStatusToken(`draft:${id}`, value),
    resumeToken, validResumeToken: (id, value) => isValidStatusToken(`saved-selection:${id}`, value),
    limit: limits, authorizeFinds,
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("production customer-only draft security — isolated storage, mocked providers", () => {
  it("completes save, read, resume, analyze, prepare, explicit mocked render and image download", async () => {
    const saved = await save();
    await request(api).get(`${base}/${saved.id}`).set("X-Draft-Token", saved.token).expect(200);
    await request(api).get(`${base}/${saved.id}/resume`)
      .set("X-Draft-Resume-Token", resumeToken(saved.id)).expect(200);
    expect(d.analyzeRoom).not.toHaveBeenCalled(); expect(d.execute).not.toHaveBeenCalled();
    await prepare(saved.id);
    await request(api).post(`${base}/${saved.id}/execute`).set("X-Draft-Token", saved.token)
      .set("X-Draft-Intent", "single-attempt-no-grading").expect(202);
    await expect.poll(async () => (await service.status(saved.id)).status).toBe("draft-review-required");
    const result = await request(api).get(`${base}/${saved.id}/assets/draft.png`)
      .set("X-Draft-Token", saved.token).expect(200);
    expect(result.body).toEqual(image);
    expect(objects.get(`${saved.id}/original-room.png`)).toEqual(image);
    expect(d.analyzeRoom).toHaveBeenCalledTimes(1); expect(d.execute).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  it("rejects legacy creation before saving anything", async () => {
    for (const customerFlow of [false, undefined]) {
      await request(api).post(base).send({ ...input(), customerFlow }).expect(404);
    }
    expect(objects.size).toBe(0); expect(limits).not.toHaveBeenCalled();
  });
  it("denies legacy saved drafts, even with their valid draft or resume tokens", async () => {
    const id = "20000000-0000-4000-8000-000000000001";
    objects.set(`${id}/state.json`, Buffer.from(JSON.stringify({ id, status: "prepared" })));
    for (const suffix of ["", "/review", "/assets/draft.png"]) {
      await request(api).get(`${base}/${id}${suffix}`).set("X-Draft-Token", token(id)).expect(404);
    }
    for (const action of ["analyze", "prepare", "execute", "revise"]) {
      await request(api).post(`${base}/${id}/${action}`).set("X-Draft-Token", token(id)).expect(404);
    }
    await request(api).get(`${base}/${id}/resume`).set("X-Draft-Resume-Token", resumeToken(id)).expect(404);
    expect(d.analyzeRoom).not.toHaveBeenCalled(); expect(d.execute).not.toHaveBeenCalled();
  });
  it("keeps diagnostic JSON and unknown endpoints unavailable, including with valid tokens", async () => {
    const saved = await save(); read.mockClear();
    for (const name of ["outbound-request-body.json", "completion-receipt.json", "input-manifest.json"]) {
      await request(api).get(`${base}/${saved.id}/assets/${name}`).set("X-Draft-Token", saved.token).expect(404);
    }
    await request(api).post(`${base}/${saved.id}/debug`).set("X-Draft-Token", saved.token).expect(404);
    expect(read).not.toHaveBeenCalled();
  });
  it("rejects missing, forged, expired, wrong-room and wrong-scope capabilities before storage access", async () => {
    const a = await save(), b = await save();
    const snapshot = new Map(objects); read.mockClear();
    for (const invalid of ["", "forged", token(a.id, -60), b.token, resumeToken(a.id)]) {
      for (const suffix of ["", "/review", "/finds", "/assets/original-room.png"]) {
        await request(api).get(`${base}/${a.id}${suffix}`).set("X-Draft-Token", invalid).expect(403);
      }
      for (const action of ["analyze", "prepare", "execute", "measurements", "arrangement",
        "prepare-revision", "approve", "corrections", "revise"]) {
        await request(api).post(`${base}/${a.id}/${action}`).set("X-Draft-Token", invalid).send({}).expect(403);
      }
    }
    for (const invalid of ["", resumeToken(a.id, -60), resumeToken(b.id), b.token]) {
      await request(api).get(`${base}/${a.id}/resume`).set("X-Draft-Resume-Token", invalid).expect(403);
    }
    expect(read).not.toHaveBeenCalled(); expect(objects).toEqual(snapshot);
    expect(d.analyzeRoom).not.toHaveBeenCalled(); expect(d.execute).not.toHaveBeenCalled();
  }, 20_000);
  it("preserves source-token expiry, source ownership and private Find authorization", async () => {
    for (const sourceToken of [generateTokenFor(sourceKey, -60),
      generateTokenFor("/objects/uploads/30000000-0000-4000-8000-000000000002"), "forged"]) {
      await request(api).post(base).send({ ...input(), sourceToken }).expect(403);
    }
    await request(api).post(base).set("X-Customer-Project-Token", "wrong-project-token")
      .send({ ...input(), customerProjectId: "20000000-0000-4000-8000-000000000001",
        products: [{ productId, productSource: "customer_find" }] }).expect(403);
    expect(authorizeFinds).toHaveBeenCalledTimes(1); expect(objects.size).toBe(0);
  });
  it("preserves explicit render/revision intent and rate-limit rejection", async () => {
    const saved = await save();
    await request(api).post(`${base}/${saved.id}/execute`).set("X-Draft-Token", saved.token).expect(400);
    await request(api).post(`${base}/${saved.id}/revise`).set("X-Draft-Token", saved.token).expect(400);
    limits.mockResolvedValue(false);
    await request(api).post(base).send(input()).expect(429);
    await request(api).post(`${base}/${saved.id}/analyze`).set("X-Draft-Token", saved.token).expect(429);
    await request(api).post(`${base}/${saved.id}/execute`).set("X-Draft-Token", saved.token)
      .set("X-Draft-Intent", "single-attempt-no-grading").expect(429);
    expect(d.analyzeRoom).not.toHaveBeenCalled(); expect(d.execute).not.toHaveBeenCalled();
    expect((await service.status(saved.id)).status).toBe("analysis-required");
  });
  it("allows only one concurrent analysis claim and one concurrent render claim", async () => {
    const saved = await save();
    let release!: (value: ReturnType<typeof offlinePhotoAnalysis>) => void;
    d.analyzeRoom = vi.fn(() => new Promise<ReturnType<typeof offlinePhotoAnalysis>>(resolve => { release = resolve; }));
    const analysis = await Promise.all([1, 2].map(() => request(api)
      .post(`${base}/${saved.id}/analyze`).set("X-Draft-Token", saved.token)));
    expect(analysis.map(r => r.status).sort()).toEqual([202, 409]);
    expect(d.analyzeRoom).toHaveBeenCalledTimes(1);
    const selection = JSON.parse(objects.get(`${saved.id}/customer-selection.json`)!.toString());
    release(offlinePhotoAnalysis(selection.sourceSha256));
    await expect.poll(async () => (await service.status(saved.id)).status).toBe("layout-review");
    await request(api).post(`${base}/${saved.id}/prepare`).set("X-Draft-Token", saved.token).expect(200);
    const renders = await Promise.all([1, 2].map(() => request(api).post(`${base}/${saved.id}/execute`)
      .set("X-Draft-Token", saved.token).set("X-Draft-Intent", "single-attempt-no-grading")));
    expect(renders.map(r => r.status).sort()).toEqual([202, 409]);
    await expect.poll(async () => (await service.status(saved.id)).status).toBe("draft-review-required");
    await request(api).post(`${base}/${saved.id}/execute`).set("X-Draft-Token", saved.token)
      .set("X-Draft-Intent", "single-attempt-no-grading").expect(409);
    expect(d.execute).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  }, 20_000);
});
