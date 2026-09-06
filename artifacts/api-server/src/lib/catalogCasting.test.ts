import { describe, expect, it } from "vitest";
import type {
  CatalogPromptItem,
  FurnishingRequirement,
} from "./interiorRestyle.js";
import {
  inferProductVisualAttributes,
  rankCatalogCandidatesForRole,
  requirementMatches,
  scoreCatalogCandidate,
  validateProductVisualAttributes,
} from "./catalogCasting.js";
import type { RoomProgram } from "./roomProgram.js";

const program: RoomProgram = {
  version: 1,
  styleId: "modern",
  moodId: "warm-collected",
  paletteAnchors: {
    floorTone: "light warm white oak",
    wallTreatment: "keep soft ivory",
    dominantWood: "walnut",
    metalFinish: "blackened steel",
    accentColor: "burnt sienna",
    groundingValue: "charcoal",
  },
  materialStory: ["walnut", "linen", "honed stone"],
  roles: [],
  maxPieces: 3,
  compositionNotes: "Keep circulation open.",
  excluded: [],
};

const tableRole: FurnishingRequirement = {
  id: "table",
  label: "coffee table",
  priority: 1,
  matchTerms: ["table"],
  targetFootprintIn: { maxWidth: 48, maxDepth: 28 },
};

function item(
  id: string,
  name: string,
  overrides: Partial<CatalogPromptItem> = {},
): CatalogPromptItem {
  return {
    id,
    name,
    category: "table",
    widthIn: 44,
    depthIn: 24,
    notes: "",
    styles: ["modern"],
    designDirections: ["warm-collected"],
    ...overrides,
  };
}

describe("catalog casting", () => {
  it("treats role fit as a hard highest-weight boundary", () => {
    expect(requirementMatches(item("a", "Walnut coffee table"), tableRole)).toBe(true);
    expect(requirementMatches(item("b", "Walnut floor lamp", { category: "lamp" }), tableRole)).toBe(false);
    expect(scoreCatalogCandidate(
      item("b", "Walnut floor lamp", { category: "lamp" }),
      tableRole,
      [],
      program,
    )).toBe(Number.NEGATIVE_INFINITY);
  });

  it("lets the hero selection establish coherence for later pieces", () => {
    const hero = item("hero", "Tailored walnut sofa", {
      category: "sofa",
      visualAttributes: {
        version: 1,
        dominantColor: "camel",
        colorValue: "mid",
        undertone: "warm",
        primaryMaterial: "linen",
        woodTone: "walnut",
        metalFinish: "blackened steel",
        formality: "tailored",
        visualWeight: "medium",
        finish: "matte",
      },
    });
    const coolFirst = item("a-cool", "Chrome glass table", {
      visualAttributes: {
        version: 1,
        dominantColor: "clear",
        colorValue: "light",
        undertone: "cool",
        primaryMaterial: "glass",
        metalFinish: "chrome",
        formality: "formal",
        visualWeight: "light",
        finish: "glossy",
      },
    });
    const coherentLater = item("z-warm", "Walnut stone table", {
      visualAttributes: {
        version: 1,
        dominantColor: "walnut",
        colorValue: "dark",
        undertone: "warm",
        primaryMaterial: "honed stone",
        woodTone: "walnut",
        metalFinish: "blackened steel",
        formality: "tailored",
        visualWeight: "medium",
        finish: "matte",
      },
    });

    expect(rankCatalogCandidatesForRole(
      tableRole,
      [coolFirst, coherentLater],
      [hero],
      program,
    )[0].id).toBe("z-warm");
  });

  it("penalizes products that exceed a role's target footprint", () => {
    const fitting = item("z-fit", "Walnut table");
    const oversized = item("a-large", "Walnut table", { widthIn: 80, depthIn: 42 });
    expect(rankCatalogCandidatesForRole(
      tableRole,
      [oversized, fitting],
      [],
      program,
    )[0].id).toBe("z-fit");
  });

  it("uses style and direction tags, then ID as the deterministic final tie-break", () => {
    const exact = item("z-exact", "Walnut table");
    const mismatch = item("a-mismatch", "Walnut table", {
      styles: ["coastal"],
      designDirections: ["light-timeless"],
    });
    expect(rankCatalogCandidatesForRole(tableRole, [mismatch, exact], [], program)[0].id)
      .toBe("z-exact");

    const b = item("b", "Walnut table");
    const a = item("a", "Walnut table");
    expect(rankCatalogCandidatesForRole(tableRole, [b, a], [], program).map((entry) => entry.id))
      .toEqual(["a", "b"]);
  });

  it("derives deterministic visual attributes from catalog text when vision is unavailable", () => {
    expect(inferProductVisualAttributes(item(
      "fallback",
      "Tailored walnut and brass console",
      { notes: "Matte warm wood with substantial proportions" },
    ))).toMatchObject({
      undertone: "warm",
      primaryMaterial: "walnut",
      woodTone: "walnut",
      metalFinish: "brass",
      formality: "tailored",
      visualWeight: "substantial",
      finish: "matte",
    });
  });

  it("strictly validates cached visual attributes", () => {
    expect(validateProductVisualAttributes({
      version: 1,
      dominantColor: "tobacco",
      colorValue: "mid",
      undertone: "warm",
      primaryMaterial: "leather",
      woodTone: null,
      metalFinish: null,
      formality: "tailored",
      visualWeight: "substantial",
      finish: "matte",
    })).toMatchObject({ dominantColor: "tobacco", primaryMaterial: "leather" });
    expect(() => validateProductVisualAttributes({
      version: 1,
      dominantColor: "tobacco",
      colorValue: "bright",
    })).toThrow(/colorValue/i);
  });
});