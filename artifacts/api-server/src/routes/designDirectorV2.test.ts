import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import express, { type NextFunction, type Request, type Response } from "express";
import request from "supertest";

const mockSelectRows = vi.hoisted(() => vi.fn());
const mockInsertRows = vi.hoisted(() => vi.fn());
const mockInsertValues = vi.hoisted(() => vi.fn());
const mockMatchCatalogItems = vi.hoisted(() => vi.fn());
const mockStartV2 = vi.hoisted(() => vi.fn());
const mockRouteInfo = vi.hoisted(() => vi.fn());
const initialPipelineVersion = process.env.REDESIGN_PIPELINE_VERSION;

vi.mock("@workspace/db", () => ({
  REDESIGN_PIPELINE_VERSIONS: ["v1", "v2"],
  restyleJobsTable: {
    id: "id",
    requestKey: "requestKey",
    pipelineVersion: "pipelineVersion",
  },
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(() => mockSelectRows()),
        })),
      })),
    })),
    insert: vi.fn(() => ({
      values: vi.fn((values: unknown) => {
        mockInsertValues(values);
        return {
          onConflictDoNothing: vi.fn(() => ({
            returning: vi.fn(() => mockInsertRows()),
          })),
        };
      }),
    })),
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((_column: unknown, value: unknown) => value),
}));

vi.mock("../lib/adminAccess.js", () => ({
  requireAdmin(req: Request, res: Response, next: NextFunction) {
    const role = req.header("x-test-role");
    if (!role) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    if (role !== "admin") {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    next();
  },
}));

vi.mock("../lib/catalogMatch.js", () => ({
  CatalogUnavailableError: class CatalogUnavailableError extends Error {},
  matchCatalogItems: mockMatchCatalogItems,
}));

vi.mock("../lib/designDirectorV2.js", () => ({
  startDesignDirectorV2Job: mockStartV2,
}));

import router from "./designDirectorV2.js";

const requestBody = {
  storageKey: "/objects/uploads/source-room",
  roomType: "home-office",
  styleId: "earthy-modern",
  moodId: "warm-collected",
  requestId: "11111111-1111-4111-8111-111111111111",
};
const queuedV2Job = {
  id: "22222222-2222-4222-8222-222222222222",
  accessToken: "v2-capability",
  status: "queued",
  progress: "Preparing Design Director V2",
  pipelineVersion: "v2",
};

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req: Request, _res: Response, next: NextFunction) => {
    req.log = {
      info: mockRouteInfo, error: vi.fn(), warn: vi.fn(), fatal: vi.fn(),
      debug: vi.fn(), trace: vi.fn(), level: "info",
    } as unknown as Request["log"];
    next();
  });
  app.use(router);
  return app;
}

describe("Design Director V2 internal acceptance route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.REDESIGN_PIPELINE_VERSION = "v2";
    mockSelectRows.mockResolvedValue([]);
    mockInsertRows.mockResolvedValue([queuedV2Job]);
    mockMatchCatalogItems.mockResolvedValue([{
      id: "catalog-1",
      name: "Everett",
      category: "table",
      promptDescription: "Everett console",
    }]);
  });

  it("requires authentication and admin access", async () => {
    expect((await request(buildApp()).post("/internal/design-director-v2/jobs")
      .send(requestBody)).status).toBe(401);
    expect((await request(buildApp()).post("/internal/design-director-v2/jobs")
      .set("x-test-role", "user").send(requestBody)).status).toBe(403);
  });

  it("is unavailable unless the V2 feature flag is explicit", async () => {
    process.env.REDESIGN_PIPELINE_VERSION = "v1";
    const response = await request(buildApp()).post("/internal/design-director-v2/jobs")
      .set("x-test-role", "admin").send(requestBody);
    expect(response.status).toBe(404);
    expect(mockInsertValues).not.toHaveBeenCalled();
  });

  it("creates and starts one durable V2 job without calling V1", async () => {
    const response = await request(buildApp()).post("/internal/design-director-v2/jobs")
      .set("x-test-role", "admin").send(requestBody);
    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({
      jobId: queuedV2Job.id,
      pipelineVersion: "v2",
      status: "queued",
    });
    expect(mockInsertValues).toHaveBeenCalledWith(expect.objectContaining({
      pipelineVersion: "v2",
      requestKey: requestBody.requestId,
      prompt: "DESIGN_DIRECTOR_V2_PENDING",
    }));
    expect(mockStartV2).toHaveBeenCalledWith(queuedV2Job.id, expect.anything());
    expect(mockMatchCatalogItems).toHaveBeenCalledWith(
      "home-office",
      "earthy-modern",
      24,
      expect.anything(),
    );
    const catalogLog = mockMatchCatalogItems.mock.calls[0][3];
    catalogLog.info({ compatibleProductCount: 1 }, "Catalog diagnostic");
    expect(mockRouteInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        pipelineVersion: "v2",
        requestId: requestBody.requestId,
        compatibleProductCount: 1,
      }),
      "Catalog diagnostic",
    );
  });

  it("returns the original capability for an idempotent V2 retry", async () => {
    mockSelectRows.mockResolvedValue([queuedV2Job]);
    const response = await request(buildApp()).post("/internal/design-director-v2/jobs")
      .set("x-test-role", "admin").send(requestBody);
    expect(response.status).toBe(202);
    expect(response.body.jobToken).toBe("v2-capability");
    expect(mockInsertValues).not.toHaveBeenCalled();
    expect(mockStartV2).toHaveBeenCalledOnce();
  });

  it("does not let a V2 request key attach to a V1 job", async () => {
    mockSelectRows.mockResolvedValue([{ ...queuedV2Job, pipelineVersion: "v1" }]);
    const response = await request(buildApp()).post("/internal/design-director-v2/jobs")
      .set("x-test-role", "admin").send(requestBody);
    expect(response.status).toBe(409);
    expect(mockStartV2).not.toHaveBeenCalled();
  });
});

afterAll(() => {
  if (initialPipelineVersion === undefined) delete process.env.REDESIGN_PIPELINE_VERSION;
  else process.env.REDESIGN_PIPELINE_VERSION = initialPipelineVersion;
});