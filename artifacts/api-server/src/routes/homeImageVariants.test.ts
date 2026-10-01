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
const mockAnalyzeSourceRoom = vi.hoisted(() => vi.fn());
const mockApplyRedesignWatermark = vi.hoisted(() => vi.fn(async (buffer: Buffer) => buffer));
const mockCallInteriorDesign = vi.hoisted(() => vi.fn());
const mockAnalyzeRoomLayout = vi.hoisted(() => vi.fn());
const mockPlanCatalogSnapshotWithRecovery = vi.hoisted(() => vi.fn());
const mockRecordGeneratedImageProducts = vi.hoisted(() => vi.fn());
const mockVerifyProductPresence = vi.hoisted(() => vi.fn());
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

vi.mock("../lib/roomLayoutPlan.js", () => {
  class RoomLayoutPlanningError extends Error {
    userMessage: string;
    constructor(message: string, userMessage = message) {
      super(message);
      this.userMessage = userMessage;
    }
  }
  return {
    analyzeRoomLayout: mockAnalyzeRoomLayout,
    planCatalogSnapshotWithRecovery: mockPlanCatalogSnapshotWithRecovery,
    describeRoomLayout: vi.fn(() => "AUTHORITATIVE ROOM PLACEMENT CONTRACT"),
    placementInstruction: vi.fn(() => "AUTHORITATIVE PRODUCT PLACEMENT"),
    RoomLayoutPlanningError,
  };
});

vi.mock("../lib/generatedImageProducts.js", () => ({
  recordGeneratedImageProducts: mockRecordGeneratedImageProducts,
}));
vi.mock("../lib/productPresenceVerification.js", () => ({
  verifyProductPresence: mockVerifyProductPresence,
}));

// Mock auth — returns an authenticated user with id "user-1".
vi.mock("../lib/auth.js", () => ({
  verifyToken: vi.fn().mockReturnValue({ sub: "user-1" }),
}));

// Mock DB — getOwnedParent does a select; restyle variant creation does an insert.
const mockDbSelect = vi.hoisted(() => vi.fn());
const mockDbInsert = vi.hoisted(() => vi.fn());

const mockDbUpdate = vi.hoisted(() => vi.fn());

vi.mock("@workspace/db", () => {
  const homeImagesTable = { id: "id", ownerId: "ownerId" };
  const homeImageVariantsTable = { id: "id", storageKey: "storageKey", reviewStatus: "reviewStatus" };

  return {
    db: {
      select: mockDbSelect,
      insert: mockDbInsert,
      update: mockDbUpdate,
    },
    homeImagesTable,
    homeImageVariantsTable,
    restyleJobsTable: { id: "jobId", requestKey: "requestKey" },
    renderReviewsTable: { storageKey: "storageKey", reviewStatus: "reviewStatus" },
    usersTable: {},
    catalogItems: {},
    REVIEW_STATUSES: ["pending", "approved", "rejected"],
    REDESIGN_PIPELINE_VERSIONS: ["v1", "v2", "v2-fresh"],
  };
});

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((_col: unknown, val: unknown) => val),
  desc: vi.fn(),
  inArray: vi.fn((_col: unknown, vals: unknown) => vals),
}));

