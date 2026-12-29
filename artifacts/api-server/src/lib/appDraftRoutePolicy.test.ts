import { describe, expect, it } from "vitest";
import { appDraftRoutePolicy, isProductionCustomerDraftRoute, isSavedCustomerDraft } from "./appDraftRoutePolicy.js";

const id = "10000000-0000-4000-8000-000000000001";

describe("customer draft environment and endpoint policy", () => {
  it.each([{}, { REDESIGN_PREVIEW_DIAGNOSTICS_ONLY: "true" }])(
    "enables customer-only production regardless of preview flags: %j", flags => {
      expect(appDraftRoutePolicy({ NODE_ENV: "production", ...flags }))
        .toEqual({ enabled: true, customerOnly: true });
    },
  );
  it("keeps customer drafts available in development even when generation is paused", () => {
    expect(appDraftRoutePolicy({ NODE_ENV: "development", REDESIGN_PREVIEW_DIAGNOSTICS_ONLY: "true" }))
      .toEqual({ enabled: true, customerOnly: false });
    expect(appDraftRoutePolicy({ NODE_ENV: "development", REDESIGN_PREVIEW_DIAGNOSTICS_ONLY: "false" }))
      .toEqual({ enabled: true, customerOnly: false });
  });
  it.each([{}, { NODE_ENV: "staging" }])(
    "fails closed outside development, test, and production: %j", env => {
      expect(appDraftRoutePolicy(env)).toEqual({ enabled: false, customerOnly: false });
    },
  );
  it("allows only the existing customer endpoint methods", () => {
    expect(isProductionCustomerDraftRoute("POST", "/")).toBe(true);
    for (const suffix of ["", "/resume", "/finds", "/review", `/revision-options/${id}`,
      "/assets/original-room.png", "/assets/product-2.png", "/assets/product-13.png",
      "/assets/draft.png", `/assets/revision-${id}.png`]) {
      expect(isProductionCustomerDraftRoute("GET", `/${id}${suffix}`)).toBe(true);
      expect(isProductionCustomerDraftRoute("HEAD", `/${id}${suffix}/`)).toBe(true);
    }
    for (const action of ["analyze", "measurements", "arrangement", "prepare", "execute",
      "prepare-revision", "approve", "corrections", "revise"]) {
      expect(isProductionCustomerDraftRoute("POST", `/${id}/${action}`)).toBe(true);
    }
  });
  it.each([
    ["GET", "/"], ["DELETE", `/${id}`], ["GET", `/${id}/execute`],
    ["POST", `/${id}/resume`], ["POST", `/${id}/debug`],
    ["GET", `/${id}/assets/outbound-request-body.json`],
    ["GET", `/${id}/assets/completion-receipt.json`],
    ["GET", `/${id}/assets/input-manifest.json`],
    ["GET", `/${id}/assets/product-14.png`], ["GET", `/${id}/assets/../state.json`],
  ])("rejects non-customer endpoint %s %s", (method, path) => {
    expect(isProductionCustomerDraftRoute(method, path)).toBe(false);
  });
  it("recognizes only a readable customer-selection artifact", async () => {
    const read = async () => Buffer.from(JSON.stringify({
      roomType: "living-room", sourceSha256: "a".repeat(64), products: [{}],
    }));
    expect(await isSavedCustomerDraft(read, id)).toBe(true);
    for (const value of ["null", "{", "{}", JSON.stringify({
      roomType: "living-room", sourceSha256: "a".repeat(64), products: [],
    })]) expect(await isSavedCustomerDraft(async () => Buffer.from(value), id)).toBe(false);
    expect(await isSavedCustomerDraft(async () => { throw new Error("missing"); }, id)).toBe(false);
  });
});
