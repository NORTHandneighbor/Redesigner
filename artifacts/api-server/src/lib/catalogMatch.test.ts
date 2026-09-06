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
import { matchCatalogItems, CatalogUnavailableError } from "./catalogMatch.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRow(overrides: {
  designDirections?: string[];
  roomTypes?: string[];
  styles?: string[];
  name?: string;
  category?: string;
  widthIn?: number | null;
  depthIn?: number | null;
  heightIn?: number | null;
  imageStorageKey?: string | null;
  externalImageUrl?: string | null;
}) {
  return {
    id: "1",
    name: overrides.name ?? "Test Item",
    category: overrides.category ?? "sofa",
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
    externalImageUrls: "[]",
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

  it("maps DB rows to CatalogPromptItem shape", async () => {
    const row = makeRow({ name: "Sofa" });
    mockOrderBy.mockResolvedValue([row]);

    const [item] = await matchCatalogItems("living-room");
    expect(item).toMatchObject({
      name: "Sofa",
      category: "sofa",
      widthIn: 80,
      depthIn: 34,
      heightIn: 32,
    });
  });
});