const mockStartDesignDirectorV2Job = vi.hoisted(() => vi.fn());
vi.mock("../lib/designDirectorV2.js", () => ({
  startDesignDirectorV2Job: mockStartDesignDirectorV2Job,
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

// Mock the shared GPT Image 2 pipeline — avoid real provider calls.
vi.mock("../lib/interiorRestyle.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/interiorRestyle.js")>();
  return {
    ...original,
    callInteriorDesign: mockCallInteriorDesign,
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
  reviewStatus: "pending",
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
  id: "catalog-chair",
  name: "Lumbar Chair",
  category: "chair",
  widthIn: 26,
  depthIn: 28,
  heightIn: 34,
  notes: null,
};

const VALIDATED_LAYOUT = {
  version: 2 as const,
  label: "ESTIMATED LAYOUT" as const,
  verifiedFit: false,
  placements: [{
    productId: "catalog-chair",
    productName: "Lumbar Chair",
    requiredCategory: "seating",
    referenceImageIndex: null,
    preserveExactProductIdentity: true as const,
    intendedZone: "primary seating zone",
    zoneId: "seating-zone",
    surface: "floor" as const,
    wallId: null,
    orientation: "front-facing" as const,
    x: 0.2,
    y: 0.3,
    width: 0.2,
    depth: 0.2,
    widthIn: 26,
    depthIn: 28,
    heightIn: 34,
    frontClearanceIn: 24,
    sideClearanceIn: 12,
    mainWalkwayIn: 36,
    reason: "Supports the room's seating function.",
    clearanceChecks: {
      front: { requiredIn: 12, plannedIn: 24, passes: true as const },
      side: { requiredIn: 0, plannedIn: 12, passes: true as const },
      mainWalkway: { requiredIn: 30, plannedIn: 36, passes: true as const },
      boundarySafe: true as const,
      overlapFree: true as const,
      obstructionFree: true as const,
    },
  }],
  omittedProducts: [{ productId: "omitted-decor", productName: "Decor", reason: "Too many products" }],
  validationNotes: [],
  roomSummary: {
    floorAreaSqFt: 120,
    boundaryDescription: "Rectangular room",
    approximateWidthFt: 10,
    approximateDepthFt: 12,
    dimensionSource: "vision-estimate" as const,
    dimensionsConfidence: 0.7,
    walls: [{ id: "back-wall", label: "back wall", plane: "back" as const, x: 0, y: 0.95, width: 1, depth: 0.05 }],
    doors: [],
    windows: [],
    closetsBuiltIns: [],
    usableWallSegments: [],
    circulationZones: [{ id: "walkway", label: "main walkway", reason: "Entry path", x: 0.4, y: 0, width: 0.2, depth: 1 }],
    noPlacementZones: [],
    focalWall: { wallId: "back-wall", reason: "Primary sightline" },
    recommendedFurnitureZones: [{ id: "seating-zone", label: "primary seating zone", reason: "Main function", x: 0.1, y: 0.2, width: 0.4, depth: 0.4 }],
    features: [],
  },
};

describe("POST /home-images/:id/variants", () => {
  it.each(["restyle", "manual", "any-client-defined-value"])(
    "rejects a caller-supplied %s variant that has no durable review record",
    async (kind) => {
    const app = buildApp();
    const resultSets = [[{ authVersion: 0 }], [PARENT_IMAGE], [], []];
    let call = 0;
    mockDbSelect.mockImplementation(() => ({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockImplementation(() => Promise.resolve(resultSets[call++] ?? [])),
        }),
      }),
    }));

    const res = await request(app)
      .post("/home-images/img-1/variants")
      .set(AUTH_HEADER)
      .send({ storageKey: "/objects/uploads/unreviewed.png", kind });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/secure redesign service/i);
    },
  );
});

