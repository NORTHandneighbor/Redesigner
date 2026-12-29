import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { continueCustomerDraft, startCustomerDraft } from "./customerDraftFlow.ts";

describe("mobile customer draft flow", () => {
  it("uploads through drafts, treats 409 as in progress, and reaches the rendered result", async () => {
    let status = "analysis-required";
    let analyzeCalls = 0;
    const calls: string[] = [];
    const fetcher = async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      calls.push(`${init?.method ?? "GET"} ${path}`);
      const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json" } });
      if (path === "/api/image-gen/drafts" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        assert.equal(body.customerFlow, true);
        assert.deepEqual(body.changeCategories, ["sofa-sectional"]);
        assert.deepEqual(body.products, [{ productId: "sofa-1" }]);
        return json({ id: "draft-1", token: "token-1", status: "analysis-required" }, 201);
      }
      if (path.endsWith("/analyze")) {
        analyzeCalls += 1;
        if (analyzeCalls === 1) {
          status = "analyzing";
          return json({ id: "draft-1", status: "analyzing" }, 202);
        }
        return json({ error: "already running" }, 409);
      }
      if (path.endsWith("/prepare")) {
        assert.equal((init?.headers as Record<string, string>)["X-Customer-Auto-Flow"], "1");
        status = "prepared";
        return json({ id: "draft-1", status: "prepared", roomAnalysis: { version: 2 } });
      }
      if (path.endsWith("/execute")) {
        status = "draft-review-required";
        return json({ id: "draft-1", status: "rendering" }, 202);
      }
      if (path === "/api/image-gen/drafts/draft-1") {
        if (status === "analyzing") status = "layout-review";
        return json({
          id: "draft-1",
          status,
          roomAnalysis: status === "analysis-required" ? undefined : { version: 2 },
          products: [{ productId: "sofa-1", name: "Radley Couch", price: 1999, shopUrl: "https://example.com/radley" }],
        });
      }
      return json({ error: "unexpected" }, 500);
    };

    const ref = await startCustomerDraft(fetcher, "https://api.test", {
      storageKey: "/objects/uploads/room",
      sourceToken: "generate",
      roomType: "living-room",
      changeCategories: ["sofa-sectional"],
      productIds: ["sofa-1"],
    });
    const done = await continueCustomerDraft(fetcher, "https://api.test", ref, { pollMs: 1, maxWaitMs: 2000 });
    assert.equal(done.status, "draft-review-required");
    assert.equal(done.products[0]?.shopUrl, "https://example.com/radley");
    assert.equal(analyzeCalls, 1);
    assert.ok(calls.some(call => call.endsWith("/execute")));
  });
});
