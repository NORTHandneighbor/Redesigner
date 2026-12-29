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

const mockAnd = vi.hoisted(() => vi.fn((...conditions: unknown[]) => ({
  kind: "and",
  conditions,
})));
const mockSql = vi.hoisted(() => vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => ({
  kind: "sql",
  text: Array.from(strings).join("?"),
  values,
})));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn((_col: unknown, val: unknown) => val),
  and: mockAnd,
  sql: mockSql,
  desc: vi.fn(),
  isNull: vi.fn((column: unknown) => column),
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

const mockInspectCatalogImages = vi.hoisted(() => vi.fn());
const mockVerifyUploadedCatalogImage = vi.hoisted(() => vi.fn());
const mockUploadCatalogImage = vi.hoisted(() => vi.fn());
const mockValidateCatalogImageOwnership = vi.hoisted(() => vi.fn());
vi.mock("../lib/catalogImageWorkflow.js", () => ({
  CATALOG_IMAGE_MAX_BYTES: 12 * 1024 * 1024,
  CatalogImageError: class CatalogImageError extends Error {
    status: number;
    imageErrors: string[];
    constructor(status: number, message: string, imageErrors: string[] = [message]) {
      super(message);
      this.status = status;
      this.imageErrors = imageErrors;
    }
  },
  inspectCatalogImages: mockInspectCatalogImages,
  verifyUploadedCatalogImage: mockVerifyUploadedCatalogImage,
  uploadCatalogImage: mockUploadCatalogImage,
  validateCatalogImageOwnership: mockValidateCatalogImageOwnership,
}));

// ---------------------------------------------------------------------------
// App setup
// ---------------------------------------------------------------------------