describe("POST /home-images/:id/restyle", () => {
  it.each([
    { roomType: "unknown-room" },
    { styleId: "unknown-style" },
    { styleLabel: "Unknown Style Label" },
  ])("rejects invalid metadata before queuing a fresh job: %j", async (invalid) => {
    process.env.REDESIGN_PIPELINE_VERSION = "v2-fresh";
    const app = buildApp();
    const response = await request(app)
      .post("/home-images/parent-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", ...invalid });
    expect(response.status).toBe(400);
    expect(mockAnalyzeSourceRoom).not.toHaveBeenCalled();
    expect(mockCallInteriorDesign).not.toHaveBeenCalled();
  });
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    process.env.REDESIGN_PIPELINE_VERSION = "v1";
    mockMatchCatalogItems.mockReset();
    mockAnalyzeSourceRoom.mockReset();
    mockAnalyzeSourceRoom.mockResolvedValue(null);
    mockDbSelect.mockReset();
    mockDbInsert.mockReset();
    mockAnalyzeRoomLayout.mockReset();
    mockPlanCatalogSnapshotWithRecovery.mockReset();
    mockCallInteriorDesign.mockReset();
    mockRecordGeneratedImageProducts.mockReset();
    mockVerifyProductPresence.mockReset();
    mockAnalyzeRoomLayout.mockResolvedValue(VALIDATED_LAYOUT);
    mockPlanCatalogSnapshotWithRecovery.mockImplementation(async (_url, _roomType, snapshot) => ({
      layoutPlan: VALIDATED_LAYOUT,
      products: snapshot.requirements.flatMap((requirement: { alternatives: unknown[] }) => requirement.alternatives).slice(0, 1),
      attempts: [],
    }));
    mockCallInteriorDesign.mockResolvedValue({ buffer: Buffer.from("fake-jpeg"), graded: true });
    mockRecordGeneratedImageProducts.mockResolvedValue(undefined);
    mockVerifyProductPresence.mockImplementation(async (_image, products) => ({
      outcome: "verified",
      findings: [],
      verifiedItems: products,
    }));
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
    expect(mockAnalyzeSourceRoom).not.toHaveBeenCalled();
  });

  it("returns 400 for an unknown styleLabel — no generic fallback allowed", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleLabel: "Completely Made Up Style" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unknown style/i);
    expect(mockAnalyzeSourceRoom).not.toHaveBeenCalled();
  });

  it("accepts a missing style and uses the rules-led path", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", roomType: "living-room" });
    expect(res.status).toBe(201);
    expect(mockMatchCatalogItems).toHaveBeenCalledWith(
      "living-room", "earthy-modern", 24, expect.anything(),
    );
    expect(mockAnalyzeSourceRoom).toHaveBeenCalledWith(
      "https://storage.example.com/photo.jpg",
      "/objects/uploads/source.jpg",
      "living-room",
      expect.anything(),
    );
    expect(mockAnalyzeSourceRoom.mock.invocationCallOrder[0])
      .toBeLessThan(mockMatchCatalogItems.mock.invocationCallOrder[0]);
  });

  it("returns 400 for an unknown roomType", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal", roomType: "penthouse" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unknown roomtype/i);
  });

  it("returns 409 when no room-compatible products are found", async () => {
    mockMatchCatalogItems.mockResolvedValue([]);
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/no compatible products found/i);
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

  it("passes the validated layout to generation and records only placed catalog products", async () => {
    const placed = { ...CATALOG_ITEM, id: "placed-chair" };
    const omitted = { ...CATALOG_ITEM, id: "omitted-chair", name: "Omitted Chair" };
    mockMatchCatalogItems.mockResolvedValue([placed, omitted]);
    const plan = {
      ...VALIDATED_LAYOUT,
      placements: [{
        ...VALIDATED_LAYOUT.placements[0],
        productId: placed.id,
        productName: placed.name,
      }],
      omittedProducts: [{ productId: omitted.id, productName: omitted.name, reason: "No valid wall segment" }],
    };
    mockPlanCatalogSnapshotWithRecovery.mockResolvedValue({
      layoutPlan: plan,
      products: [placed],
      attempts: [],
    });
    const recordSpy = vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([VARIANT_RECORD]) });
    mockDbInsert.mockReturnValue({ values: recordSpy });

    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal", roomType: "living-room" });

    expect(res.status).toBe(201);
    expect(mockPlanCatalogSnapshotWithRecovery).toHaveBeenCalledWith(
      "https://storage.example.com/photo.jpg", "living-room",
      expect.objectContaining({
        requirements: expect.arrayContaining([expect.objectContaining({
          alternatives: expect.arrayContaining([expect.objectContaining({ id: placed.id })]),
        })]),
      }), undefined, expect.anything(), undefined, null,
    );
    expect(mockCallInteriorDesign).toHaveBeenCalledWith(
      "https://storage.example.com/photo.jpg", expect.any(String), expect.anything(),
      expect.objectContaining({
        layoutPlan: plan,
        products: expect.arrayContaining([expect.objectContaining({ id: placed.id })]),
      }),
    );
    expect(mockCallInteriorDesign.mock.calls[0]?.[3]?.products).toEqual([
      expect.objectContaining({ id: placed.id, shoppable: true }),
      ...Array(2).fill(expect.objectContaining({ isPlaceholder: true, shoppable: false })),
    ]);
    expect(mockRecordGeneratedImageProducts).toHaveBeenCalledWith(
      "/objects/generated/restyle.jpg",
      [expect.objectContaining({ id: placed.id })],
      expect.arrayContaining([
        expect.objectContaining({ id: placed.id, requiredCategory: "seating" }),
        expect.objectContaining({ isPlaceholder: true }),
      ]),
      {},
    );
  });

  it("records only verifier-approved catalog IDs", async () => {
    mockVerifyProductPresence.mockResolvedValue({
      outcome: "verified",
      findings: [],
      verifiedItems: [{ ...CATALOG_ITEM, id: "catalog-chair" }],
    });
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal" });

    expect(res.status).toBe(201);
    expect(mockRecordGeneratedImageProducts).toHaveBeenCalledWith(
      "/objects/generated/restyle.jpg",
      [expect.objectContaining({ id: "catalog-chair" })],
      expect.arrayContaining([
        expect.objectContaining({ id: "catalog-chair", requiredCategory: "seating" }),
      ]),
      {},
    );
  });

  it("generates a Play Room from one valid rug and keeps fillers out of Shop the Look", async () => {
    const rug = {
      id: "play-rug",
      name: "Washable Play Rug",
      category: "area rug",
      widthIn: 60,
      depthIn: 84,
      heightIn: 0.25,
      notes: null,
    };
    mockMatchCatalogItems.mockResolvedValue([rug]);
    mockPlanCatalogSnapshotWithRecovery.mockResolvedValue({
      layoutPlan: {
        ...VALIDATED_LAYOUT,
        placements: [{
          ...VALIDATED_LAYOUT.placements[0],
          productId: rug.id,
          productName: rug.name,
          requiredCategory: "area-rug",
          widthIn: rug.widthIn,
          depthIn: rug.depthIn,
          heightIn: rug.heightIn,
        }],
        omittedProducts: [],
      },
      products: [{ ...rug, requiredCategory: "area-rug", shoppable: true }],
      attempts: [],
    });

    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal", roomType: "play-room" });

    expect(res.status).toBe(201);
    const generatedProducts = mockCallInteriorDesign.mock.calls[0]?.[3]?.products;
    expect(generatedProducts.filter((item: { isPlaceholder?: boolean }) => !item.isPlaceholder))
      .toEqual([expect.objectContaining({ id: rug.id, requiredCategory: "area-rug" })]);
    expect(generatedProducts.filter((item: { isPlaceholder?: boolean }) => item.isPlaceholder))
      .toHaveLength(2);
    expect(mockRecordGeneratedImageProducts).toHaveBeenCalledWith(
      "/objects/generated/restyle.jpg",
      [expect.objectContaining({ id: rug.id })],
      expect.arrayContaining([
        expect.objectContaining({ id: rug.id, requiredCategory: "area-rug" }),
        expect.objectContaining({ isPlaceholder: true }),
      ]),
      {},
    );
  });

  it("returns 400 for an unknown moodId", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal", moodId: "neon-disco" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/moodId must be one of/i);
  });

  it("accepts a valid moodId", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal", moodId: "moody-cozy" });
    expect(res.status).toBe(201);
  });

  it("inserts completed AI renders with reviewStatus 'approved'", async () => {
    const valuesSpy = vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([VARIANT_RECORD]),
    });
    mockDbInsert.mockReturnValue({ values: valuesSpy });
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal" });
    expect(res.status).toBe(201);
    expect(valuesSpy).toHaveBeenCalledWith(expect.objectContaining({ reviewStatus: "approved" }));
  });

  it("attaches a shopToken to a completed render", async () => {
    const res = await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal" });
    expect(res.status).toBe(201);
    expect(res.body.shopToken).toBe("mock-shop-token");
  });

  it("records gradingStatus='graded' on the review row when callInteriorDesign reports graded=true", async () => {
    // The render_reviews insert is the first db.insert call in the restyle path.
    const reviewValuesSpy = vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([VARIANT_RECORD]) });
    let insertCallIndex = 0;
    mockDbInsert.mockImplementation(() => {
      insertCallIndex++;
      if (insertCallIndex === 1) return { values: reviewValuesSpy }; // render_reviews insert
      return { values: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([VARIANT_RECORD]) }) };
    });
    await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal" });
    expect(reviewValuesSpy).toHaveBeenCalledWith(expect.objectContaining({ gradingStatus: "graded" }));
  });

  it("records gradingStatus='ungraded' on the review row when callInteriorDesign reports graded=false", async () => {
    mockCallInteriorDesign.mockResolvedValueOnce({ buffer: Buffer.from("fake-jpeg"), graded: false });
    const reviewValuesSpy = vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([VARIANT_RECORD]) });
    let insertCallIndex = 0;
    mockDbInsert.mockImplementation(() => {
      insertCallIndex++;
      if (insertCallIndex === 1) return { values: reviewValuesSpy };
      return { values: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([VARIANT_RECORD]) }) };
    });
    await request(app)
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send({ imageKey: "concept1", styleId: "warm-minimal" });
    expect(reviewValuesSpy).toHaveBeenCalledWith(expect.objectContaining({ gradingStatus: "ungraded" }));
  });
});

