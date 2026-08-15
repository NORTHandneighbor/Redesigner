/**
 * Route tests for catalog mutation endpoints (POST/PUT/DELETE /catalog).
 *
 * Verifies:
 *  - Unauthenticated requests → 401
 *  - Authenticated but non-admin email → 403
 *  - Admin email → 200 (mutation proceeds)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

// Mutable so tests can change which email the "logged-in" user has.
const mockVerifyToken = vi.hoisted(() => vi.fn());
vi.mock("../lib/auth.js", () => ({
  verifyToken: mockVerifyToken,
}));

// Mutable db mock.
const mockDbSelect = vi.hoisted(() => vi.fn());
const mockDbInsert = vi.hoisted(() => vi.fn());
const mockDbUpdate = vi.hoisted(() => vi.fn());
const mockDbDelete = vi.hoisted(() => vi.fn());

vi.mock("@workspace/db", () => ({
  db: {
    select: mockDbSelect,
    insert: mockDbInsert,
    update: mockDbUpdate,
    delete: mockDbDelete,
  },
  usersTable: {},
  catalogItems: {},
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((_col: unknown, val: unknown) => val),
  desc: vi.fn(),
}));

// Stub object storage.
vi.mock("../lib/objectStorage.js", () => {
  class ObjectStorageService {
    getSignedDownloadUrl() { return Promise.resolve("https://storage.example.com/img.jpg"); }
  }
  return { ObjectStorageService };
});

// ---------------------------------------------------------------------------
// App setup
// ---------------------------------------------------------------------------

import catalogRouter from "./catalog.js";

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req: Request, _res: Response, next: NextFunction) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (req as any).log = { info: () => {}, error: () => {}, warn: () => {}, fatal: () => {}, debug: () => {}, trace: () => {}, level: "info" };
    next();
  });
  app.use(catalogRouter);
  return app;
}

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

const CATALOG_ROW = {
  id: "cat-1",
  name: "Test Chair",
  shopUrl: "https://example.com/chair",
  category: "chair",
  designDirections: '["warm-collected"]',
  roomTypes: "[]",
  styles: "[]",
  extraImageKeys: "[]",
  price: null,
  widthIn: null,
  depthIn: null,
  heightIn: null,
  notes: null,
  imageStorageKey: null,
  externalImageUrl: null,
  createdAt: new Date(),
};

function setupDbForUser(email: string) {
  mockDbSelect.mockReturnValue({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([{ email }]),
      }),
      orderBy: vi.fn().mockResolvedValue([]),
    }),
  });
}

function setupDbForInsert() {
  mockDbInsert.mockReturnValue({
    values: vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([CATALOG_ROW]),
    }),
  });
}

function setupDbForUpdate() {
  mockDbUpdate.mockReturnValue({
    set: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([CATALOG_ROW]),
      }),
    }),
  });
}

function setupDbForDelete() {
  mockDbDelete.mockReturnValue({
    where: vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([CATALOG_ROW]),
    }),
  });
}

// ---------------------------------------------------------------------------
// Valid catalog item body for POST/PUT.
// ---------------------------------------------------------------------------

const VALID_BODY = {
  name: "Test Chair",
  shopUrl: "https://example.com/chair",
  category: "chair",
  designDirections: ["warm-collected"],
};

const AUTH_HEADER = { Authorization: "Bearer mock-token" };

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Catalog mutations — allowlist enforcement", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    mockVerifyToken.mockReset();
    mockDbSelect.mockReset();
    mockDbInsert.mockReset();
    mockDbUpdate.mockReset();
    mockDbDelete.mockReset();
  });

  // --- POST /catalog ---

  describe("POST /catalog", () => {
    it("returns 401 when no Authorization header is provided", async () => {
      const res = await request(app).post("/catalog").send(VALID_BODY);
      expect(res.status).toBe(401);
    });

    it("returns 403 for an authenticated non-admin user", async () => {
      mockVerifyToken.mockReturnValue({ sub: "user-outsider" });
      setupDbForUser("random.user@example.com");

      const res = await request(app).post("/catalog").set(AUTH_HEADER).send(VALID_BODY);
      expect(res.status).toBe(403);
      expect(res.body.error).toMatch(/permission/i);
    });

    it("returns 200 for an admin user (jaioee11@gmail.com)", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      setupDbForUser("jaioee11@gmail.com");
      setupDbForInsert();

      const res = await request(app).post("/catalog").set(AUTH_HEADER).send(VALID_BODY);
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty("id");
    });

    it("returns 200 for an admin user (snludwig@gmail.com)", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user-2" });
      setupDbForUser("snludwig@gmail.com");
      setupDbForInsert();

      const res = await request(app).post("/catalog").set(AUTH_HEADER).send(VALID_BODY);
      expect(res.status).toBe(200);
    });

    it("returns 200 for an admin user (northandneighbor@gmail.com)", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user-3" });
      setupDbForUser("northandneighbor@gmail.com");
      setupDbForInsert();

      const res = await request(app).post("/catalog").set(AUTH_HEADER).send(VALID_BODY);
      expect(res.status).toBe(200);
    });

    it("email comparison is case-insensitive", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      setupDbForUser("JAIOEE11@GMAIL.COM");
      setupDbForInsert();

      const res = await request(app).post("/catalog").set(AUTH_HEADER).send(VALID_BODY);
      expect(res.status).toBe(200);
    });
  });

  // --- PUT /catalog/:id ---

  describe("PUT /catalog/:id", () => {
    it("returns 401 when not authenticated", async () => {
      const res = await request(app).put("/catalog/cat-1").send(VALID_BODY);
      expect(res.status).toBe(401);
    });

    it("returns 403 for a non-admin user", async () => {
      mockVerifyToken.mockReturnValue({ sub: "user-outsider" });
      setupDbForUser("outsider@example.com");

      const res = await request(app).put("/catalog/cat-1").set(AUTH_HEADER).send(VALID_BODY);
      expect(res.status).toBe(403);
    });

    it("returns 200 for an admin user", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      setupDbForUser("jaioee11@gmail.com");
      setupDbForUpdate();

      const res = await request(app).put("/catalog/cat-1").set(AUTH_HEADER).send(VALID_BODY);
      expect(res.status).toBe(200);
    });
  });

  // --- DELETE /catalog/:id ---

  describe("DELETE /catalog/:id", () => {
    it("returns 401 when not authenticated", async () => {
      const res = await request(app).delete("/catalog/cat-1");
      expect(res.status).toBe(401);
    });

    it("returns 403 for a non-admin user", async () => {
      mockVerifyToken.mockReturnValue({ sub: "user-outsider" });
      setupDbForUser("outsider@example.com");

      const res = await request(app).delete("/catalog/cat-1").set(AUTH_HEADER);
      expect(res.status).toBe(403);
    });

    it("returns 200 for an admin user", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      setupDbForUser("jaioee11@gmail.com");
      setupDbForDelete();

      const res = await request(app).delete("/catalog/cat-1").set(AUTH_HEADER);
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
    });
  });
});
