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
const mockCallInteriorDesign = vi.hoisted(() => vi.fn());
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
  usersTable: { id: "id", email: "email" },
  REVIEW_STATUSES: ["pending", "approved", "rejected"],
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((_col: unknown, val: unknown) => val),
  desc: vi.fn(),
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
    mockDbInsert.mockReset();
    mockEditWithGptImage.mockReset();
    mockCallInteriorDesign.mockReset();
    // Default: catalog has one item (success path); pending-review insert succeeds.
    mockMatchCatalogItems.mockResolvedValue([CATALOG_ITEM]);
    mockDbInsert.mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) });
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
    expect(res.status).toBe(200);
    expect(mockMatchCatalogItems).toHaveBeenCalledWith("living-room", "warm-collected", undefined);
    expect(res.body.styleId).toBeUndefined();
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

  it("passes complete optional room dimensions into the restyle prompt", async () => {
    const res = await request(app)
      .post("/image-gen/restyle")
      .send({
        ...BASE_BODY,
        dimensions: { widthFt: 14, lengthFt: 20, ceilingHeightFt: 9 },
      });

    expect(res.status).toBe(200);
    expect(mockCallInteriorDesign).toHaveBeenCalledWith(
      "https://storage.example.com/photo.jpg",
      expect.stringContaining("14 by 20 feet"),
      expect.anything(),
      expect.anything(),
    );
    expect(mockCallInteriorDesign).toHaveBeenCalledWith(
      "https://storage.example.com/photo.jpg",
      expect.stringContaining("9-foot ceilings"),
      expect.anything(),
      expect.anything(),
    );
  });

  it("routes legacy image processing through fixed GPT Image 2, not the caller's old model field", async () => {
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

    expect(res.status).toBe(200);
    expect(mockEditWithGptImage).toHaveBeenCalledWith(
      ["https://storage.example.com/photo.jpg"],
      "Make the room warmer.",
    );
    expect(res.body.model).toBe("openai/gpt-image-2");
  });

  it("new renders are pending review: no shopToken, statusToken issued, review row inserted", async () => {
    const valuesSpy = vi.fn().mockResolvedValue(undefined);
    mockDbInsert.mockReturnValue({ values: valuesSpy });
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(200);
    expect(res.body.reviewStatus).toBe("pending");
    expect(res.body.shopToken).toBeUndefined();
    expect(typeof res.body.statusToken).toBe("string");
    expect(valuesSpy).toHaveBeenCalledWith(expect.objectContaining({ reviewStatus: "pending" }));
  });

  it("fails closed when the pending-review row cannot be written", async () => {
    mockDbInsert.mockReturnValue({ values: vi.fn().mockRejectedValue(new Error("db down")) });
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(500);
  });

  it("records gradingStatus='graded' when callInteriorDesign reports graded=true", async () => {
    const valuesSpy = vi.fn().mockResolvedValue(undefined);
    mockDbInsert.mockReturnValue({ values: valuesSpy });
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(200);
    expect(valuesSpy).toHaveBeenCalledWith(expect.objectContaining({ gradingStatus: "graded" }));
  });

  it("records gradingStatus='ungraded' when callInteriorDesign reports graded=false (QC skipped)", async () => {
    const { callInteriorDesign: mockCID } = await import("../lib/interiorRestyle.js") as any;
    mockCID.mockResolvedValueOnce({ buffer: Buffer.from("fake-jpeg"), graded: false });
    const valuesSpy = vi.fn().mockResolvedValue(undefined);
    mockDbInsert.mockReturnValue({ values: valuesSpy });
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(200);
    expect(valuesSpy).toHaveBeenCalledWith(expect.objectContaining({ gradingStatus: "ungraded" }));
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
    expect(res.status).toBe(200);
  });

  it("succeeds with no moodId (default mood, historical behavior)", async () => {
    const res = await request(app).post("/image-gen/restyle").send(BASE_BODY);
    expect(res.status).toBe(200);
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

  it("blocks shopping a pending variant", async () => {
    mockDbLookup.mockResolvedValue([{ reviewStatus: "pending" }]);
    const res = await request(app).post("/image-gen/shop-the-look").send(SHOP_BODY);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/awaiting review/i);
  });

  it("blocks shopping a rejected variant", async () => {
    mockDbLookup.mockResolvedValue([{ reviewStatus: "rejected" }]);
    const res = await request(app).post("/image-gen/shop-the-look").send(SHOP_BODY);
    expect(res.status).toBe(403);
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

  it("returns pending without a shopToken", async () => {
    mockDbLookup.mockResolvedValue([{ reviewStatus: "pending" }]);
    const res = await request(app)
      .post("/image-gen/render-status")
      .send({ storageKey: "/objects/generated/x.jpg", statusToken: "mock-status-token" });
    expect(res.status).toBe(200);
    expect(res.body.reviewStatus).toBe("pending");
    expect(res.body.shopToken).toBeUndefined();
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