describe("authenticated V2 restyle intent idempotency", () => {
  const body = {
    imageKey: "concept-1",
    roomType: "bedroom",
    styleId: "earthy-modern",
    moodId: "warm-collected",
    dimensions: { widthFt: 12, lengthFt: 14 },
    label: "Primary",
  };

  beforeEach(() => {
    vi.stubEnv("REDESIGN_PIPELINE_VERSION", "v2");
    vi.clearAllMocks();
  });

  it("returns the same queued job for duplicate same-intent posts", async () => {
    const job = {
      id: "job-1", requestKey: "stable", accessToken: "cap",
      status: "queued", progress: "Preparing", sourceStorageKey: PARENT_IMAGE.storageKey,
    };
    const rows = [[{ authVersion: 0 }], [PARENT_IMAGE], [], [{ authVersion: 0 }], [PARENT_IMAGE], [job]];
    let call = 0;
    mockDbSelect.mockImplementation(() => ({
      from: () => ({ where: () => ({ limit: () => Promise.resolve(rows[call++] ?? []) }) }),
    }));
    const values = vi.fn().mockReturnValue({ returning: () => Promise.resolve([job]) });
    mockDbInsert.mockReturnValue({ values });
    const app = buildApp();
    const first = await request(app).post("/home-images/img-1/restyle").set(AUTH_HEADER).send(body);
    const second = await request(app).post("/home-images/img-1/restyle").set(AUTH_HEADER).send(body);
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect(second.body).toMatchObject({ jobId: "job-1", jobToken: "cap" });
    expect(mockDbInsert).toHaveBeenCalledTimes(1);
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ pipelineVersion: "v2-fresh" }));
    expect(mockStartDesignDirectorV2Job).toHaveBeenCalledWith("job-1", expect.anything());
  });

  it("queues a fresh V2 mobile job without request-time catalog or model calls", async () => {
    delete process.env.REDESIGN_PIPELINE_VERSION;
    const job = {
      id: "fresh-mobile-job", requestKey: "fresh-key", accessToken: "fresh-cap",
      status: "queued", progress: "Preparing", sourceStorageKey: PARENT_IMAGE.storageKey,
      pipelineVersion: "v2-fresh",
    };
    const rows = [[{ authVersion: 0 }], [PARENT_IMAGE], []];
    let call = 0;
    mockDbSelect.mockImplementation(() => ({
      from: () => ({ where: () => ({ limit: () => Promise.resolve(rows[call++] ?? []) }) }),
    }));
    const values = vi.fn().mockReturnValue({ returning: () => Promise.resolve([job]) });
    mockDbInsert.mockReturnValue({ values });

    const response = await request(buildApp())
      .post("/home-images/img-1/restyle")
      .set(AUTH_HEADER)
      .send(body);

    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({
      jobId: job.id,
      pipelineVersion: "v2-fresh",
      parentId: "img-1",
    });
    expect(typeof response.body.jobToken).toBe("string");
    expect(values).toHaveBeenCalledWith(expect.objectContaining({
      pipelineVersion: "v2-fresh",
      requestKey: expect.any(String),
      sourceStorageKey: PARENT_IMAGE.storageKey,
      products: [],
      prompt: "V2_PENDING",
    }));
    expect(mockMatchCatalogItems).not.toHaveBeenCalled();
    expect(mockAnalyzeSourceRoom).not.toHaveBeenCalled();
    expect(mockAnalyzeRoomLayout).not.toHaveBeenCalled();
    expect(mockPlanCatalogSnapshotWithRecovery).not.toHaveBeenCalled();
    expect(mockCallInteriorDesign).not.toHaveBeenCalled();
    expect(mockStartDesignDirectorV2Job).toHaveBeenCalledWith(job.id, expect.anything());
  });

  it("persists v2-fresh identity when the former v2 environment value creates a mobile job", async () => {
    process.env.REDESIGN_PIPELINE_VERSION = "v2";
    const job = {
      id: "configured-mobile-job", requestKey: "configured-key", accessToken: "configured-cap",
      status: "queued", progress: "Preparing", sourceStorageKey: PARENT_IMAGE.storageKey,
      pipelineVersion: "v2-fresh",
    };
    const rows = [[{ authVersion: 0 }], [PARENT_IMAGE], []];
    let call = 0;
    mockDbSelect.mockImplementation(() => ({
      from: () => ({ where: () => ({ limit: () => Promise.resolve(rows[call++] ?? []) }) }),
    }));
    const values = vi.fn().mockReturnValue({ returning: () => Promise.resolve([job]) });
    mockDbInsert.mockReturnValue({ values });
    const response = await request(buildApp())
      .post("/home-images/img-1/restyle").set(AUTH_HEADER).send(body);

    expect(response.status).toBe(202);
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ pipelineVersion: "v2-fresh", products: [] }));
    expect(mockMatchCatalogItems).not.toHaveBeenCalled();
    expect(mockStartDesignDirectorV2Job).toHaveBeenCalledWith(job.id, expect.anything());
  });

  it("changes the derived request key when dimensions change", async () => {
    const inserted: unknown[] = [];
    let selectCall = 0;
    mockDbSelect.mockImplementation(() => ({
      from: () => ({ where: () => ({
        limit: () => {
          const phase = selectCall++ % 3;
          return Promise.resolve(phase === 0 ? [{ authVersion: 0 }] : phase === 1 ? [PARENT_IMAGE] : []);
        },
      }) }),
    }));
    mockDbInsert.mockImplementation(() => ({
      values: (value: unknown) => {
        inserted.push(value);
        return { returning: () => Promise.resolve([{
          id: `job-${inserted.length}`, accessToken: "cap", status: "queued", progress: "Preparing",
        }]) };
      },
    }));
    const app = buildApp();
    await request(app).post("/home-images/img-1/restyle").set(AUTH_HEADER).send(body);
    await request(app).post("/home-images/img-1/restyle").set(AUTH_HEADER)
      .send({ ...body, dimensions: { widthFt: 13, lengthFt: 14 } });
    expect((inserted[0] as { requestKey: string }).requestKey)
      .not.toBe((inserted[1] as { requestKey: string }).requestKey);
  });

  it("creates one deterministic retry after failure and reuses it while running", async () => {
    const failed = {
      id: "failed-job", requestKey: "base-key", accessToken: "old",
      status: "failed", progress: "Failed", sourceStorageKey: PARENT_IMAGE.storageKey,
    };
    const running = {
      id: "retry-job", requestKey: "retry-key", accessToken: "retry-cap",
      status: "running", progress: "Rendering", sourceStorageKey: PARENT_IMAGE.storageKey,
    };
    const rows = [
      [{ authVersion: 0 }], [PARENT_IMAGE], [failed], [],
      [{ authVersion: 0 }], [PARENT_IMAGE], [failed], [running],
    ];
    let call = 0;
    mockDbSelect.mockImplementation(() => ({
      from: () => ({ where: () => ({ limit: () => Promise.resolve(rows[call++] ?? []) }) }),
    }));
    mockDbInsert.mockReturnValue({
      values: () => ({ returning: () => Promise.resolve([running]) }),
    });
    const app = buildApp();
    const retry = await request(app).post("/home-images/img-1/restyle").set(AUTH_HEADER).send(body);
    const repeat = await request(app).post("/home-images/img-1/restyle").set(AUTH_HEADER).send(body);
    expect(retry.body.jobId).toBe("retry-job");
    expect(repeat.body).toMatchObject({ jobId: "retry-job", jobToken: "retry-cap" });
    expect(mockDbInsert).toHaveBeenCalledTimes(1);
  });
});