import catalogRouter, { catalogImageVersionCondition } from "./catalog.js";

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
    mockInspectCatalogImages.mockReset().mockResolvedValue({
      imageUrl: "https://storage.example.com/img.jpg",
      extraImageUrls: [],
      imageVerification: { status: "verified", eligibleForRedesign: true, errors: [] },
    });
    mockVerifyUploadedCatalogImage.mockReset().mockResolvedValue({
      format: "jpeg",
      width: 1200,
      height: 900,
    });
    mockUploadCatalogImage.mockReset();
    mockValidateCatalogImageOwnership.mockReset();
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

    it("rejects an unverified image reference before inserting a product", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      setupDbForUser("jaioee11@gmail.com");
      mockInspectCatalogImages.mockResolvedValue({
        imageUrl: null,
        extraImageUrls: [],
        imageVerification: {
          status: "failed",
          eligibleForRedesign: false,
          errors: ["The product image could not be verified"],
        },
      });

      const res = await request(app)
        .post("/catalog")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, imageStorageKey: "/objects/catalog/product/bad-image" });

      expect(res.status).toBe(422);
      expect(res.body.imageErrors).toContain("The product image could not be verified");
      expect(mockDbInsert).not.toHaveBeenCalled();
    });

    it("uses the uploaded catalog-image owner UUID as the new product id", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      const productId = "3e2f7a35-591c-47aa-94df-9cc86017fb5c";
      const imageKey = `/objects/catalog/${productId}/b7a7cb93-7d30-49a0-a145-78fd09133166`;
      const selectRows = (rows: unknown[]) => ({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue(rows),
          }),
        }),
      });
      mockDbSelect
        .mockReturnValueOnce(selectRows([{ authVersion: 0 }]))
        .mockReturnValueOnce(selectRows([{ email: "jaioee11@gmail.com" }]))
        .mockReturnValueOnce(selectRows([]));
      mockValidateCatalogImageOwnership.mockReturnValue(productId);
      const insertValues = setupDbForInsert();

      const res = await request(app)
        .post("/catalog")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, imageStorageKey: imageKey });

      expect(res.status).toBe(200);
      expect(mockValidateCatalogImageOwnership).toHaveBeenCalled();
      expect(insertValues).toHaveBeenCalledWith(expect.objectContaining({
        id: productId,
        imageStorageKey: imageKey,
      }));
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

    it("preserves existing image references when an edit omits image fields", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      const existing = {
        ...CATALOG_ROW,
        imageStorageKey: "/objects/catalog/product/primary",
        extraImageKeys: JSON.stringify(["/objects/catalog/product/extra"]),
      };
      setupDbForUserAndExistingRow("jaioee11@gmail.com", existing);
      const updateSet = setupDbForUpdate();

      const res = await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send(VALID_BODY);

      expect(res.status).toBe(200);
      expect(updateSet).toHaveBeenCalledWith(expect.objectContaining({
        imageStorageKey: existing.imageStorageKey,
        extraImageKeys: existing.extraImageKeys,
      }));
    });

    it("clears image references only when null and an empty extra-image list are explicit", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      const existing = {
        ...CATALOG_ROW,
        imageStorageKey: "/objects/catalog/product/primary",
        extraImageKeys: JSON.stringify(["/objects/catalog/product/extra"]),
      };
      setupDbForUserAndExistingRow("jaioee11@gmail.com", existing);
      const updateSet = setupDbForUpdate();

      const res = await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, imageStorageKey: null, extraImageStorageKeys: [] });

      expect(res.status).toBe(200);
      expect(updateSet).toHaveBeenCalledWith(expect.objectContaining({
        imageStorageKey: null,
        extraImageKeys: "[]",
      }));
    });

    it("rejects an unverified reference image without mutating the row", async () => {
      mockVerifyToken.mockReturnValue({ sub: "admin-user" });
      setupDbForUserAndExistingRow("jaioee11@gmail.com");
      mockInspectCatalogImages.mockResolvedValue({
        imageUrl: null,
        extraImageUrls: [],
        imageVerification: {
          status: "failed",
          eligibleForRedesign: false,
          errors: ["The reference image could not be verified"],
        },
      });
      const updateSet = setupDbForUpdate();

      const res = await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, imageStorageKey: "/objects/catalog/product/bad-reference" });

      expect(res.status).toBe(422);
      expect(res.body.imageErrors).toContain("The reference image could not be verified");
      expect(updateSet).not.toHaveBeenCalled();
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
    mockInspectCatalogImages.mockReset().mockResolvedValue({
      imageUrl: "https://storage.example.com/img.jpg",
      extraImageUrls: [],
      imageVerification: { status: "verified", eligibleForRedesign: true, errors: [] },
    });
    mockVerifyUploadedCatalogImage.mockReset().mockResolvedValue({
      format: "jpeg",
      width: 1200,
      height: 900,
    });
    mockUploadCatalogImage.mockReset();
    mockValidateCatalogImageOwnership.mockReset();
  });

  // --- DELETE ---

  describe("DELETE /catalog/:id — storage cleanup", () => {
    it("retains the primary imageStorageKey when the item is removed", async () => {
      const row = { ...CATALOG_ROW, imageStorageKey: "/objects/uploads/primary-key" };
      setupDbForUser("jaioee11@gmail.com");
      mockDbDelete.mockReturnValue({
        where: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([row]) }),
      });

      await request(app).delete("/catalog/cat-1").set(AUTH_HEADER);

      expect(mockDeleteObjectEntity).not.toHaveBeenCalled();
    });

    it("retains all extraImageKeys when the item is removed", async () => {
      const row = {
        ...CATALOG_ROW,
        extraImageKeys: JSON.stringify(["/objects/uploads/extra-1", "/objects/uploads/extra-2"]),
      };
      setupDbForUser("jaioee11@gmail.com");
      mockDbDelete.mockReturnValue({
        where: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([row]) }),
      });

      await request(app).delete("/catalog/cat-1").set(AUTH_HEADER);

      expect(mockDeleteObjectEntity).not.toHaveBeenCalled();
    });

    it("retains both the primary key and all extra keys when the item is removed", async () => {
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

      expect(mockDeleteObjectEntity).not.toHaveBeenCalled();
    });

    it("retains a shared object key when deleting its catalog row", async () => {
      const sharedKey = "/objects/catalog/shared-owner/shared-object";
      const row = {
        ...CATALOG_ROW,
        imageStorageKey: sharedKey,
        extraImageKeys: JSON.stringify([sharedKey]),
      };
      setupDbForUser("jaioee11@gmail.com");
      const returning = vi.fn().mockResolvedValue([row]);
      mockDbDelete.mockReturnValue({ where: vi.fn().mockReturnValue({ returning }) });

      const res = await request(app).delete("/catalog/cat-1").set(AUTH_HEADER);

      expect(res.status).toBe(200);
      expect(returning).toHaveBeenCalled();
      expect(mockDeleteObjectEntity).not.toHaveBeenCalled();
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

    it("retains an extra key that was removed from the item", async () => {
      const existing = {
        ...CATALOG_ROW,
        extraImageKeys: JSON.stringify(["/objects/uploads/kept", "/objects/uploads/removed"]),
      };
      setupDbForUserAndExistingRow("jaioee11@gmail.com", existing);
      setupUpdate();

      // New body keeps only one extra key. Physical objects are not eagerly collected.
      const res = await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, extraImageStorageKeys: ["/objects/uploads/kept"] });

      expect(res.status).toBe(200);
      expect(mockDeleteObjectEntity).not.toHaveBeenCalled();
      expect(mockDeleteObjectEntity).not.toHaveBeenCalledWith("/objects/uploads/kept");
    });

    it("retains the old primary image when it is replaced", async () => {
      const existing = { ...CATALOG_ROW, imageStorageKey: "/objects/uploads/old-primary" };
      setupDbForUserAndExistingRow("jaioee11@gmail.com", existing);
      setupUpdate();

      const res = await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, imageStorageKey: "/objects/uploads/new-primary" });

      expect(res.status).toBe(200);
      expect(mockDeleteObjectEntity).not.toHaveBeenCalled();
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

    it("returns 409 when the photo snapshot changed concurrently and retains all objects", async () => {
      const existing = {
        ...CATALOG_ROW,
        imageStorageKey: "/objects/catalog/cat-1/primary",
        extraImageKeys: JSON.stringify(["/objects/catalog/cat-1/extra"]),
        externalImageUrl: "https://example.com/old.jpg",
        externalImageUrls: JSON.stringify(["https://example.com/old-extra.jpg"]),
      };
      setupDbForUserAndExistingRow("jaioee11@gmail.com", existing);
      const returning = vi.fn().mockResolvedValue([]);
      const updateWhere = vi.fn().mockReturnValue({ returning });
      const updateSet = vi.fn().mockReturnValue({ where: updateWhere });
      mockDbUpdate.mockReturnValue({ set: updateSet });

      const res = await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send({ ...VALID_BODY, imageStorageKey: null, extraImageStorageKeys: [] });

      expect(res.status).toBe(409);
      expect(updateWhere).toHaveBeenCalledTimes(1);
      const condition = updateWhere.mock.calls[0][0] as {
        kind: string;
        conditions: Array<{ kind?: string; values?: unknown[] } | string>;
      };
      expect(condition.kind).toBe("and");
      expect(condition.conditions[0]).toBe(existing.id);
      expect(condition.conditions.slice(1).map((entry) => (entry as { values: unknown[] }).values[1]))
        .toEqual([
          existing.imageStorageKey,
          existing.extraImageKeys,
          existing.externalImageUrl,
          existing.externalImageUrls,
        ]);
      expect(mockDeleteObjectEntity).not.toHaveBeenCalled();
    });

    it("returns 503 on update failure while preserving the old photos and deleting nothing", async () => {
      const existing = {
        ...CATALOG_ROW,
        imageStorageKey: "/objects/catalog/cat-1/primary",
        extraImageKeys: JSON.stringify(["/objects/catalog/cat-1/extra"]),
        externalImageUrl: "https://example.com/old.jpg",
        externalImageUrls: JSON.stringify(["https://example.com/old-extra.jpg"]),
      };
      setupDbForUserAndExistingRow("jaioee11@gmail.com", existing);
      const updateSet = vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockRejectedValue(new Error("database unavailable")),
        }),
      });
      mockDbUpdate.mockReturnValue({ set: updateSet });

      const res = await request(app)
        .put("/catalog/cat-1")
        .set(AUTH_HEADER)
        .send(VALID_BODY);

      expect(res.status).toBe(503);
      expect(updateSet).toHaveBeenCalledWith(expect.objectContaining({
        imageStorageKey: existing.imageStorageKey,
        extraImageKeys: existing.extraImageKeys,
        externalImageUrl: existing.externalImageUrl,
        externalImageUrls: existing.externalImageUrls,
      }));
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

