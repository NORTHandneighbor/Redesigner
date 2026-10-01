/**
 * Unit tests for matchCatalogItems — the catalog-only matching function.
 *
 * Verifies:
 *  - DB failure → CatalogUnavailableError (callers should 503)
 *  - Empty catalog → returns [] (callers should 409, never invent furniture)
 *  - Matching tiers: style+room → room-compatible fallback
 *  - designDirections never influence ranking
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// --- hoist the mutable mock so vi.mock can close over it ---
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockOrderBy = vi.hoisted(() => vi.fn() as ReturnType<typeof vi.fn<() => Promise<any[]>>>);

vi.mock("@workspace/db", () => ({
  db: {
    select: () => ({ from: () => ({ orderBy: mockOrderBy }) }),
  },
  catalogItems: {},
}));

vi.mock("drizzle-orm", () => ({ asc: vi.fn() }));

// Import after mocks are registered.
import {
  matchCatalogItems,
  CatalogUnavailableError,
  choosePrimaryReferenceImage,
  scoreCatalogImageReference,
} from "./catalogMatch.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRow(overrides: {
  id?: string;
  designDirections?: string[];
  roomTypes?: string[];
  styles?: string[];
  styleTags?: string[];
  name?: string;
  category?: string;
  productSubcategory?: string;
  referenceImagePreference?: "auto" | "primary" | "three-quarter" | "front" | "side";
  widthIn?: number | null;
  depthIn?: number | null;
  heightIn?: number | null;
  imageStorageKey?: string | null;
  externalImageUrl?: string | null;
  externalImageUrls?: string[];
}) {
  return {
    id: overrides.id ?? "1",
    name: overrides.name ?? "Test Item",
    category: overrides.category ?? "sofa",
    productSubcategory: overrides.productSubcategory ?? "sofa",
    styleTags: JSON.stringify(overrides.styleTags ?? []),
    referenceImagePreference: overrides.referenceImagePreference ?? "auto",
    designDirections: JSON.stringify(overrides.designDirections ?? ["warm-collected"]),
    extraImageKeys: "[]",
    roomTypes: JSON.stringify(overrides.roomTypes ?? []),
    styles: JSON.stringify(overrides.styles ?? []),
    widthIn: overrides.widthIn === undefined ? 80 : overrides.widthIn,
    depthIn: overrides.depthIn === undefined ? 34 : overrides.depthIn,
    heightIn: overrides.heightIn === undefined ? 32 : overrides.heightIn,
    notes: null,
    price: null,
    shopUrl: "https://example.com",
    imageStorageKey: overrides.imageStorageKey ?? null,
    externalImageUrl: overrides.externalImageUrl ?? null,
    externalImageUrls: JSON.stringify(overrides.externalImageUrls ?? []),
    visualAttributes: null,
    createdAt: new Date(),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("matchCatalogItems", () => {
  beforeEach(() => {
    mockOrderBy.mockReset();
  });

  it("throws CatalogUnavailableError when the DB query fails", async () => {
    mockOrderBy.mockRejectedValue(new Error("connection refused"));
    await expect(matchCatalogItems("living-room")).rejects.toThrow(
      CatalogUnavailableError,
    );
  });

  it("returns [] when the catalog is empty", async () => {
    mockOrderBy.mockResolvedValue([]);
    const result = await matchCatalogItems("living-room");
    expect(result).toEqual([]);
  });

  it("ranks an exact style+room match before room-compatible fallbacks", async () => {
    const rightStyle = makeRow({
      name: "Right",
      designDirections: ["warm-collected"],
      roomTypes: ["living-room"],
      styles: ["warm-minimal"],
    });
    const wrongStyle = makeRow({
      name: "WrongStyle",
      designDirections: ["warm-collected"],
      roomTypes: ["living-room"],
      styles: ["coastal"], // explicit mismatch
    });
    mockOrderBy.mockResolvedValue([rightStyle, wrongStyle]);

    const result = await matchCatalogItems("living-room", "warm-minimal");
    const names = result.map((r) => r.name);
    expect(names[0]).toBe("Right");
    expect(names).toContain("WrongStyle");
  });

  it("falls back to room-compatible products when no item matches the style", async () => {
    const mismatchStyle = makeRow({
      name: "DirRoom",
      designDirections: ["warm-collected"],
      roomTypes: ["living-room"],
      styles: ["coastal"], // wrong style — only reachable via tier 2
    });
    mockOrderBy.mockResolvedValue([mismatchStyle]);

    const result = await matchCatalogItems("living-room", "warm-minimal");
    expect(result.map((r) => r.name)).toContain("DirRoom");
  });

  it("rejects style-compatible products tagged for another room", async () => {
    const dirItem = makeRow({
      name: "AnyRoom",
      designDirections: ["warm-collected"],
      roomTypes: ["bedroom"], // doesn't include living-room
      styles: [],
    });
    mockOrderBy.mockResolvedValue([dirItem]);

    const result = await matchCatalogItems("living-room", "warm-minimal");
    expect(result).toEqual([]);
  });

  it("does not use designDirections as a required or preferred criterion", async () => {
    const unrestricted = makeRow({
      name: "Unrestricted",
      designDirections: ["light-timeless"],
      roomTypes: ["living-room"],
      styles: [],
    });
    const exactStyleDifferentDirection = makeRow({
      name: "ExactStyle",
      designDirections: ["moody-cozy"],
      roomTypes: ["living-room"],
      styles: ["warm-minimal"],
    });
    mockOrderBy.mockResolvedValue([unrestricted, exactStyleDifferentDirection]);

    const result = await matchCatalogItems("living-room", "warm-minimal");
    expect(result.map((r) => r.name)).toEqual(["ExactStyle", "Unrestricted"]);
  });

  it("keeps a room-compatible product regardless of legacy direction metadata", async () => {
    const roomItem = makeRow({
      name: "RoomItem",
      designDirections: ["light-timeless"], // different direction
      roomTypes: ["living-room"],
      styles: [],
    });
    mockOrderBy.mockResolvedValue([roomItem]);

    const result = await matchCatalogItems("living-room", "warm-minimal");
    expect(result).toHaveLength(1);
  });

  it("never widens beyond the requested room", async () => {
    const anyItem = makeRow({
      name: "Fallback",
      designDirections: ["moody-cozy"],
      roomTypes: ["bathroom"],
      styles: [],
    });
    mockOrderBy.mockResolvedValue([anyItem]);

    const result = await matchCatalogItems("living-room", "warm-minimal");
    expect(result).toEqual([]);
  });

  it("uses category, image availability, and dimensions within a style tier", async () => {
    const incomplete = makeRow({
      name: "Incomplete",
      roomTypes: ["living-room"],
      styles: ["warm-minimal"],
      category: "",
      widthIn: null,
      depthIn: null,
      heightIn: null,
    });
    const complete = makeRow({
      name: "Complete",
      roomTypes: ["living-room"],
      styles: ["warm-minimal"],
      imageStorageKey: "/objects/catalog/complete",
    });
    mockOrderBy.mockResolvedValue([incomplete, complete]);

    const result = await matchCatalogItems("living-room", "warm-minimal");
    expect(result.map((item) => item.name)).toEqual(["Complete", "Incomplete"]);
  });

  it("caps results at the limit", async () => {
    const rows = Array.from({ length: 10 }, (_, i) =>
      makeRow({ name: `Item${i}` }),
    );
    mockOrderBy.mockResolvedValue(rows);

    const result = await matchCatalogItems("living-room", undefined, 4);
    expect(result.length).toBe(4);
  });

  it("includes room-compatible products without image metadata only when requested", async () => {
    mockOrderBy.mockResolvedValue([
      makeRow({
        id: "with-image",
        name: "Image Product",
        roomTypes: ["living-room"],
        styles: ["warm-minimal"],
        externalImageUrl: "https://images.example.com/product.jpg",
      }),
      makeRow({
        id: "without-image",
        name: "No Image Product",
        roomTypes: ["living-room"],
        styles: ["warm-minimal"],
      }),
    ]);

    const legacy = await matchCatalogItems("living-room", "warm-minimal", 1);
    expect(legacy.map((item) => item.id)).toEqual(["with-image"]);
    expect(legacy[0]).not.toHaveProperty("referenceMetadataAvailable");

    const fresh = await matchCatalogItems("living-room", "warm-minimal", 1, undefined, {
      includeMissingReferenceMetadata: true,
    });
    expect(fresh.map((item) => item.id)).toEqual(["with-image", "without-image"]);
    expect(fresh).toMatchObject([
      { referenceMetadataAvailable: true, imageUrls: ["https://images.example.com/product.jpg"] },
      { referenceMetadataAvailable: false, imageUrls: [] },
    ]);
  });

  it("maps DB rows to CatalogPromptItem shape", async () => {
    const row = makeRow({
      name: "Sofa",
      productSubcategory: "apartment-sofa",
      styleTags: ["low-profile", "tailored"],
      referenceImagePreference: "three-quarter",
    });
    mockOrderBy.mockResolvedValue([row]);

    const [item] = await matchCatalogItems("living-room");
    expect(item).toMatchObject({
      name: "Sofa",
      category: "sofa",
      productSubcategory: "apartment-sofa",
      styleTags: ["low-profile", "tailored"],
      referenceImagePreference: "three-quarter",
      widthIn: 80,
      depthIn: 34,
      heightIn: 32,
    });
  });

  it("prefers isolated high-resolution three-quarter product photography", () => {
    const strong = scoreCatalogImageReference(
      "oak-chair_isolated-white-background_three-quarter_full-product_2400x1800.jpg",
      { primary: false, sourceOrder: 1 },
    );
    const weak = scoreCatalogImageReference(
      "oak-chair_lifestyle-roomscene-detail.jpg",
      { primary: true, sourceOrder: 0 },
    );
    expect(strong.score).toBeGreaterThan(weak.score);
    expect(strong.reasons).toEqual(expect.arrayContaining([
      "three-quarter view",
      "isolated product photography",
      "neutral background",
      "complete visible silhouette",
      "high-resolution source",
    ]));
  });

  it("keeps one primary reference for ordinary furniture even when extra angles exist", () => {
    const decision = choosePrimaryReferenceImage([
      { url: "primary", sourceHint: "chair_three-quarter_isolated_full-product_2000x1600.jpg", primary: true, sourceOrder: 0 },
      { url: "side", sourceHint: "chair_side_isolated_full-product_2000x1600.jpg", primary: false, sourceOrder: 1 },
    ], { category: "chair", name: "Oak Chair" });
    expect(decision?.url).toBe("primary");
    expect(decision?.secondaryUrl).toBeUndefined();
  });

  it("honors an explicit reference-angle preference over automatic primary-angle scoring", () => {
    const decision = choosePrimaryReferenceImage([
      { url: "three-quarter", sourceHint: "chair_three-quarter_isolated_full-product_2400x1800.jpg", primary: true, sourceOrder: 0 },
      { url: "front", sourceHint: "chair_front_isolated_full-product_1600x1600.jpg", primary: false, sourceOrder: 1 },
    ], {
      category: "chair",
      name: "Oak Chair",
      referenceImagePreference: "front",
    });
    expect(decision?.url).toBe("front");
  });

  it("adds a distinct strong second angle only for unusually ambiguous furniture", () => {
    const decision = choosePrimaryReferenceImage([
      { url: "primary", sourceHint: "sectional_three-quarter_isolated_full-product_2000x1600.jpg", primary: true, sourceOrder: 0 },
      { url: "side", sourceHint: "sectional_side_isolated_full-product_2000x1600.jpg", primary: false, sourceOrder: 1 },
      { url: "detail", sourceHint: "sectional_close-up_detail.jpg", primary: false, sourceOrder: 2 },
    ], { category: "sectional", name: "Modular Chaise Sectional" });
    expect(decision?.url).toBe("primary");
    expect(decision?.secondaryUrl).toBe("side");
  });

  it("freezes the selected primary-angle decision on the catalog candidate", async () => {
    const row = makeRow({
      name: "Reference Sofa",
      category: "sofa",
      externalImageUrl: "https://images.example.com/sofa-lifestyle.jpg",
      externalImageUrls: [
        "https://images.example.com/sofa_three-quarter_isolated-white-background_full-product_2400x1800.jpg",
      ],
    });
    mockOrderBy.mockResolvedValue([row]);

    const [item] = await matchCatalogItems("living-room");
    expect(item.primaryReferenceImage?.url).toContain("three-quarter");
    expect(item.imageUrls).toHaveLength(2);
  });
});
