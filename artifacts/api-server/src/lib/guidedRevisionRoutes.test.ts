import { describe, it, expect, vi } from "vitest";
import express from "express";
import request from "supertest";
import { offlineGuidedRevision } from "./guidedRevision.fixture.js";
import { createAppDraftRouter } from "../routes/appDrafts.js";

describe("guided revision route boundaries", () => {
  it("requires the exact draft capability and keeps preparation separate from explicit dispatch", async () => {
    const f = await offlineGuidedRevision(), id = f.status.id;
    const limit = vi.fn(async () => true);
    const api = express().use(express.json()).use("/api", createAppDraftRouter({
      service: f.service, enabled: () => true, validSource: () => false, token: () => "private",
      validToken: (candidate, token) => candidate === id && token === "private", read: async (_id, name) => f.files.get(name)!, limit,
    }));
    const prefix = `/api/image-gen/drafts/${id}`;
    await request(api).get(`${prefix}/revision-options/draft-1`).expect(403);
    await request(api).post(`${prefix}/prepare-revision`).set("X-Draft-Token", "another-project").send({}).expect(403);
    const options = await request(api).get(`${prefix}/revision-options/draft-1`).set("X-Draft-Token", "private").expect(200);
    expect(options.body.products).toHaveLength(4);
    await request(api).post(`${prefix}/prepare-revision`).set("X-Draft-Token", "private").send({}).expect(400);
    const saved = await request(api).post(`${prefix}/prepare-revision`).set("X-Draft-Token", "private").send({
      expectedVersion: 0, baseRevisionId: "draft-1",
      changes: [{ category: "Rug", action: "larger", productId: "rug", replacementProductId: "large-rug", text: "",
        region: { x: .1, y: .4, width: .4, height: .4 } }],
    }).expect(200);
    expect(saved.body.requests[0].preparedArrangement.architectureLocked).toBe(true);
    expect(f.renderCalls()).toBe(0);
    const body = { expectedVersion: saved.body.version, correctionSetId: saved.body.currentRequestId };
    await request(api).post(`${prefix}/revise`).set("X-Draft-Token", "private").send(body).expect(400);
    await request(api).post(`${prefix}/revise`).set("X-Draft-Token", "private")
      .set("X-Draft-Intent", "one-paid-revision").send(body).expect(409);
    expect(f.renderCalls()).toBe(0);
    expect(limit).toHaveBeenCalledWith("prepare", expect.any(String));
  });
});