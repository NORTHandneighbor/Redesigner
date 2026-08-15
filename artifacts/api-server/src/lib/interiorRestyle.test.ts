/**
 * Unit tests for buildRestylePrompt — the FLUX Kontext prompt builder.
 *
 * Verifies:
 *  - When catalog items are supplied, the prompt contains the catalog-only
 *    enforcement instruction ("do not add, invent, or substitute").
 *  - When catalog items are supplied, the generic style-furnishings fallback
 *    text is NOT used as the furnishing instruction.
 *  - When no catalog items are supplied, the generic style furnishings text IS
 *    used (so the test confirms the catalog path is distinct).
 */
import { describe, it, expect } from "vitest";
import {
  buildRestylePrompt,
  describeCatalogItems,
  type CatalogPromptItem,
} from "./interiorRestyle.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCatalogItem(name: string): CatalogPromptItem {
  return {
    name,
    category: "sofa",
    widthIn: 80,
    depthIn: 34,
    heightIn: 32,
    notes: null,
  };
}

// ---------------------------------------------------------------------------
// describeCatalogItems
// ---------------------------------------------------------------------------

describe("describeCatalogItems", () => {
  it("returns empty string for an empty list", () => {
    expect(describeCatalogItems([])).toBe("");
  });

  it("includes item name and dimensions", () => {
    const text = describeCatalogItems([makeCatalogItem("The Grand Sofa")]);
    expect(text).toContain("The Grand Sofa");
    expect(text).toContain('80"W');
  });

  it("caps at 6 items regardless of input length", () => {
    const items = Array.from({ length: 10 }, (_, i) => makeCatalogItem(`Item${i}`));
    const text = describeCatalogItems(items);
    // Items 7-10 should not appear (0-indexed 6-9)
    expect(text).not.toContain("Item6");
    expect(text).not.toContain("Item9");
  });
});

// ---------------------------------------------------------------------------
// buildRestylePrompt — catalog-only enforcement
// ---------------------------------------------------------------------------

describe("buildRestylePrompt — catalog items present", () => {
  const items = [makeCatalogItem("Lumbar Armchair"), makeCatalogItem("Oak Coffee Table")];

  it("prompt contains the catalog-only enforcement instruction", () => {
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    expect(prompt).toContain("do not add, invent, or substitute");
  });

  it("prompt contains 'ONLY the products listed above'", () => {
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    expect(prompt).toContain("ONLY the products listed above");
  });

  it("prompt references the actual catalog item names", () => {
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    expect(prompt).toContain("Lumbar Armchair");
    expect(prompt).toContain("Oak Coffee Table");
  });

  it("prompt does NOT use the generic style-furnishings fallback when catalog items exist", () => {
    // When catalog items are supplied, the route must not fall back to the
    // generic invented-furniture style description ("warm minimalist japandi"
    // furnishings text).  The catalog block replaces it entirely.
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    // The fallback branch produces "Replace the furniture … with warm-minimal
    // interior design style pieces: …"; the catalog branch must not include that.
    expect(prompt).not.toMatch(/Replace the furniture.*with.*interior design style pieces/i);
  });

  it("prompt still includes the architecture-preservation clause", () => {
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    // Whether loaded from Room_Rules.md or the fallback, an architecture clause
    // should always be present.
    expect(prompt).toMatch(/preserv|exact camera|walls|ceiling/i);
  });

  it("prompt includes photorealism / style-notes section", () => {
    const prompt = buildRestylePrompt("warm-minimal", "living-room", undefined, items);
    expect(prompt).toContain("photorealistic");
  });
});

describe("buildRestylePrompt — empty catalog list (generic fallback)", () => {
  it("uses the generic style furnishings text when no catalog items are provided", () => {
    const prompt = buildRestylePrompt("coastal", "living-room", undefined, []);
    // Generic furnishings path — should mention the style by name
    expect(prompt).toMatch(/coastal/i);
    // And the catalog enforcement text should be absent
    expect(prompt).not.toContain("ONLY the products listed above");
  });
});

describe("buildRestylePrompt — room dimensions", () => {
  it("includes dimension text when dimensions are supplied", () => {
    const prompt = buildRestylePrompt(
      "modern",
      "living-room",
      { widthFt: 14, lengthFt: 20, ceilingHeightFt: 9 },
      [makeCatalogItem("Side Chair")],
    );
    expect(prompt).toContain("14");
    expect(prompt).toContain("20");
    expect(prompt).toContain("9-foot");
  });

  it("omits dimension text when no dimensions are supplied", () => {
    const prompt = buildRestylePrompt("modern", "living-room", undefined, [
      makeCatalogItem("Side Chair"),
    ]);
    expect(prompt).not.toContain("The room measures");
  });
});
