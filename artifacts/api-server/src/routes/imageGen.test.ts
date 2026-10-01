/**
 * Route tests for POST /image-gen/restyle.
 *
 * Verifies:
 *  - Empty catalog → 409
 *  - Catalog DB failure → 503
 *  - Unknown styleId → 400
 *  - Unknown roomType → 400
 *  - Missing / invalid sourceToken → 403
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

// ---------------------------------------------------------------------------
// Mocks — must be declared before any imports that need them
// ---------------------------------------------------------------------------

const mockMatchCatalogItems = vi.hoisted(() => vi.fn());
const mockAnalyzeSourceRoom = vi.hoisted(() => vi.fn());
const mockCallInteriorDesign = vi.hoisted(() => vi.fn());
const mockApplyRedesignWatermark = vi.hoisted(() => vi.fn(async (buffer: Buffer) => buffer));
const mockCatalogUnavailableError = vi.hoisted(() => {
  class CatalogUnavailableError extends Error {
    constructor() {
      super("Product catalog is temporarily unavailable");
      this.name = "CatalogUnavailableError";
    }
  }
  return CatalogUnavailableError;
});

vi.mock("../lib/catalogMatch.js", () => ({
  matchCatalogItems: mockMatchCatalogItems,
  CatalogUnavailableError: mockCatalogUnavailableError,
}));

vi.mock("../lib/roomAnalysis.js", () => ({
  analyzeSourceRoom: mockAnalyzeSourceRoom,
}));

vi.mock("../lib/redesignWatermark.js", () => ({
  applyRedesignWatermark: mockApplyRedesignWatermark,
}));

vi.mock("../lib/imageQuality.js", () => ({
  ImageQualityError: class ImageQualityError extends Error {
    userMessage = this.message;
  },
  validateGeneratedImage: vi.fn().mockResolvedValue({
    width: 1024,
    height: 1024,
    pixels: 1_048_576,
    aspectRatio: 1,
    focusVariance: 100,
  }),
}));

// Stub the storage service — we never want real GCS calls in unit tests.
vi.mock("../lib/objectStorage.js", () => {
  class ObjectStorageService {
    getSignedDownloadUrl() { return Promise.resolve("https://storage.example.com/photo.jpg"); }
    uploadBuffer() { return Promise.resolve("/objects/uploads/result.jpg"); }
    getObjectEntityFile() { return Promise.resolve({}); }
    trySetObjectEntityAclPolicy() { return Promise.resolve(); }
  }
  return { ObjectStorageService };
});

// Stub the shared GPT Image 2 restyle pipeline — no actual HTTP calls.
vi.mock("../lib/interiorRestyle.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/interiorRestyle.js")>();
  return {
    ...original,
    callInteriorDesign: mockCallInteriorDesign,
  };
});

const mockEditWithGptImage = vi.hoisted(() => vi.fn());
vi.mock("../lib/openaiImage.js", () => {
  class OpenAiImageError extends Error {
    userMessage = this.message;
  }
  return {
    editWithGptImage: mockEditWithGptImage,
    editRoomWithReferences: mockEditWithGptImage,
    MAX_PRODUCT_REFERENCES: 7,
    outputSizeForSource: vi.fn().mockResolvedValue("2048x2048"),
    OpenAiImageError,
    OPENAI_IMAGE_MODEL: "openai/gpt-image-2",
  };
});

// Stub shopToken so we don't need a SECRET env var in tests.
vi.mock("../lib/shopToken.js", () => ({
  isValidGenerateToken: vi.fn().mockReturnValue(true),
  isValidShopToken: vi.fn().mockReturnValue(true),
  isShopTokenForKey: vi.fn().mockReturnValue(true),
  shopTokenFor: vi.fn().mockReturnValue("mock-shop-token"),
  generateTokenFor: vi.fn().mockReturnValue("mock-generate-token"),
  statusTokenFor: vi.fn().mockReturnValue("mock-status-token"),
  isValidStatusToken: vi.fn((_key: string, token: string) => token === "mock-status-token"),
}));

const mockStartRestyleJob = vi.hoisted(() => vi.fn());
const mockStartDesignDirectorV2Job = vi.hoisted(() => vi.fn());
vi.mock("../lib/restyleJobs.js", () => ({
  startRestyleJob: mockStartRestyleJob,
}));
vi.mock("../lib/designDirectorV2.js", () => ({
  startDesignDirectorV2Job: mockStartDesignDirectorV2Job,
}));
vi.mock("../lib/redesignPipelineVersion.js", () => ({
  isV2PipelineVersion: (version: string) => version === "v2" || version === "v2-fresh",
  configuredRedesignPipelineVersion: vi.fn(() => {
    const configured = process.env.REDESIGN_PIPELINE_VERSION?.trim() || "v2-fresh";
    return configured === "v2" ? "v2-fresh" : configured;
  }),
}));

// Optional auth — most restyle tests don't need a real user.
vi.mock("../lib/auth.js", () => ({
  verifyToken: vi.fn().mockReturnValue({ sub: "user-1" }),
}));

// Mock DB — used by the shop-the-look review gate, the restyle pending
// insert, render-status lookups, and the admin render-review update.
// mockDbLookup drives all select chains (awaitable at .where or .limit).
const mockDbLookup = vi.hoisted(() => vi.fn());
const mockDbInsert = vi.hoisted(() => vi.fn());
const mockDbUpdate = vi.hoisted(() => vi.fn());
vi.mock("@workspace/db", () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => {
        // Thenable at .where() (shop gate fetches all rows) AND supports
        // .limit() (render-status / admin email lookups).
        const whereResult = {
          limit: vi.fn(() => mockDbLookup()),
          orderBy: vi.fn(() => mockDbLookup()),
          then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
            mockDbLookup().then(resolve, reject),
        };
        return { where: vi.fn(() => whereResult) };
      }),
    })),
    insert: mockDbInsert,
    update: mockDbUpdate,
  },
  homeImageVariantsTable: { storageKey: "storageKey", reviewStatus: "reviewStatus" },
  renderReviewsTable: { storageKey: "storageKey", reviewStatus: "reviewStatus" },
  restyleJobsTable: {
    id: "id", accessToken: "accessToken", status: "status",
    pipelineVersion: "pipelineVersion",
  },
  usersTable: { id: "id", email: "email" },
  REVIEW_STATUSES: ["pending", "approved", "rejected"],
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((_col: unknown, val: unknown) => val),
  and: vi.fn((...conditions: unknown[]) => conditions),
  desc: vi.fn(),
  isNull: vi.fn((column: unknown) => column),
}));

// Mock the recorded product list for shop-the-look.
const mockGetShopTheLookItems = vi.hoisted(() => vi.fn());
vi.mock("../lib/generatedImageProducts.js", () => ({
  recordGeneratedImageProducts: vi.fn().mockResolvedValue(undefined),
  getShopTheLookItems: mockGetShopTheLookItems,
}));

// Rate limiter — always allow in tests.
vi.mock("../lib/rateLimit.js", () => ({
  createRateLimiter: vi.fn(function () {
    return { check: vi.fn().mockResolvedValue({ ok: true }) };
  }),
  createRateLimitMiddleware: vi.fn(function () {
    return function (_req: Request, _res: Response, next: NextFunction) { next(); };
  }),
  sendRateLimited: vi.fn(),
}));

// ---------------------------------------------------------------------------
// App setup
// ---------------------------------------------------------------------------

import imageGenRouter from "./imageGen.js";

function buildApp() {
  const app = express();
  app.use(express.json());
  // Provide a no-op pino-compatible logger so req.log calls don't throw.
  app.use((req: Request, _res: Response, next: NextFunction) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (req as any).log = { info: () => {}, error: () => {}, warn: () => {}, fatal: () => {}, debug: () => {}, trace: () => {}, level: "info" };
    next();
  });
  app.use(imageGenRouter);
  return app;
}

// ---------------------------------------------------------------------------
// Base payload — valid except where explicitly broken per test.
// ---------------------------------------------------------------------------

const BASE_BODY = {
  storageKey: "/objects/uploads/photo.jpg",
  styleId: "warm-minimal",
  roomType: "living-room",
  sourceToken: "valid-token",
  requestId: "11111111-1111-4111-8111-111111111111",
};
const JOB_ID = "22222222-2222-4222-8222-222222222222";

const CATALOG_ITEM = {
  id: "test-sofa",
  name: "Test Sofa",
  category: "sofa",
  widthIn: 80,
  depthIn: 34,
  heightIn: 32,
  notes: null,
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /image-gen/restyle", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    mockMatchCatalogItems.mockReset();
    mockAnalyzeSourceRoom.mockReset();
    mockAnalyzeSourceRoom.mockResolvedValue(null);
    mockDbInsert.mockReset();
    mockDbLookup.mockReset();
    mockEditWithGptImage.mockReset();
    mockCallInteriorDesign.mockReset();
    mockStartRestyleJob.mockReset();
    mockStartDesignDirectorV2Job.mockReset();
    // Keep historical catalog-first assertions on the legacy policy. Fresh
    // policy is exercised explicitly in dedicated tests below.
    process.env.REDESIGN_PIPELINE_VERSION = "v1";
    // Default: catalog has one item and durable job creation succeeds.
    mockMatchCatalogItems.mockResolvedValue([CATALOG_ITEM]);
    mockDbLookup.mockResolvedValue([]);
    mockDbInsert.mockReturnValue({
      values: vi.fn().mockImplementation((insertValues: { pipelineVersion?: string }) => ({
        onConflictDoNothing: vi.fn().mockReturnValue({
          returning: vi.fn().mockImplementation(() => Promise.resolve([{
            id: JOB_ID,
            accessToken: "job-capability",
            status: "queued",
            progress: "Preparing your redesign",
            pipelineVersion: insertValues.pipelineVersion,
          }])),
        }),
      })),
    });
    mockEditWithGptImage.mockResolvedValue({
      buffer: Buffer.from("generated-image"),
      contentType: "image/png",
    });
    mockCallInteriorDesign.mockResolvedValue({ buffer: Buffer.from("fake-jpeg"), graded: true });
  });

  it("returns 400 when storageKey is missing", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, storageKey: undefined });
    expect(res.status).toBe(400);
  });

  it("accepts a missing styleId and uses the rules-led path", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, styleId: undefined });
    expect(res.status).toBe(202);
    expect(mockMatchCatalogItems).toHaveBeenCalledWith(
      "living-room", "earthy-modern", 24, expect.anything(),
    );
    expect(mockAnalyzeSourceRoom).not.toHaveBeenCalled();
    expect(res.body).toMatchObject({ jobId: JOB_ID, status: "queued" });
  });

  it("returns 400 when roomType is missing", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, roomType: undefined });
    expect(res.status).toBe(400);
    expect(mockAnalyzeSourceRoom).not.toHaveBeenCalled();
  });

  it("returns 400 for an unknown styleId", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, styleId: "not-a-real-style" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unknown styleid/i);
  });

  it("returns 400 for an unknown roomType", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, roomType: "rooftop-terrace" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unknown roomtype/i);
  });

  it("returns 403 when storageKey is not under /objects/uploads/", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, storageKey: "/objects/user/photo.jpg" });
    expect(res.status).toBe(403);
  });

  it("returns 403 when sourceToken is missing", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, sourceToken: undefined });
    expect(res.status).toBe(403);
  });

  it("returns 409 when no room-compatible products are found", async () => {
    mockMatchCatalogItems.mockResolvedValue([]);
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/no compatible products found/i);
  });

  it("returns 503 when the catalog DB is unavailable", async () => {
    mockMatchCatalogItems.mockRejectedValue(new mockCatalogUnavailableError());
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/temporarily unavailable/i);
  });

  it("returns a durable job capability promptly when catalog has items", async () => {
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(202);
    expect(mockMatchCatalogItems).toHaveBeenCalledWith(
      "living-room",
      "earthy-modern",
      24,
      expect.anything(),
    );
    expect(mockMatchCatalogItems.mock.calls[0]).toHaveLength(4);
    expect(res.body).toMatchObject({ jobId: JOB_ID, status: "queued" });
    expect(typeof res.body.jobToken).toBe("string");
    expect(mockStartRestyleJob).toHaveBeenCalledWith(JOB_ID, expect.anything());
  });

  it("reuses an existing requestId without creating another paid generation", async () => {
    mockDbLookup.mockResolvedValue([{
      id: JOB_ID,
      accessToken: "existing-capability",
      status: "running",
      progress: "Adding furnishings (1 of 3)",
    }]);
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({
      jobId: JOB_ID,
      jobToken: "existing-capability",
      status: "running",
    });
    expect(mockDbInsert).not.toHaveBeenCalled();
    expect(mockStartRestyleJob).not.toHaveBeenCalled();
  });

  it("passes complete optional room dimensions into the restyle prompt", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({
        ...BASE_BODY,
        dimensions: { widthFt: 14, lengthFt: 20, ceilingHeightFt: 9 },
      });

    expect(res.status).toBe(202);
    const values = mockDbInsert.mock.results[0]?.value.values.mock.calls[0]?.[0];
    expect(values.prompt).toContain("14 by 20 feet");
    expect(values.prompt).toContain("9-foot ceilings");
  });

  it("routes legacy image processing through fixed GPT Image 2 and holds the output for review", async () => {
    const res = await request(app)
      .post("/image-gen/process")
      .send({
        storageKey: "/objects/uploads/photo.jpg",
        sourceToken: "valid-token",
        prompt: "Make the room warmer.",
        // Old clients may still send this stale field. It must not select a
        // Replicate model or alter the fixed provider choice.
        model: "flux",
      });

    expect(res.status).toBe(202);
    expect(mockEditWithGptImage).toHaveBeenCalledWith(
      ["https://storage.example.com/photo.jpg"],
      "Make the room warmer.",
    );
    expect(res.body.model).toBe("openai/gpt-image-2");
    expect(res.body).toMatchObject({ reviewStatus: "approved" });
    expect(res.body.outputUrl).toBeUndefined();
  });

  it("persists the catalog pool and queues before asynchronous planning", async () => {
    const valuesSpy = vi.fn().mockReturnValue({
      onConflictDoNothing: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{
          id: JOB_ID,
          accessToken: "job-capability",
          status: "queued",
          progress: "Preparing your redesign",
        }]),
      }),
    });
    mockDbInsert.mockReturnValue({ values: valuesSpy });
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(202);
    expect(valuesSpy).toHaveBeenCalledWith(expect.objectContaining({
      sourceStorageKey: BASE_BODY.storageKey,
      roomType: BASE_BODY.roomType,
      products: expect.arrayContaining([
        expect.objectContaining({ name: CATALOG_ITEM.name }),
      ]),
      moodId: "warm-collected",
      prompt: expect.any(String),
    }));
    expect(mockAnalyzeSourceRoom).not.toHaveBeenCalled();
    expect(mockStartRestyleJob).toHaveBeenCalledWith(JOB_ID, expect.anything());
  });

  it("defaults to v2-fresh, queues with no request-time catalog lookup, and starts the V2 worker", async () => {
    delete process.env.REDESIGN_PIPELINE_VERSION;
    const response = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(response.status).toBe(202);
    expect(mockMatchCatalogItems).not.toHaveBeenCalled();
    const insertChain = mockDbInsert.mock.results[0]?.value;
    expect(insertChain.values).toHaveBeenCalledWith(expect.objectContaining({
      pipelineVersion: "v2-fresh",
      products: [],
    }));
    expect(mockStartDesignDirectorV2Job).toHaveBeenCalledWith(JOB_ID, expect.anything());
    expect(mockStartRestyleJob).not.toHaveBeenCalled();
    expect(mockCallInteriorDesign).not.toHaveBeenCalled();
    expect(mockEditWithGptImage).not.toHaveBeenCalled();
  });

  it.each([
    ["v1", "v1"],
    ["v2", "v2-fresh"],
    ["v2-fresh", "v2-fresh"],
  ] as const)("maps configured %s to %s routing and starts that worker", async (version, persistedVersion) => {
    process.env.REDESIGN_PIPELINE_VERSION = version;
    const response = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(response.status).toBe(202);
    expect(mockDbInsert).toHaveBeenCalled();
    // The nested values spy is easier to assert through its recorded call.
    const insertChain = mockDbInsert.mock.results[0]?.value;
    expect(insertChain.values).toHaveBeenCalledWith(expect.objectContaining({ pipelineVersion: persistedVersion }));
    if (persistedVersion === "v2-fresh") {
      expect(mockStartDesignDirectorV2Job).toHaveBeenCalledWith(JOB_ID, expect.anything());
      expect(mockStartRestyleJob).not.toHaveBeenCalled();
      expect(mockMatchCatalogItems).not.toHaveBeenCalled();
    } else {
      expect(mockStartRestyleJob).toHaveBeenCalledWith(JOB_ID, expect.anything());
      expect(mockStartDesignDirectorV2Job).not.toHaveBeenCalled();
    }
  });

  it("dispatches an idempotent existing job by its persisted version", async () => {
    process.env.REDESIGN_PIPELINE_VERSION = "v1";
    mockDbLookup.mockResolvedValue([{
      id: JOB_ID, accessToken: "old-capability", status: "queued",
      progress: "Queued", pipelineVersion: "v2",
    }]);
    const response = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(response.status).toBe(202);
    expect(mockStartDesignDirectorV2Job).toHaveBeenCalledWith(JOB_ID, expect.anything());
    expect(mockStartRestyleJob).not.toHaveBeenCalled();
    expect(mockMatchCatalogItems).not.toHaveBeenCalled();
    expect(mockCallInteriorDesign).not.toHaveBeenCalled();
    expect(mockEditWithGptImage).not.toHaveBeenCalled();
  });

  it("dispatches an on-conflict racing job by its persisted version", async () => {
    process.env.REDESIGN_PIPELINE_VERSION = "v1";
    mockDbLookup
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        id: JOB_ID, accessToken: "racing-capability", status: "queued",
        progress: "Queued", pipelineVersion: "v2",
      }]);
    const returning = vi.fn().mockResolvedValue([]);
    mockDbInsert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        onConflictDoNothing: vi.fn().mockReturnValue({ returning }),
      }),
    });
    const response = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(response.status).toBe(202);
    expect(mockStartDesignDirectorV2Job).toHaveBeenCalledWith(JOB_ID, expect.anything());
    expect(mockStartRestyleJob).not.toHaveBeenCalled();
  });

  it("does not launch a generation when the job record cannot be written", async () => {
    mockDbInsert.mockReturnValue({ values: vi.fn().mockRejectedValue(new Error("db down")) });
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(500);
    expect(mockStartRestyleJob).not.toHaveBeenCalled();
  });

  it("returns 400 for an unknown moodId", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, moodId: "neon-disco" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/moodId must be one of/i);
  });

  it("accepts a valid moodId", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, moodId: "light-timeless" });
    expect(res.status).toBe(202);
  });

  it("succeeds with no moodId (default mood, historical behavior)", async () => {
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(202);
  });
});

describe("POST /image-gen/restyle-status", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    mockDbLookup.mockReset();
    mockStartRestyleJob.mockReset();
    mockStartDesignDirectorV2Job.mockReset();
  });

  it("dispatches a queued persisted V2 job without consulting current configuration", async () => {
    process.env.REDESIGN_PIPELINE_VERSION = "v1";
    mockDbLookup.mockResolvedValue([{
      id: JOB_ID, accessToken: "capability", status: "queued",
      progress: "Queued", pipelineVersion: "v2",
    }]);
    const res = await request(app).post("/image-gen/restyle-status")
      .send({ jobId: JOB_ID, jobToken: "capability" });
    expect(res.status).toBe(200);
    expect(mockStartDesignDirectorV2Job).toHaveBeenCalledWith(JOB_ID, expect.anything());
    expect(mockStartRestyleJob).not.toHaveBeenCalled();
  });

  it("does not disclose a job without its persisted capability", async () => {
    mockDbLookup.mockResolvedValue([{
      id: JOB_ID,
      accessToken: "capability",
      status: "running",
      progress: "Adding furnishings",
    }]);
    const res = await request(app)
      .post("/image-gen/restyle-status")
      .send({ jobId: JOB_ID, jobToken: "wrong-capability" });
    expect(res.status).toBe(404);
  });

  it("rejects malformed job IDs before querying the database", async () => {
    const res = await request(app)
      .post("/image-gen/restyle-status")
      .send({ jobId: "not-a-uuid", jobToken: "capability" });
    expect(res.status).toBe(400);
    expect(mockDbLookup).not.toHaveBeenCalled();
  });

  it("returns completed work ready for download and shopping", async () => {
    const warning = {
      productId: "chair-1", productName: "Chair", reason: "Reference image failed",
      stage: "rendering",
    };
    mockDbLookup.mockResolvedValue([{
      id: JOB_ID,
      accessToken: "capability",
      status: "completed",
      progress: "Redesign complete",
      outputStorageKey: "/objects/generated/render.jpg",
      styleId: "warm-minimal",
      designDirectorValidation: { catalogReferenceWarnings: [warning] },
    }]);
    const res = await request(app)
      .post("/image-gen/restyle-status")
      .send({ jobId: JOB_ID, jobToken: "capability" });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      jobId: JOB_ID,
      status: "completed",
      catalogWarnings: [warning],
      result: {
        catalogWarnings: [warning],
        outputStorageKey: "/objects/generated/render.jpg",
        reviewStatus: "approved",
        shopToken: "mock-shop-token",
        statusToken: "mock-status-token",
      },
    });
  });

  it("exposes estimated layout status without planner diagnostics", async () => {
    mockDbLookup.mockResolvedValue([{
      id: JOB_ID,
      accessToken: "capability",
      status: "completed",
      progress: "Redesign complete",
      outputStorageKey: "/objects/generated/render.jpg",
      layoutPlan: {
        version: 2,
        label: "ESTIMATED LAYOUT",
        verifiedFit: false,
        roomSummary: { dimensionSource: "vision-estimate" },
        diagnostic: { message: "provider details must stay private" },
      },
    }]);
    const res = await request(app)
      .post("/image-gen/restyle-status")
      .send({ jobId: JOB_ID, jobToken: "capability" });

    expect(res.status).toBe(200);
    expect(res.body.result.layout).toEqual({
      label: "ESTIMATED LAYOUT",
      verifiedFit: false,
    });
    expect(JSON.stringify(res.body)).not.toContain("provider details");
  });

  it("returns a safe installation-validator explanation for a failed V2 correction", async () => {
    mockDbLookup.mockResolvedValue([{
      id: JOB_ID,
      accessToken: "capability",
      pipelineVersion: "v2",
      status: "failed",
      progress: "Design Director V2 objective validation failed",
      errorMessage: "V2_CORRECTED_VALIDATION_FAILED",
      designDirectorValidation: {
        correctedConflicts: [{
          code: "V2_UNSUPPORTED_INSTALLATION",
          message: "A wall-mounted design requires unauthorized millwork.",
          affectedInstruction: "Use a low freestanding console without built-in millwork.",
        }],
      },
    }]);
    const res = await request(app)
      .post("/image-gen/restyle-status")
      .send({ jobId: JOB_ID, jobToken: "capability" });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("failed");
    expect(res.body.error).toContain("not a finding that construction occurred");
    expect(res.body.error).toContain("Rendering never started; no generated image was saved.");
    expect(res.body.error).toContain("Code: V2_UNSUPPORTED_INSTALLATION.");
    expect(res.body.error).not.toContain("freestanding console");
    expect(mockStartDesignDirectorV2Job).not.toHaveBeenCalled();
  });

  it("keeps ordinary failed-job errors unchanged", async () => {
    const warning = {
      productId: "lamp-1", productName: "Lamp", reason: "Catalog reference unavailable",
      stage: "planning",
    };
    mockDbLookup.mockResolvedValue([{
      id: JOB_ID,
      accessToken: "capability",
      pipelineVersion: "v2",
      status: "failed",
      progress: "Rendering failed",
      errorMessage: "The image provider was unavailable.",
      designDirectorValidation: null,
      candidateSnapshot: { catalogReferenceWarnings: [warning] },
    }]);
    const res = await request(app)
      .post("/image-gen/restyle-status")
      .send({ jobId: JOB_ID, jobToken: "capability" });

    expect(res.body).toMatchObject({
      status: "failed",
      error: "The image provider was unavailable.",
      catalogWarnings: [warning],
    });
  });
});

describe("POST /image-gen/saved-designs failure reasons", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    mockDbLookup.mockReset();
  });

  it.each(["running", "failed"])("does not expose a fresh output before quality approval: %s", async (status) => {
    mockDbLookup.mockResolvedValue([{
      id: JOB_ID,
      pipelineVersion: "v2-fresh",
      status,
      progress: "Checking catalog-only compliance",
      roomType: "living-room",
      createdAt: new Date("2026-10-01T00:00:00.000Z"),
      sourceStorageKey: "/objects/uploads/source.jpg",
      outputStorageKey: "/objects/uploads/unapproved-render.png",
      outputThumbnailStorageKey: "/objects/uploads/unapproved-thumb.webp",
      products: [],
    }]);
    const response = await request(app).post("/image-gen/saved-designs")
      .send({ libraryToken: "33333333-3333-4333-8333-333333333333" });
    expect(response.status).toBe(200);
    expect(response.body.designs[0]).toMatchObject({
      status,
      sourceUrl: expect.any(String),
      outputUrl: null,
      thumbnailUrl: null,
      outputStorageKey: null,
    });
  });

  it("uses the safe explanation for a failed V2 corrected installation conflict", async () => {
    mockDbLookup.mockResolvedValue([{
      id: JOB_ID,
      pipelineVersion: "v2",
      status: "failed",
      progress: "Design Director V2 objective validation failed",
      errorMessage: "V2_CORRECTED_VALIDATION_FAILED",
      designDirectorValidation: {
        correctedConflicts: [{ code: "V2_UNSUPPORTED_INSTALLATION" }],
      },
      roomType: "living-room",
      styleId: "warm-minimal",
      roomDimensions: null,
      createdAt: new Date("2025-01-01T00:00:00.000Z"),
      sourceStorageKey: "/objects/uploads/source.jpg",
      outputStorageKey: null,
      outputThumbnailStorageKey: null,
      products: [],
      layoutPlan: null,
      candidateSnapshot: {
        catalogReferenceWarnings: [{
          productId: "chair-2", productName: "Chair", reason: "Image reference expired",
          stage: "planning",
        }],
      },
    }]);
    const res = await request(app)
      .post("/image-gen/saved-designs")
      .send({ libraryToken: "33333333-3333-4333-8333-333333333333" });

    expect(res.status).toBe(200);
    expect(res.body.designs[0]).toMatchObject({
      id: JOB_ID,
      status: "failed",
      error: expect.stringContaining("not a finding that construction occurred"),
      catalogWarnings: [{
        productId: "chair-2", productName: "Chair", reason: "Image reference expired",
        stage: "planning",
      }],
    });
  });
});

describe("POST /image-gen/saved-designs/:id/regenerate", () => {
  const libraryToken = "33333333-3333-4333-8333-333333333333";
  const requestId = "44444444-4444-4444-8444-444444444444";

  beforeEach(() => {
    mockDbLookup.mockReset();
    mockDbInsert.mockReset();
    mockStartRestyleJob.mockReset();
    mockStartDesignDirectorV2Job.mockReset();
    delete process.env.REDESIGN_PIPELINE_VERSION;
  });

  it("regenerates a failed legacy design with fresh planning state and leaves the source immutable", async () => {
    const sourceJob = {
      id: JOB_ID,
      libraryToken,
      status: "failed",
      pipelineVersion: "v1",
      sourceStorageKey: "/objects/uploads/legacy-source.jpg",
      roomType: "living-room",
      roomDimensions: { widthFt: 12, lengthFt: 14 },
      products: [CATALOG_ITEM],
      candidateSnapshot: { requirements: [{ id: "old-candidate" }] },
      roomProgram: { moodId: "warm-collected", direction: "legacy direction", roles: [] },
      roomAnalysis: { roomType: "living-room", architecture: { windows: ["north"] } },
    };
    const immutableSource = structuredClone(sourceJob);
    mockDbLookup
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([sourceJob]);
    const values = vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([{
        id: "new-job",
        accessToken: "new-capability",
        status: "queued",
        progress: "Preparing your regenerated design",
        pipelineVersion: "v2-fresh",
      }]),
    });
    mockDbInsert.mockReturnValue({ values });
    const response = await request(buildApp())
      .post(`/image-gen/saved-designs/${JOB_ID}/regenerate`)
      .send({ libraryToken, requestId });

    expect(response.status).toBe(202);
    expect(values).toHaveBeenCalledWith(expect.objectContaining({
      pipelineVersion: "v2-fresh",
      products: [],
      candidateSnapshot: null,
      roomProgram: null,
      roomAnalysis: sourceJob.roomAnalysis,
      sourceStorageKey: sourceJob.sourceStorageKey,
    }));
    expect(sourceJob).toEqual(immutableSource);
    expect(mockStartDesignDirectorV2Job).toHaveBeenCalledWith("new-job", expect.anything());
    expect(mockStartRestyleJob).not.toHaveBeenCalled();
  });

  it("reuses a validated renderer boundary only when the new policy matches the failed V2 source", async () => {
    process.env.REDESIGN_PIPELINE_VERSION = "v2-fresh";
    const designDirectorPlan = { planVersion: 2, placements: [] };
    const candidateSnapshot = { requirements: [{ id: "candidate" }] };
    const designDirectorValidation = { status: "valid", correctedConflicts: [] };
    const sourceJob = {
      id: JOB_ID,
      libraryToken,
      status: "failed",
      pipelineVersion: "v2-fresh",
      terminalFailureStage: "renderer_compilation",
      sourceStorageKey: "/objects/uploads/source.jpg",
      roomType: "living-room",
      products: [CATALOG_ITEM],
      candidateSnapshot,
      roomProgram: { moodId: "warm-collected", roles: [] },
      roomAnalysis: { architecture: { windows: ["north"] } },
      designDirectorPlan,
      designDirectorValidation,
    };
    mockDbLookup.mockResolvedValueOnce([]).mockResolvedValueOnce([sourceJob]);
    const values = vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([{
        id: "retry-job", accessToken: "retry-capability", status: "queued",
        progress: "Preparing your validated design for rendering", pipelineVersion: "v2-fresh",
      }]),
    });
    mockDbInsert.mockReturnValue({ values });
    const response = await request(buildApp())
      .post(`/image-gen/saved-designs/${JOB_ID}/regenerate`)
      .send({ libraryToken, requestId });

    expect(response.status).toBe(202);
    expect(values).toHaveBeenCalledWith(expect.objectContaining({
      pipelineVersion: "v2-fresh",
      products: sourceJob.products,
      candidateSnapshot,
      roomProgram: sourceJob.roomProgram,
      designDirectorPlan,
      designDirectorValidation,
      terminalFailureStage: "renderer_compilation",
    }));
    expect(mockStartDesignDirectorV2Job).toHaveBeenCalledWith("retry-job", expect.anything());
  });
});

describe("POST /image-gen/shop-the-look review gate", () => {
  let app: ReturnType<typeof buildApp>;

  const SHOP_BODY = { storageKey: "/objects/generated/render.jpg", token: "valid-shop-token" };
  const ITEMS = [{ name: "Sofa", category: "sofa", description: "", price: 999, shopUrl: "https://example.com", imageUrl: null }];

  beforeEach(() => {
    app = buildApp();
    mockDbLookup.mockReset();
    mockGetShopTheLookItems.mockReset();
    mockGetShopTheLookItems.mockResolvedValue(ITEMS);
  });

  it("allows shopping when no variant row exists (guest web images, auto-approved)", async () => {
    mockDbLookup.mockResolvedValue([]);
    const res = await request(app).post("/image-gen/shop-the-look").send(SHOP_BODY);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
  });

  it("allows shopping an approved variant", async () => {
    mockDbLookup.mockResolvedValue([{ reviewStatus: "approved" }]);
    const res = await request(app).post("/image-gen/shop-the-look").send(SHOP_BODY);
    expect(res.status).toBe(200);
  });

  it("allows shopping a pending variant", async () => {
    mockDbLookup.mockResolvedValue([{ reviewStatus: "pending" }]);
    const res = await request(app).post("/image-gen/shop-the-look").send(SHOP_BODY);
    expect(res.status).toBe(200);
  });

  it("allows shopping a rejected variant", async () => {
    mockDbLookup.mockResolvedValue([{ reviewStatus: "rejected" }]);
    const res = await request(app).post("/image-gen/shop-the-look").send(SHOP_BODY);
    expect(res.status).toBe(200);
  });
});

describe("POST /image-gen/render-status", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    mockDbLookup.mockReset();
  });

  it("returns 403 for an invalid status token", async () => {
    const res = await request(app)
      .post("/image-gen/render-status")
      .send({ storageKey: "/objects/generated/x.jpg", statusToken: "wrong" });
    expect(res.status).toBe(403);
  });

  it("returns pending with a shopToken", async () => {
    mockDbLookup.mockResolvedValue([{ reviewStatus: "pending" }]);
    const res = await request(app)
      .post("/image-gen/render-status")
      .send({ storageKey: "/objects/generated/x.jpg", statusToken: "mock-status-token" });
    expect(res.status).toBe(200);
    expect(res.body.reviewStatus).toBe("pending");
    expect(res.body.shopToken).toBe("mock-shop-token");
  });

  it("returns approved WITH a shopToken", async () => {
    mockDbLookup.mockResolvedValue([{ reviewStatus: "approved" }]);
    const res = await request(app)
      .post("/image-gen/render-status")
      .send({ storageKey: "/objects/generated/x.jpg", statusToken: "mock-status-token" });
    expect(res.status).toBe(200);
    expect(res.body.reviewStatus).toBe("approved");
    expect(res.body.shopToken).toBe("mock-shop-token");
  });

  it("treats a render with no review row as approved (pre-gate historical render)", async () => {
    mockDbLookup.mockResolvedValue([]);
    const res = await request(app)
      .post("/image-gen/render-status")
      .send({ storageKey: "/objects/generated/old.jpg", statusToken: "mock-status-token" });
    expect(res.status).toBe(200);
    expect(res.body.reviewStatus).toBe("approved");
  });
});

describe("PATCH /image-gen/render-reviews (admin)", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    mockDbLookup.mockReset();
    mockDbUpdate.mockReset();
    mockDbUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([
            { storageKey: "/objects/generated/x.jpg", reviewStatus: "approved", createdAt: new Date() },
          ]),
        }),
      }),
    });
  });

  it("returns 401 without auth", async () => {
    const res = await request(app)
      .patch("/image-gen/render-reviews")
      .send({ storageKey: "/objects/generated/x.jpg", status: "approved" });
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-admin user", async () => {
    mockDbLookup.mockResolvedValue([{ email: "random@example.com" }]);
    const res = await request(app)
      .patch("/image-gen/render-reviews")
      .set({ Authorization: "Bearer mock-token" })
      .send({ storageKey: "/objects/generated/x.jpg", status: "approved" });
    expect(res.status).toBe(403);
  });

  it("lets an admin approve a guest render", async () => {
    mockDbLookup.mockResolvedValue([{ email: "jaioee11@gmail.com" }]);
    const res = await request(app)
      .patch("/image-gen/render-reviews")
      .set({ Authorization: "Bearer mock-token" })
      .send({ storageKey: "/objects/generated/x.jpg", status: "approved" });
    expect(res.status).toBe(200);
    expect(res.body.reviewStatus).toBe("approved");
  });
});