describe("V2 catalog warnings on mobile materialization and variant fetch", () => {
  const warning = {
    productId: "catalog-chair",
    productName: "Lumbar Chair",
    reason: "Product reference was unavailable",
    stage: "rendering",
  };

  function queueSelectResults(results: unknown[][]) {
    let call = 0;
    mockDbSelect.mockImplementation(() => {
      const result = results[call++] ?? [];
      const whereResult = {
        limit: () => Promise.resolve(result),
        orderBy: () => Promise.resolve(result),
        then: (resolve: (value: unknown) => void, reject: (error: unknown) => void) =>
          Promise.resolve(result).then(resolve, reject),
      };
      return { from: () => ({ where: () => whereResult }) };
    });
  }

  beforeEach(() => {
    process.env.REDESIGN_PIPELINE_VERSION = "v2-fresh";
    mockDbSelect.mockReset();
    mockDbInsert.mockReset();
  });

  it("returns catalog warnings when a completed mobile job is materialized", async () => {
    const job = {
      id: "completed-job",
      pipelineVersion: "v2-fresh",
      accessToken: "job-capability",
      status: "completed",
      sourceStorageKey: PARENT_IMAGE.storageKey,
      outputStorageKey: "/objects/generated/mobile.jpg",
      candidateSnapshot: { catalogReferenceWarnings: [warning] },
    };
    queueSelectResults([[{ authVersion: 0 }], [PARENT_IMAGE], [job], []]);
    mockDbInsert.mockReturnValue({
      values: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([VARIANT_RECORD]) }),
    });

    const response = await request(buildApp())
      .post("/home-images/img-1/restyle-materialize")
      .set(AUTH_HEADER)
      .send({ jobId: job.id, jobToken: job.accessToken });

    expect(response.status).toBe(201);
    expect(response.body.catalogWarnings).toEqual([warning]);
  });

  it("returns catalog warnings when fetching mobile variants", async () => {
    const job = {
      outputStorageKey: VARIANT_RECORD.storageKey,
      candidateSnapshot: { catalogReferenceWarnings: [warning] },
    };
    queueSelectResults([[{ authVersion: 0 }], [PARENT_IMAGE], [VARIANT_RECORD], [job]]);

    const response = await request(buildApp())
      .get("/home-images/img-1/variants")
      .set(AUTH_HEADER);

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
    expect(response.body[0]).toMatchObject({
      id: VARIANT_RECORD.id,
      catalogWarnings: [warning],
    });
  });
});

