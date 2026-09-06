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

// Stub object storage — expose deleteObjectEntity so tests can assert on it.
const mockDeleteObjectEntity = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("../lib/objectStorage.js", () => {
  class ObjectStorageService {
    getSignedDownloadUrl() { return Promise.resolve("https://storage.example.com/img.jpg"); }
    deleteObjectEntity = mockDeleteObjectEntity;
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

const CATALOG_ROW: {
  id: string;
  name: string;
  shopUrl: string;
  category: string;
  designDirections: string;
  roomTypes: string;
  styles: string;
  extraImageKeys: string;
  price: number | null;
  widthIn: number | null;
  depthIn: number | null;
  heightIn: number | null;
  notes: string | null;
  imageStorageKey: string | null;
  externalImageUrl: string | null;
  createdAt: Date;
} = {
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
  const values = vi.fn().mockReturnValue({
    returning: vi.fn().mockResolvedValue([CATALOG_ROW]),
  });
  mockDbInsert.mockReturnValue({
    values,
  });
  return values;
}

function setupDbForUpdate() {
  const set = vi.fn().mockReturnValue({
    where: vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([CATALOG_ROW]),
    }),
  });
  mockDbUpdate.mockReturnValue({
    set,
  });
  return set;
}

/**
 * PUT /catalog/:id calls db.select() three times:
 *  1. Credential-version check → returns { authVersion }
 *  2. Admin allowlist check    → returns { email }
 *  3. Existing row pre-fetch   → returns the catalog row
 * Wire all three in sequence so PUT tests work correctly.
 */
function setupDbForUserAndExistingRow(email: string, existingRow = CATALOG_ROW) {
  // First call: credential-version lookup
  mockDbSelect.mockReturnValueOnce({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([{ authVersion: 0 }]),
      }),
    }),
  });
  // Second call: admin email lookup
  mockDbSelect.mockReturnValueOnce({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([{ email }]),
      }),
    }),
  });
  // Third call: existing catalog row fetch
  mockDbSelect.mockReturnValueOnce({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([existingRow]),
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
    mockDeleteObjectEntity.mockReset();
    mockDeleteObjectEntity.mockResolvedValue(undefined);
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

    it.each([
      "chandelier",
      "mirror",
      "wall-art",
      "table-art",
      "dresser",
      "bedside-tables",
    ])("accepts the %s catalog category", async (category) => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      setupDbForUser("jaioee11@gmail.com");
      const insertValues = setupDbForInsert();

      const res = await request(app)
        .post("/catalog")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, category });

      expect(res.status).toBe(200);
      expect(insertValues).toHaveBeenCalledWith(expect.objectContaining({ category }));
    });

    it("normalizes composition metadata and stores a reference-image preference", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      setupDbForUser("jaioee11@gmail.com");
      const insertValues = setupDbForInsert();

      const res = await request(app)
        .post("/catalog")
        .set(AUTH_HEADER)
        .send({
          ...VALID_BODY,
          productSubcategory: "  Swivel Accent Chairs ",
          styleTags: [" Low Profile ", "Organic Form", "low-profile"],
          referenceImagePreference: "three-quarter",
        });

      expect(res.status).toBe(200);
      expect(insertValues).toHaveBeenCalledWith(expect.objectContaining({
        productSubcategory: "swivel-accent-chairs",
        styleTags: JSON.stringify(["low-profile", "organic-form"]),
        referenceImagePreference: "three-quarter",
      }));
    });

    it("rejects unsupported reference-image preferences", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      setupDbForUser("jaioee11@gmail.com");

      const res = await request(app)
        .post("/catalog")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, referenceImagePreference: "lifestyle" });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/referenceImagePreference/);
    });

    it("defaults omitted direction and style metadata to all directions", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      setupDbForUser("jaioee11@gmail.com");
      const insertValues = setupDbForInsert();
      const { designDirections: _directions, ...bodyWithoutMetadata } = VALID_BODY;

      const res = await request(app).post("/catalog").set(AUTH_HEADER).send(bodyWithoutMetadata);

      expect(res.status).toBe(200);
      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          designDirections: JSON.stringify(["light-timeless", "warm-collected", "moody-cozy"]),
          styles: "[]",
        }),
      );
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
      setupDbForUserAndExistingRow("jaioee11@gmail.com");
      setupDbForUpdate();

      const res = await request(app).put("/catalog/cat-1").set(AUTH_HEADER).send(VALID_BODY);
      expect(res.status).toBe(200);
    });

    it("preserves existing direction and style metadata when an edit omits them", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      const existing = {
        ...CATALOG_ROW,
        designDirections: JSON.stringify(["moody-cozy"]),
        styles: JSON.stringify(["classic"]),
        productSubcategory: "swivel-accent-chair",
        styleTags: JSON.stringify(["low-profile"]),
        referenceImagePreference: "three-quarter",
      };
      setupDbForUserAndExistingRow("jaioee11@gmail.com", existing);
      const updateSet = setupDbForUpdate();
      const { designDirections: _directions, ...bodyWithoutMetadata } = VALID_BODY;

      const res = await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send(bodyWithoutMetadata);

      expect(res.status).toBe(200);
      expect(updateSet).toHaveBeenCalledWith(
        expect.objectContaining({
          designDirections: existing.designDirections,
          styles: existing.styles,
          productSubcategory: existing.productSubcategory,
          styleTags: existing.styleTags,
          referenceImagePreference: existing.referenceImagePreference,
        }),
      );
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

// ---------------------------------------------------------------------------
// Storage cleanup tests
// ---------------------------------------------------------------------------

describe("Catalog mutations — storage cleanup", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    mockVerifyToken.mockReturnValue({ sub: "admin-user" });
    mockDbSelect.mockReset();
    mockDbInsert.mockReset();
    mockDbUpdate.mockReset();
    mockDbDelete.mockReset();
    mockDeleteObjectEntity.mockReset();
    mockDeleteObjectEntity.mockResolvedValue(undefined);
  });

  // --- DELETE ---

  describe("DELETE /catalog/:id — storage cleanup", () => {
    it("deletes the primary imageStorageKey when the item is removed", async () => {
      const row = { ...CATALOG_ROW, imageStorageKey: "/objects/uploads/primary-key" };
      setupDbForUser("jaioee11@gmail.com");
      mockDbDelete.mockReturnValue({
        where: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([row]) }),
      });

      await request(app).delete("/catalog/cat-1").set(AUTH_HEADER);

      expect(mockDeleteObjectEntity).toHaveBeenCalledWith("/objects/uploads/primary-key");
    });

    it("deletes all extraImageKeys when the item is removed", async () => {
      const row = {
        ...CATALOG_ROW,
        extraImageKeys: JSON.stringify(["/objects/uploads/extra-1", "/objects/uploads/extra-2"]),
      };
      setupDbForUser("jaioee11@gmail.com");
      mockDbDelete.mockReturnValue({
        where: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([row]) }),
      });

      await request(app).delete("/catalog/cat-1").set(AUTH_HEADER);

      expect(mockDeleteObjectEntity).toHaveBeenCalledWith("/objects/uploads/extra-1");
      expect(mockDeleteObjectEntity).toHaveBeenCalledWith("/objects/uploads/extra-2");
      expect(mockDeleteObjectEntity).toHaveBeenCalledTimes(2);
    });

    it("deletes both the primary key and all extra keys", async () => {
      const row = {
        ...CATALOG_ROW,
        imageStorageKey: "/objects/uploads/primary-key",
        extraImageKeys: JSON.stringify(["/objects/uploads/extra-1"]),
      };
      setupDbForUser("jaioee11@gmail.com");
      mockDbDelete.mockReturnValue({
        where: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([row]) }),
      });

      await request(app).delete("/catalog/cat-1").set(AUTH_HEADER);

      expect(mockDeleteObjectEntity).toHaveBeenCalledTimes(2);
      expect(mockDeleteObjectEntity).toHaveBeenCalledWith("/objects/uploads/primary-key");
      expect(mockDeleteObjectEntity).toHaveBeenCalledWith("/objects/uploads/extra-1");
    });

    it("does not call deleteObjectEntity when the item has no storage keys", async () => {
      setupDbForUser("jaioee11@gmail.com");
      setupDbForDelete(); // CATALOG_ROW has imageStorageKey: null, extraImageKeys: "[]"

      await request(app).delete("/catalog/cat-1").set(AUTH_HEADER);

      expect(mockDeleteObjectEntity).not.toHaveBeenCalled();
    });
  });

  // --- PUT ---

  describe("PUT /catalog/:id — storage cleanup", () => {
    function setupUpdate(updatedRow = CATALOG_ROW) {
      mockDbUpdate.mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([updatedRow]),
          }),
        }),
      });
    }

    it("deletes an extra key that was removed from the item", async () => {
      const existing = {
        ...CATALOG_ROW,
        extraImageKeys: JSON.stringify(["/objects/uploads/kept", "/objects/uploads/removed"]),
      };
      setupDbForUserAndExistingRow("jaioee11@gmail.com", existing);
      setupUpdate();

      // New body keeps only one extra key
      await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, extraImageStorageKeys: ["/objects/uploads/kept"] });

      expect(mockDeleteObjectEntity).toHaveBeenCalledWith("/objects/uploads/removed");
      expect(mockDeleteObjectEntity).not.toHaveBeenCalledWith("/objects/uploads/kept");
    });

    it("deletes the old primary image when it is replaced with a new one", async () => {
      const existing = { ...CATALOG_ROW, imageStorageKey: "/objects/uploads/old-primary" };
      setupDbForUserAndExistingRow("jaioee11@gmail.com", existing);
      setupUpdate();

      await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, imageStorageKey: "/objects/uploads/new-primary" });

      expect(mockDeleteObjectEntity).toHaveBeenCalledWith("/objects/uploads/old-primary");
      expect(mockDeleteObjectEntity).not.toHaveBeenCalledWith("/objects/uploads/new-primary");
    });

    it("does NOT delete a key that moves from primary to extra (role change)", async () => {
      // The same storage key changes role: was primary, is now in extraImageStorageKeys
      const key = "/objects/uploads/moving-key";
      const existing = { ...CATALOG_ROW, imageStorageKey: key, extraImageKeys: "[]" };
      setupDbForUserAndExistingRow("jaioee11@gmail.com", existing);
      setupUpdate();

      await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, imageStorageKey: null, extraImageStorageKeys: [key] });

      expect(mockDeleteObjectEntity).not.toHaveBeenCalled();
    });

    it("does NOT delete a key that moves from extra to primary (role change)", async () => {
      const key = "/objects/uploads/moving-key";
      const existing = {
        ...CATALOG_ROW,
        imageStorageKey: null,
        extraImageKeys: JSON.stringify([key]),
      };
      setupDbForUserAndExistingRow("jaioee11@gmail.com", existing);
      setupUpdate();

      await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, imageStorageKey: key, extraImageStorageKeys: [] });

      expect(mockDeleteObjectEntity).not.toHaveBeenCalled();
    });

    it("does not call deleteObjectEntity when no storage keys changed", async () => {
      setupDbForUserAndExistingRow("jaioee11@gmail.com"); // existing has no keys
      setupUpdate();

      await request(app).put("/catalog/cat-1").set(AUTH_HEADER).send(VALID_BODY);

      expect(mockDeleteObjectEntity).not.toHaveBeenCalled();
    });
  });
});
