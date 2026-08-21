/**
 * Unit tests for matchCatalogItems — the catalog-only matching function.
 *
 * Verifies:
 *  - DB failure → CatalogUnavailableError (callers should 503)
 *  - Empty catalog → returns [] (callers should 409, never invent furniture)
 *  - Matching tiers: style+direction+room → direction+room → direction → room → all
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

vi.mock("drizzle-orm", () => ({ desc: vi.fn() }));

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
}) {
  return {
    id: "1",
    name: overrides.name ?? "Test Item",
    category: "sofa",
    designDirections: JSON.stringify(overrides.designDirections ?? ["warm-collected"]),
    extraImageKeys: "[]",
    roomTypes: JSON.stringify(overrides.roomTypes ?? []),
    styles: JSON.stringify(overrides.styles ?? []),
    widthIn: 80,
    depthIn: 34,
    heightIn: 32,
    notes: null,
    price: null,
    shopUrl: "https://example.com",
    imageStorageKey: null,
    externalImageUrl: null,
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

  it("tier 1: items with explicit wrong style are excluded when a style-matching item exists", async () => {
    // rightStyle matches direction + room + style exactly.
    // wrongStyle has an explicit style tag that does NOT include "warm-minimal",
    // so fitsStyle returns false at tier 1 — it must be excluded.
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

    const result = await matchCatalogItems("living-room", "warm-collected", "warm-minimal");
    const names = result.map((r) => r.name);
    expect(names).toContain("Right");
    expect(names).not.toContain("WrongStyle");
  });

  it("tier 2: falls back to direction+room when no item passes the style filter", async () => {
    // The only available item has an explicit style tag that doesn't match.
    // Tier 1 (style+direction+room) yields nothing → tier 2 (direction+room,
    // no style filter) should include it.
    const mismatchStyle = makeRow({
      name: "DirRoom",
      designDirections: ["warm-collected"],
      roomTypes: ["living-room"],
      styles: ["coastal"], // wrong style — only reachable via tier 2
    });
    mockOrderBy.mockResolvedValue([mismatchStyle]);

    const result = await matchCatalogItems("living-room", "warm-collected", "warm-minimal");
    expect(result.map((r) => r.name)).toContain("DirRoom");
  });

  it("tier 3: falls back to direction only when no room match", async () => {
    const dirItem = makeRow({
      name: "AnyRoom",
      designDirections: ["warm-collected"],
      roomTypes: ["bedroom"], // doesn't include living-room
      styles: [],
    });
    mockOrderBy.mockResolvedValue([dirItem]);

    const result = await matchCatalogItems("living-room", "warm-collected", "warm-minimal");
    // No tier-1 or tier-2 match (room mismatch), tier-3 matches direction only
    expect(result.map((r) => r.name)).toContain("AnyRoom");
  });

  it("matches an unrestricted new item in every supported direction", async () => {
    const unrestricted = makeRow({
      name: "Unrestricted",
      designDirections: ["light-timeless", "warm-collected", "moody-cozy"],
      roomTypes: ["living-room"],
      styles: [],
    });
    mockOrderBy.mockResolvedValue([unrestricted]);

    for (const direction of ["light-timeless", "warm-collected", "moody-cozy"]) {
      const result = await matchCatalogItems("living-room", direction);
      expect(result.map((r) => r.name)).toContain("Unrestricted");
    }
  });

  it("tier 4: falls back to room match when no direction match", async () => {
    const roomItem = makeRow({
      name: "RoomItem",
      designDirections: ["light-timeless"], // different direction
      roomTypes: ["living-room"],
      styles: [],
    });
    mockOrderBy.mockResolvedValue([roomItem]);

    const result = await matchCatalogItems("living-room", "warm-collected", "warm-minimal");
    // Tiers 1-3 yield nothing (direction mismatch), tier 4 falls back to room
    expect(result.map((r) => r.name)).toContain("RoomItem");
  });

  it("tier 5: returns all items when nothing else matches", async () => {
    const anyItem = makeRow({
      name: "Fallback",
      designDirections: ["moody-cozy"],
      roomTypes: ["bathroom"],
      styles: [],
    });
    mockOrderBy.mockResolvedValue([anyItem]);

    // Both room and direction mismatch with the query
    const result = await matchCatalogItems("living-room", "warm-collected", "warm-minimal");
    expect(result.map((r) => r.name)).toContain("Fallback");
  });

  it("caps results at the limit", async () => {
    const rows = Array.from({ length: 10 }, (_, i) =>
      makeRow({ name: `Item${i}` }),
    );
    mockOrderBy.mockResolvedValue(rows);

    const result = await matchCatalogItems("living-room", "warm-collected", undefined, 4);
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