describe("POST /home-images/:id/variants — storage key reuse guard", () => {
  let app: ReturnType<typeof buildApp>;

  /** Queue select results after the credential-version lookup. */
  function queueSelects(results: unknown[][]) {
    let call = 0;
    const allResults = [[{ authVersion: 0 }], ...results];
    mockDbSelect.mockImplementation(() => ({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockImplementation(() => Promise.resolve(allResults[call++] ?? [])),
        }),
      }),
    }));
  }

  beforeEach(() => {
    app = buildApp();
    mockDbSelect.mockReset();
    mockDbInsert.mockReset();
    mockDbInsert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ ...VARIANT_RECORD, reviewStatus: "approved" }]),
      }),
    });
  });

  it("returns 409 when the storageKey already belongs to another variant", async () => {
    queueSelects([[PARENT_IMAGE], [{ id: "var-existing" }]]);
    const res = await request(app)
      .post("/home-images/img-1/variants")
      .set(AUTH_HEADER)
      .send({ storageKey: "/objects/generated/restyle.jpg", kind: "restyle" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already exists/i);
  });

  it("creates the variant when the storageKey is unused", async () => {
    queueSelects([[PARENT_IMAGE], [], [{ reviewStatus: "approved" }]]);
    const res = await request(app)
      .post("/home-images/img-1/variants")
      .set(AUTH_HEADER)
      .send({ storageKey: "mock/variants/img-1/concept1", kind: "restyle" });
    expect(res.status).toBe(201);
  });

  it("allows the owner to recreate a variant with historical pending metadata", async () => {
    queueSelects([[PARENT_IMAGE], [], [{ reviewStatus: "pending" }]]);
    const res = await request(app)
      .post("/home-images/img-1/variants")
      .set(AUTH_HEADER)
      .send({ storageKey: "/objects/generated/restyle.jpg", kind: "restyle" });
    expect(res.status).toBe(201);
  });

  it("allows the owner to recreate a variant with historical rejected metadata", async () => {
    queueSelects([[PARENT_IMAGE], [], [{ reviewStatus: "rejected" }]]);
    const res = await request(app)
      .post("/home-images/img-1/variants")
      .set(AUTH_HEADER)
      .send({ storageKey: "/objects/generated/restyle.jpg", kind: "restyle" });
    expect(res.status).toBe(201);
  });

  it("allows recreation when the review record is approved", async () => {
    queueSelects([[PARENT_IMAGE], [], [{ reviewStatus: "approved" }]]);
    const res = await request(app)
      .post("/home-images/img-1/variants")
      .set(AUTH_HEADER)
      .send({ storageKey: "/objects/generated/restyle.jpg", kind: "restyle" });
    expect(res.status).toBe(201);
  });
});

