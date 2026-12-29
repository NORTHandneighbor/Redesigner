import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { buildCustomerDraftRequest, changeCategoriesAfterKeep } from "@workspace/catalog-browser";
import { prepareAppDraftBodyChangeCategoriesMax } from "@workspace/api-zod";
import { createAppDraftRouter } from "../routes/appDrafts.js";
import type { AppDraftService } from "./appDraftService.js";

const rooms = ["living-room", "bedroom", "dining-room", "kitchen", "home-office", "entryway", "bathroom", "outdoor"];
const productId = "10000000-0000-4000-8000-000000000001";
const upload = {
  storageKey: "/objects/uploads/30000000-0000-4000-8000-000000000001",
  sourceToken: "4102444800.offline",
};

function appWithLog(warn = vi.fn()) {
  const service = { prepare: vi.fn(async () => ({ id: "draft-1", status: "analysis-required" })) } as unknown as AppDraftService;
  const router = createAppDraftRouter({
    service, enabled: () => true, validSource: () => true, token: () => "offline",
    validToken: () => true, read: async () => Buffer.alloc(0),
  });
  const app = express();
  app.use((req, _res, next) => { (req as unknown as { log: { warn: typeof warn } }).log = { warn }; next(); });
  app.use(express.json());
  app.use("/api", router);
  return { app, service, warn };
}

describe("customer draft requests from the real page builders", () => {
  it("accepts the desktop and mobile payloads for every room, with and without kept items", async () => {
    const { app, service } = appWithLog();
    const mobileBuilder = await import(new URL("../../../north-neighbor/lib/customerDraftFlow.ts", import.meta.url).href) as {
      buildMobileCustomerDraftRequest: typeof buildCustomerDraftRequest;
    };
    for (const room of rooms) {
      for (const keep of [[], ["rug"]]) {
        const changeCategories = changeCategoriesAfterKeep(room, keep);
        expect(changeCategories.length).toBeLessThanOrEqual(prepareAppDraftBodyChangeCategoriesMax);
        const input = { ...upload, roomType: room, changeCategories, productIds: [productId] };
        const web = await request(app).post("/api/image-gen/drafts").send(buildCustomerDraftRequest(input));
        const mobile = await request(app).post("/api/image-gen/drafts").send(mobileBuilder.buildMobileCustomerDraftRequest(input));
        expect(web.status, `${room} web ${keep.length ? "keep" : "none"} ${JSON.stringify(web.body)}`).toBe(201);
        expect(mobile.status, `${room} mobile ${keep.length ? "keep" : "none"} ${JSON.stringify(mobile.body)}`).toBe(201);
      }
    }
    expect(service.prepare).toHaveBeenCalled();
  });

  it("logs field paths and messages when a draft body fails validation", async () => {
    const { app, warn } = appWithLog();
    const response = await request(app).post("/api/image-gen/drafts").send({
      ...buildCustomerDraftRequest({
        ...upload, roomType: "living-room",
        changeCategories: changeCategoriesAfterKeep("living-room", []),
        productIds: [productId],
      }),
      changeCategories: Array.from({ length: prepareAppDraftBodyChangeCategoriesMax + 1 }, () => "rug"),
    });
    expect(response.status).toBe(400);
    expect(response.body.detail).toContain("changeCategories");
    expect(warn).toHaveBeenCalledWith(
      { issues: expect.arrayContaining([expect.objectContaining({ path: "changeCategories" })]) },
      "Draft input failed validation",
    );
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(upload.storageKey);
    expect(logged).not.toContain(upload.sourceToken);
  });
});