describe("catalogImageVersionCondition", () => {
  it("compares all image snapshot columns against the fetched row", () => {
    const existing = {
      ...CATALOG_ROW,
      imageStorageKey: "/objects/catalog/cat-1/primary",
      extraImageKeys: JSON.stringify(["/objects/catalog/cat-1/extra"]),
      externalImageUrl: "https://example.com/old.jpg",
      externalImageUrls: JSON.stringify(["https://example.com/old-extra.jpg"]),
    };

    const condition = catalogImageVersionCondition(existing) as unknown as {
      kind: string;
      conditions: Array<{ kind?: string; values?: unknown[] } | string>;
    };

    expect(condition.kind).toBe("and");
    expect(condition.conditions[0]).toBe(existing.id);
    expect(condition.conditions.slice(1).map((entry) => (entry as { values: unknown[] }).values[1]))
      .toEqual([
        existing.imageStorageKey,
        existing.extraImageKeys,
        existing.externalImageUrl,
        existing.externalImageUrls,
      ]);
  });
});

// ---------------------------------------------------------------------------
// Catalog image upload workflow
// ---------------------------------------------------------------------------

describe("GET /catalog — image verification details", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    mockDbSelect.mockReset();
    mockInspectCatalogImages.mockReset();
  });

  it("retains every extra image key and aligns unavailable URLs with null verification errors", async () => {
    const row = {
      ...CATALOG_ROW,
      imageStorageKey: "/objects/catalog/legacy-primary",
      extraImageKeys: JSON.stringify([
        "/objects/catalog/legacy-extra-1",
        "/objects/catalog/legacy-extra-2",
      ]),
    };
    mockDbSelect.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          orderBy: vi.fn().mockResolvedValue([row]),
        }),
      }),
    });
    mockInspectCatalogImages.mockResolvedValue({
      imageUrl: null,
      extraImageUrls: ["https://storage.example.com/extra-1.jpg", null],
      imageVerification: {
        status: "failed",
        eligibleForRedesign: false,
        errors: ["The second reference image could not be verified"],
      },
    });

    const res = await request(app).get("/catalog");

    expect(res.status).toBe(200);
    expect(res.body[0].extraImageStorageKeys).toEqual([
      "/objects/catalog/legacy-extra-1",
      "/objects/catalog/legacy-extra-2",
    ]);
    expect(res.body[0].extraImageUrls).toEqual([
      "https://storage.example.com/extra-1.jpg",
      null,
    ]);
    expect(res.body[0].imageVerification).toEqual({
      status: "failed",
      eligibleForRedesign: false,
      errors: ["The second reference image could not be verified"],
    });
  });
});

