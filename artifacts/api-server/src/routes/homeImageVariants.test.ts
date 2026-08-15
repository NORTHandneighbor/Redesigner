/**
 * Route tests for POST /home-images/:id/restyle (mobile restyle).
 *
 * Verifies:
 *  - Unknown mobile style → 400 (no generic prompt fallback)
 *  - Empty catalog → 409
 *  - Catalog DB failure → 503
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

// ---------------------------------------------------------------------------
// Mocks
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

// Mock auth — returns an authenticated user with id "user-1".
vi.mock("../lib/auth.js", () => ({
  verifyToken: vi.fn().mockReturnValue({ sub: "user-1" }),
}));

// Mock DB — getOwnedParent does a select; restyle variant creation does an insert.
const mockDbSelect = vi.hoisted(() => vi.fn());
const mockDbInsert = vi.hoisted(() => vi.fn());

vi.mock("@workspace/db", () => {
  const homeImagesTable = { id: "id", ownerId: "ownerId" };
  const homeImageVariantsTable = {};

  return {
    db: {
      select: mockDbSelect,
      insert: mockDbInsert,
    },
    homeImagesTable,
    homeImageVariantsTable,
    usersTable: {},
    catalogItems: {},
  };
});

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((_col: unknown, val: unknown) => val),
  desc: vi.fn(),
}));

// Mock storage — no real GCS calls.
vi.mock("../lib/objectStorage.js", () => {
  class ObjectStorageService {
    getSignedDownloadUrl() { return Promise.resolve("https://storage.example.com/photo.jpg"); }
    uploadBuffer() { return Promise.resolve("/objects/generated/restyle.jpg"); }
    trySetObjectEntityAclPolicy() { return Promise.resolve(); }
  }
  return { ObjectStorageService };
});

// Mock the AI pipeline — avoid real Replicate calls.
vi.mock("../lib/interiorRestyle.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/interiorRestyle.js")>();
  return {
    ...original,
    callInteriorDesign: vi.fn().mockResolvedValue(Buffer.from("fake-jpeg")),
  };
});

// Stub shopToken.
vi.mock("../lib/shopToken.js", () => ({
  shopTokenFor: vi.fn().mockReturnValue("mock-shop-token"),
}));

// ---------------------------------------------------------------------------
// App setup
// ---------------------------------------------------------------------------

import homeImageVariantsRouter from "./homeImageVariants.js";

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req: Request, _res: Response, next: NextFunction) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (req as any).log = { info: () => {}, error: () => {}, warn: () => {}, fatal: () => {}, debug: () => {}, trace: () => {}, level: "info" };
    next();
  });
  app.use(homeImageVariantsRouter);
  return app;
}

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

const PARENT_IMAGE = {
  id: "img-1",
  ownerId: "user-1",
  storageKey: "/objects/uploads/source.jpg",
  label: null,
  roomType: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const VARIANT_RECORD = {
  id: "var-1",
  parentId: "img-1",
  storageKey: "/objects/generated/restyle.jpg",
  kind: "restyle",
  label: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function setupDbForSuccess() {
  // db.select() chain used by getOwnedParent
  mockDbSelect.mockReturnValue({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([PARENT_IMAGE]),
      }),
    }),
  });
  // db.insert() chain used to create the variant
  mockDbInsert.mockReturnValue({
    values: vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([VARIANT_RECORD]),
    }),
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

const AUTH_HEADER = { Authorization: "Bearer mock-token" };
const CATALOG_ITEM = {
  name: "Lumbar Chair",
  category: "chair",
  widthIn: 26,
  depthIn: 28,
  heightIn: 34,
  notes: null,
};

describe("POST /home-images/:id/restyle", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    mockMatchCatalogItems.mockReset();
    mockDbSelect.mockReset();
    mockDbInsert.mockReset();
    // Default: catalog has one item (success path).
    mockMatchCatalogItems.mockResolvedValue([CATALOG_ITEM]);
    setupDbForSuccess();
  });

  it("returns 401 when no Authorization header is provided", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .send({ imageKey: "concept1", styleId: "warm-minimal" });
    expect(res.status).toBe(401);
  });

  it("returns 400 when imageKey is missing", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ styleId: "warm-minimal" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/imagekey is required/i);
  });

  it("returns 400 for an unknown styleId — no generic fallback allowed", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "not-a-real-style" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unknown style/i);
  });

  it("returns 400 for an unknown styleLabel — no generic fallback allowed", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleLabel: "Completely Made Up Style" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unknown style/i);
  });

  it("returns 400 for an unknown roomType", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal", roomType: "penthouse" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unknown roomtype/i);
  });

  it("returns 409 when the catalog is empty", async () => {
    mockMatchCatalogItems.mockResolvedValue([]);
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/catalog is empty/i);
  });

  it("returns 503 when the catalog DB is unavailable", async () => {
    mockMatchCatalogItems.mockRejectedValue(new mockCatalogUnavailableError());
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal" });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/temporarily unavailable/i);
  });

  it("returns 201 with variant data when catalog has items", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal" });
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty("id");
    expect(res.body).toHaveProperty("storageKey");
  });
});
