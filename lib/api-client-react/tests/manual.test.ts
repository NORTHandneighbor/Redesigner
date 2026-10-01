import assert from "node:assert/strict";
import { test } from "node:test";
import { restyleHomeImage, RestyleHomeImageError } from "../src/manual";

const failedStatus = {
  jobId: "job-failed",
  status: "failed" as const,
  progress: "Catalog validation finished",
  error: "The redesign could not be completed.",
  planningError: {
    cause: "wall-segment" as const,
    problemProducts: [],
  },
  catalogWarnings: [{
    productId: "product-17",
    productName: "Oak Lounge Chair",
    reason: "The catalog reference image could not be verified.",
    stage: "rendering" as const,
  }],
};

test("restyleHomeImage preserves typed catalog warnings from failed durable status", async () => {
  const originalFetch = globalThis.fetch;
  const requestedStatusBodies: unknown[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/home-images/home-image-1/restyle")) {
      return new Response(JSON.stringify({
        jobId: failedStatus.jobId,
        jobToken: "job-capability",
        status: "queued",
        pipelineVersion: "v2-fresh",
        parentId: "home-image-1",
      }), { status: 202, headers: { "content-type": "application/json" } });
    }
    if (url.endsWith("/api/image-gen/restyle-status")) {
      requestedStatusBodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(failedStatus), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error(`Unexpected mocked request: ${url}`);
  }) as typeof globalThis.fetch;

  try {
    await assert.rejects(
      restyleHomeImage("home-image-1", { imageKey: "concept1", pipelineVersion: "v2-fresh" }),
      (error: unknown) => {
        assert.ok(error instanceof RestyleHomeImageError);
        assert.equal(error.message, failedStatus.error);
        assert.equal(error.jobStatus, "failed");
        assert.deepEqual(error.catalogWarnings, failedStatus.catalogWarnings);
        assert.deepEqual(error.data.catalogWarnings, failedStatus.catalogWarnings);
        assert.deepEqual(error.planningError, failedStatus.planningError);
        return true;
      },
    );
    assert.deepEqual(requestedStatusBodies, [{ jobId: failedStatus.jobId, jobToken: "job-capability" }]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("restyleHomeImage carries completed status warnings into its materialized variant", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/home-images/home-image-2/restyle")) {
      return new Response(JSON.stringify({
        jobId: "job-completed",
        jobToken: "completed-capability",
        status: "queued",
        pipelineVersion: "v2-fresh",
        parentId: "home-image-2",
      }), { status: 202, headers: { "content-type": "application/json" } });
    }
    if (url.endsWith("/api/image-gen/restyle-status")) {
      return new Response(JSON.stringify({
        jobId: "job-completed",
        status: "completed",
        progress: "Done",
        result: {
          outputUrl: "https://example.invalid/render.jpg",
          outputStorageKey: "/objects/render.jpg",
          catalogWarnings: failedStatus.catalogWarnings,
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.endsWith("/api/home-images/home-image-2/restyle-materialize")) {
      return new Response(JSON.stringify({
        id: "variant-2",
        parentId: "home-image-2",
        storageKey: "/objects/render.jpg",
        kind: "restyle",
        createdAt: "2026-01-01T00:00:00.000Z",
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error(`Unexpected mocked request: ${url}`);
  }) as typeof globalThis.fetch;

  try {
    const variant = await restyleHomeImage("home-image-2", { imageKey: "concept1" });
    assert.deepEqual(variant.catalogWarnings, failedStatus.catalogWarnings);
  } finally {
    globalThis.fetch = originalFetch;
  }
});