describe("POST /catalog/images/upload", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    mockVerifyToken.mockReset();
    mockDbSelect.mockReset();
    mockDbInsert.mockReset();
    mockDbUpdate.mockReset();
    mockDbDelete.mockReset();
    mockDeleteObjectEntity.mockReset().mockResolvedValue(undefined);
    mockInspectCatalogImages.mockReset().mockResolvedValue({
      imageUrl: "https://storage.example.com/img.jpg",
      extraImageUrls: [],
      imageVerification: { status: "verified", eligibleForRedesign: true, errors: [] },
    });
    mockVerifyUploadedCatalogImage.mockReset().mockResolvedValue({
      format: "jpeg",
      width: 1200,
      height: 900,
    });
    mockUploadCatalogImage.mockReset();
    mockValidateCatalogImageOwnership.mockReset();
  });

  function setupAdmin() {
    mockVerifyToken.mockReturnValue({ sub: "admin-user" });
    setupDbForUser("jaioee11@gmail.com");
  }

  it("requires an authenticated catalog admin", async () => {
    const unauthenticated = await request(app)
      .post("/catalog/images/upload")
      .attach("file", Buffer.from("not an image"), { filename: "chair.jpg", contentType: "image/jpeg" });
    expect(unauthenticated.status).toBe(401);

    mockVerifyToken.mockReturnValue({ sub: "user-outsider" });
    setupDbForUser("outsider@example.com");
    const forbidden = await request(app)
      .post("/catalog/images/upload")
      .set(AUTH_HEADER)
      .attach("file", Buffer.from("not an image"), { filename: "chair.jpg", contentType: "image/jpeg" });
    expect(forbidden.status).toBe(403);
    expect(mockVerifyUploadedCatalogImage).not.toHaveBeenCalled();
    expect(mockUploadCatalogImage).not.toHaveBeenCalled();
  });

  it("rejects an invalid image before storage or database writes", async () => {
    setupAdmin();
    const bytes = Buffer.from("invalid image bytes");
    mockVerifyUploadedCatalogImage.mockRejectedValue(new Error("Unsupported or invalid image"));

    const res = await request(app)
      .post("/catalog/images/upload")
      .set(AUTH_HEADER)
      .attach("file", bytes, { filename: "broken.jpg", contentType: "image/jpeg" });

    expect(res.status).toBe(422);
    expect(mockVerifyUploadedCatalogImage).toHaveBeenCalled();
    expect(mockUploadCatalogImage).not.toHaveBeenCalled();
    expect(mockDbInsert).not.toHaveBeenCalled();
  });

  it("uploads a valid image under its supplied product UUID without source-generation tokens", async () => {
    setupAdmin();
    const productId = "3e2f7a35-591c-47aa-94df-9cc86017fb5c";
    const bytes = Buffer.from("valid image bytes");
    const storageKey = `/objects/catalog/${productId}/b7a7cb93-7d30-49a0-a145-78fd09133166`;
    const previewUrl = "https://storage.example.com/catalog-preview.jpg";
    mockUploadCatalogImage.mockResolvedValue({
      storageKey,
      previewUrl,
      productId,
      verified: true,
    });

    const res = await request(app)
      .post("/catalog/images/upload")
      .set(AUTH_HEADER)
      .field("productId", productId)
      .attach("file", bytes, { filename: "chair.jpg", contentType: "image/jpeg" });

    expect(res.status).toBe(200);
    expect(mockVerifyUploadedCatalogImage).toHaveBeenCalledWith(expect.any(Buffer));
    expect(mockUploadCatalogImage).toHaveBeenCalledWith(expect.any(Buffer), productId);
    expect(mockUploadCatalogImage.mock.calls[0]).toHaveLength(2);
    expect(mockDbInsert).not.toHaveBeenCalled();
    expect(res.body).toEqual({ storageKey, previewUrl, productId, verified: true });
  });

  it("returns 422 when the image storage helper fails", async () => {
    setupAdmin();
    mockUploadCatalogImage.mockRejectedValue(
      Object.assign(new Error("Image upload could not be verified"), {
        status: 422,
        imageErrors: ["The image could not be verified"],
      }),
    );

    const res = await request(app)
      .post("/catalog/images/upload")
      .set(AUTH_HEADER)
      .attach("file", Buffer.from("valid image bytes"), {
        filename: "chair.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(422);
    expect(mockUploadCatalogImage).toHaveBeenCalledTimes(1);
    expect(mockDbInsert).not.toHaveBeenCalled();
  });
});