describe("PATCH /variants/:variantId/review", () => {
  let app: ReturnType<typeof buildApp>;

  /** Configure db.select() (admin email lookup) and db.update() (status write). */
  function setupReview(email: string, updated: unknown[] = [{ ...VARIANT_RECORD, reviewStatus: "approved" }]) {
    mockDbSelect.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([{ email }]),
        }),
      }),
    });
    mockDbUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue(updated),
        }),
      }),
    });
  }

  beforeEach(() => {
    app = buildApp();
    mockDbSelect.mockReset();
    mockDbUpdate.mockReset();
    mockDbInsert.mockReset();
    // Durable render-review sync (upsert) after the variant status update.
    mockDbInsert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        onConflictDoUpdate: vi.fn().mockResolvedValue(undefined),
      }),
    });
  });

  it("returns 401 without auth", async () => {
    const res = await request(app)
      .patch("/variants/var-1/review")
      .send({ status: "approved" });
    expect(res.status).toBe(401);
  });

  it("returns 403 for a non-admin user", async () => {
    setupReview("random-user@example.com");
    const res = await request(app)
      .patch("/variants/var-1/review")
      .set(AUTH_HEADER)
      .send({ status: "approved" });
    expect(res.status).toBe(403);
  });

  it("returns 400 for an invalid status", async () => {
    setupReview("jaioee11@gmail.com");
    const res = await request(app)
      .patch("/variants/var-1/review")
      .set(AUTH_HEADER)
      .send({ status: "maybe" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/status must be one of/i);
  });

  it("lets an admin approve a variant — approved renders get a shopToken", async () => {
    setupReview("jaioee11@gmail.com");
    const res = await request(app)
      .patch("/variants/var-1/review")
      .set(AUTH_HEADER)
      .send({ status: "approved" });
    expect(res.status).toBe(200);
    expect(res.body.reviewStatus).toBe("approved");
    expect(res.body.shopToken).toBe("mock-shop-token");
  });

  it("returns 404 for a missing variant", async () => {
    setupReview("jaioee11@gmail.com", []);
    const res = await request(app)
      .patch("/variants/var-1/review")
      .set(AUTH_HEADER)
      .send({ status: "rejected" });
    expect(res.status).toBe(404);
  });
});
