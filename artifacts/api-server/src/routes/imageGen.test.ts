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

// Stub the Replicate pipeline — no actual HTTP calls.
vi.mock("../lib/interiorRestyle.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/interiorRestyle.js")>();
  return {
    ...original,
    callInteriorDesign: vi.fn().mockResolvedValue(Buffer.from("fake-jpeg")),
  };
});

// Stub shopToken so we don't need a SECRET env var in tests.
vi.mock("../lib/shopToken.js", () => ({
  isValidGenerateToken: vi.fn().mockReturnValue(true),
  isValidShopToken: vi.fn().mockReturnValue(true),
  isShopTokenForKey: vi.fn().mockReturnValue(true),
  shopTokenFor: vi.fn().mockReturnValue("mock-shop-token"),
  generateTokenFor: vi.fn().mockReturnValue("mock-generate-token"),
}));

// Optional auth — most restyle tests don't need a real user.
vi.mock("../lib/auth.js", () => ({
  verifyToken: vi.fn().mockReturnValue({ sub: "user-1" }),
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
};

const CATALOG_ITEM = {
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
    // Default: catalog has one item (success path).
    mockMatchCatalogItems.mockResolvedValue([CATALOG_ITEM]);
  });

  it("returns 400 when storageKey is missing", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, storageKey: undefined });
    expect(res.status).toBe(400);
  });

  it("returns 400 when styleId is missing", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, styleId: undefined });
    expect(res.status).toBe(400);
  });

  it("returns 400 when roomType is missing", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({ ...BASE_BODY, roomType: undefined });
    expect(res.status).toBe(400);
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

  it("returns 409 when the catalog is empty", async () => {
    mockMatchCatalogItems.mockResolvedValue([]);
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/catalog is empty/i);
  });

  it("returns 503 when the catalog DB is unavailable", async () => {
    mockMatchCatalogItems.mockRejectedValue(new mockCatalogUnavailableError());
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/temporarily unavailable/i);
  });

  it("returns 200 and an outputStorageKey when catalog has items", async () => {
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("outputStorageKey");
    expect(res.body).toHaveProperty("outputUrl");
  });
});
