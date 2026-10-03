import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { createAppDraftRouter } from "../routes/appDrafts.js";
import type { AppDraftService } from "./appDraftService.js";

const a = "14bcdfc5-d4bf-4431-a490-0c0430c96091", b = "f84d41aa-38d9-4be6-ab4c-fca149328788";
describe("explicit saved-selection resume", () => {
  function setup() {
    const states = {
      [a]: { id: a, status: "draft-review-required", products: [{ productSource: "customer_find" }],
        measurements: { roomWidthFt: 14 }, objectCorrections: [{ observationId: "left-cabinet", classification: "removable" }],
        proposal: { conflicts: [], items: [{ action: "replace" }] } },
      [b]: { id: b, status: "layout-review", products: [], proposal: { conflicts: [{ blocking: true }] } },
    };
    const status = vi.fn(async (id: keyof typeof states) => structuredClone(states[id]));
    const prepare = vi.fn(), run = vi.fn(), claimAnalysis = vi.fn(), updateArrangement = vi.fn();
    const savedFinds = vi.fn(async () => [{ name: "Frozen Find", sourceUrl: "https://store.example/original" }]);
    const router = createAppDraftRouter({
      enabled: () => true, service: { status, prepare, run, claimAnalysis, updateArrangement } as unknown as AppDraftService,
      read: vi.fn(), validSource: () => false, token: id => `draft:${id}`,
      validToken: (id, token) => token === `draft:${id}`,
      resumeToken: id => `resume:${id}`, validResumeToken: (id, token) => token === `resume:${id}`, savedFinds,
    });
    return { api: express().use("/api", router), states, status, prepare, run, claimAnalysis, updateArrangement, savedFinds };
  }
  it("rejects an ID alone, the other selection's capability, and malformed IDs before reading", async () => {
    const t = setup();
    await request(t.api).get(`/api/image-gen/drafts/${a}/resume`).expect(403);
    await request(t.api).get(`/api/image-gen/drafts/${a}/resume`).set("X-Draft-Resume-Token", `resume:${b}`).expect(403);
    await request(t.api).get("/api/image-gen/drafts/not-a-project/resume").set("X-Draft-Token", `draft:${a}`).expect(403);
    expect(t.status).not.toHaveBeenCalled();
  });
  it("returns each exact immutable state; renews access without analysis, planning, rendering or writes", async () => {
    const t = setup(), before = structuredClone(t.states);
    for (const id of [a, b, a] as const) {
      const r = await request(t.api).get(`/api/image-gen/drafts/${id}/resume`).set("X-Draft-Resume-Token", `resume:${id}`).expect(200);
      expect(r.body.state).toEqual(t.states[id]);
      expect(r.body.token).toBe(`draft:${id}`); expect(r.body.resumeToken).toBe(`resume:${id}`);
    }
    expect(t.states).toEqual(before);
    for (const fn of [t.prepare, t.run, t.claimAnalysis, t.updateArrangement]) expect(fn).not.toHaveBeenCalled();
  });
  it("upgrades existing authorized developer/customer refs and scopes saved Finds to the opened selection", async () => {
    const t = setup();
    await request(t.api).get(`/api/image-gen/drafts/${a}/resume`).set("X-Draft-Token", `draft:${a}`).expect(200);
    await request(t.api).get(`/api/image-gen/drafts/${a}/finds`).set("X-Draft-Token", `draft:${b}`).expect(403);
    const r = await request(t.api).get(`/api/image-gen/drafts/${a}/finds`).set("X-Draft-Token", `draft:${a}`).expect(200);
    expect(r.body[0].name).toBe("Frozen Find"); expect(t.savedFinds).toHaveBeenCalledWith(a);
    expect((await request(t.api).get(`/api/image-gen/drafts/${b}/finds`).set("X-Draft-Token", `draft:${b}`).expect(200)).body).toEqual([]);
  });
});