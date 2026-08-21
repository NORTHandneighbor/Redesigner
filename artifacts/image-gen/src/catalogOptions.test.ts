import { describe, expect, it } from "vitest";
import { CATEGORIES, matchesRoomFilter } from "./catalogOptions";

describe("catalog room filters", () => {
  it("shows unrestricted products for every selected room", () => {
    expect(matchesRoomFilter([], "living-room")).toBe(true);
    expect(matchesRoomFilter(undefined, "kitchen")).toBe(true);
  });

  it("only shows room-tagged products for their selected rooms", () => {
    expect(matchesRoomFilter(["living-room", "home-office"], "living-room")).toBe(true);
    expect(matchesRoomFilter(["living-room", "home-office"], "bedroom")).toBe(false);
  });
});

describe("catalog categories", () => {
  it("includes the newly supported furniture and decor categories", () => {
    expect(CATEGORIES.map((category) => category.id)).toEqual(
      expect.arrayContaining([
        "chandelier",
        "mirror",
        "wall-art",
        "table-art",
        "dresser",
        "bedside-tables",
      ]),
    );
  });
});