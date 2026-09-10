import { describe, expect, it } from "vitest";
import type {
  CatalogPromptItem,
  CatalogRequirementSpec,
} from "./interiorRestyle.js";
import { buildFurnishingCandidateSnapshot, planRoomFurnishings } from "./interiorRestyle.js";
import {
  inferProductVisualAttributes,
  isEarthyModernEligible,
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

const tableRole: CatalogRequirementSpec = {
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

  it("maps specific generated office phrases to canonical catalog roles", () => {
    const chairRole: CatalogRequirementSpec = {
      id: "desk-chair",
      label: "Primary work chair",
      priority: 1,
      matchTerms: ["upholstered task chair", "executive office chair"],
    };
    const storageRole: CatalogRequirementSpec = {
      id: "desk-storage",
      label: "Compact storage or file support",
      priority: 1,
      matchTerms: ["lateral file cabinet", "narrow credenza"],
    };
    const taskLightRole: CatalogRequirementSpec = {
      id: "task-light",
      label: "Desk or ambient task lamp",
      priority: 1,
      matchTerms: ["adjustable desk lamp", "small table lamp"],
    };
    const floorLightRole: CatalogRequirementSpec = {
      id: "floor-light",
      label: "Small floor lamp",
      priority: 2,
      matchTerms: ["slim floor lamp"],
    };

    expect(requirementMatches(
      item("chair", "Arlo Recliner", { category: "chair" }),
      chairRole,
    )).toBe(true);
    expect(requirementMatches(
      item("storage", "Cameron Cubby & Cabinet", { category: "storage" }),
      storageRole,
    )).toBe(true);
    expect(requirementMatches(
      item("lamp", "Ceramic Lamp Base", { category: "lamp" }),
      taskLightRole,
    )).toBe(true);
    expect(requirementMatches(
      item("chandelier", "Black Farmhouse Chandelier", { category: "lamp" }),
      taskLightRole,
    )).toBe(false);
    expect(requirementMatches(
      item("table-lamp", "Ceramic Lamp Base", { category: "lamp" }),
      floorLightRole,
    )).toBe(false);
    expect(requirementMatches(
      item("curtain", "Light-filtering voile curtain", { category: "decor" }),
      taskLightRole,
    )).toBe(false);
    expect(requirementMatches(
      item("shade", "Burlap tapered lamp shade", { category: "lamp" }),
      chairRole,
    )).toBe(false);
    expect(requirementMatches(
      item("easel", "French Country Easel", { category: "decor" }),
      {
        id: "artwork",
        label: "Artwork",
        priority: 2,
        matchTerms: ["framed art", "print", "canvas"],
      },
    )).toBe(false);
  });

  it("ranks a coherent item ahead of a recently added but clashing item", () => {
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
      notes: "Recently added to the catalog",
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

  it("stops casting at maxPieces and makes every unfilled role an id-less non-shoppable filler", () => {
    const constrainedProgram: RoomProgram = {
      ...program,
      maxPieces: 3,
      roles: [
        { id: "seating", label: "seating", priority: 1, rationale: "anchor", matchTerms: ["sofa"], materialBrief: "linen", placementIntent: "wall" },
        { id: "table", label: "table", priority: 1, rationale: "surface", matchTerms: ["table"], materialBrief: "walnut", placementIntent: "center" },
        { id: "lighting", label: "lighting", priority: 2, rationale: "light", matchTerms: ["lamp"], materialBrief: "bronze", placementIntent: "corner" },
        { id: "rug", label: "rug", priority: 2, rationale: "ground", matchTerms: ["rug"], materialBrief: "wool", placementIntent: "center" },
      ],
    };
    const cast = planRoomFurnishings("living-room", [
      item("sofa", "Walnut Sofa", { category: "sofa" }),
      item("table", "Walnut Table"),
    ], { widthFt: 12, lengthFt: 14 }, constrainedProgram);

    expect(cast.items).toHaveLength(3);
    expect(cast.items.map((entry) => entry.requiredCategory)).toEqual(["seating", "table", "lighting"]);
    const fillers = cast.items.filter((entry) => entry.isPlaceholder);
    expect(fillers).toHaveLength(1);
    expect(fillers[0]).toMatchObject({ requiredCategory: "lighting", shoppable: false });
    expect(fillers.every((entry) => entry.id === undefined)).toBe(true);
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

  it("strongly prefers fully measured major furniture over a photo-backed unmeasured alternative", () => {
    const deskRole: CatalogRequirementSpec = {
      id: "desk",
      label: "work desk",
      priority: 1,
      matchTerms: ["desk"],
    };
    const measured = item("measured", "Walnut writing desk", {
      category: "desk",
      widthIn: 54,
      depthIn: 28,
      heightIn: 30,
      imageUrls: [],
    });
    const unmeasured = item("unmeasured", "Walnut writing desk", {
      category: "desk",
      widthIn: null,
      depthIn: null,
      heightIn: null,
      imageUrls: ["https://catalog.test/desk.jpg"],
    });

    expect(rankCatalogCandidatesForRole(deskRole, [unmeasured, measured], [], program)
      .map((entry) => entry.id)).toEqual(["measured", "unmeasured"]);
  });

  it("keeps dimensionless small decor eligible and prefers its useful product photo", () => {
    const decorRole: CatalogRequirementSpec = {
      id: "wall-decor",
      label: "small decorative object",
      priority: 2,
      matchTerms: ["decor"],
    };
    const photographed = item("photo", "Walnut decorative object", {
      category: "decor",
      widthIn: null,
      depthIn: null,
      heightIn: null,
      imageUrls: ["https://catalog.test/decor.jpg"],
    });
    const measuredWithoutPhoto = item("measured", "Walnut decorative object", {
      category: "decor",
      widthIn: 8,
      depthIn: 5,
      heightIn: 10,
      imageUrls: [],
    });

    expect(rankCatalogCandidatesForRole(
      decorRole,
      [measuredWithoutPhoto, photographed],
      [],
      program,
    ).map((entry) => entry.id)).toEqual(["photo", "measured"]);
  });

  it("ignores legacy style and direction tags, then uses ID as deterministic tie-break", () => {
    const exact = item("z-exact", "Walnut table");
    const mismatch = item("a-mismatch", "Walnut table", {
      styles: ["coastal"],
    });
    expect(rankCatalogCandidatesForRole(tableRole, [mismatch, exact], [], program)[0].id)
      .toBe("a-mismatch");

    const b = item("b", "Walnut table");
    const a = item("a", "Walnut table");
    expect(rankCatalogCandidatesForRole(tableRole, [b, a], [], program).map((entry) => entry.id))
      .toEqual(["a", "b"]);
  });

  it("requires Earthy Modern visual eligibility instead of merely ranking incompatible products", () => {
    expect(isEarthyModernEligible(item("warm", "Matte walnut table"))).toBe(true);
    expect(isEarthyModernEligible(item("lacquer", "White lacquer storage", { category: "storage" }))).toBe(false);
    expect(isEarthyModernEligible(item("gloss", "Polished chrome glass table"))).toBe(false);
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

  it("casts additive office opportunities without replacing the existing desk or task chair", () => {
    const officeProgram: RoomProgram = {
      ...program,
      maxPieces: 4,
      roles: [
        {
          id: "desk", label: "Work desk", priority: 1, rationale: "already functional",
          matchTerms: ["desk"], materialBrief: "warm oak", placementIntent: "keep workstation",
          roleIntent: "preserve_existing_function",
        },
        {
          id: "task-chair", label: "Task chair", priority: 1, rationale: "already functional",
          matchTerms: ["task chair"], materialBrief: "linen", placementIntent: "keep at desk",
          roleIntent: "preserve_existing_function",
        },
        {
          id: "background-anchor", label: "Shallow console", priority: 2,
          rationale: "add a secondary background anchor", matchTerms: ["console", "foyer table"],
          materialBrief: "warm oak", placementIntent: "against the background wall",
          roleIntent: "catalog_opportunity", targetFootprintIn: { maxWidth: 84, maxDepth: 20 },
        },
      ],
    };
    const everett = item("everett", "Everett Long Wood Foyer Table", {
      category: "table", widthIn: 71, depthIn: 16, heightIn: 32,
    });
    const plan = planRoomFurnishings(
      "home-office",
      [everett, item("replacement-desk", "Walnut writing desk", { category: "desk" })],
      { widthFt: 12, lengthFt: 10, ceilingHeightFt: 10 },
      officeProgram,
    );
    expect(plan.requirements.map((role) => role.id)).toEqual(["background-anchor"]);
    expect(plan.rolesSkippedBecauseFunctionExists?.map((role) => role.roleId))
      .toEqual(["desk", "task-chair"]);
    expect(plan.items.filter((entry) => !entry.isPlaceholder).map((entry) => entry.id))
      .toEqual(["everett"]);
  });

  it("falls back to a legitimate office opportunity when every planner role preserves function", () => {
    const preservationOnly: RoomProgram = {
      ...program,
      roles: [
        {
          id: "desk", label: "Desk", priority: 1, rationale: "existing desk",
          matchTerms: ["desk"], materialBrief: "warm oak", placementIntent: "keep",
          roleIntent: "preserve_existing_function",
        },
        {
          id: "task-chair", label: "Task chair", priority: 1, rationale: "existing chair",
          matchTerms: ["task chair"], materialBrief: "linen", placementIntent: "keep",
          roleIntent: "preserve_existing_function",
        },
        {
          id: "task-light", label: "Desk lamp", priority: 1, rationale: "existing lamp",
          matchTerms: ["desk lamp"], materialBrief: "bronze", placementIntent: "keep",
          roleIntent: "preserve_existing_function",
        },
      ],
    };
    const snapshot = buildFurnishingCandidateSnapshot("home-office", [
      item("everett", "Everett Long Wood Foyer Table", {
        category: "table", widthIn: 71, depthIn: 16, heightIn: 32,
      }),
    ], { widthFt: 12, lengthFt: 10, ceilingHeightFt: 10 }, preservationOnly);
    expect(snapshot.roleSelectionDiagnostics?.rolesSentToCatalogMatching)
      .toContain("background-anchor");
    expect(snapshot.initialProductIds).toEqual(["everett"]);
  });

  it("replaces unmatched living-room roles with viable catalog opportunities", () => {
    const unmatchedLivingProgram: RoomProgram = {
      ...program,
      styleId: "modern",
      maxPieces: 4,
      roles: [
        {
          id: "preserve-sectional-sofa",
          label: "Preserve Sectional Sofa",
          priority: 1,
          rationale: "Retain useful seating.",
          matchTerms: [],
          materialBrief: "retain",
          placementIntent: "retain",
          roleIntent: "preserve_existing_function",
        },
        {
          id: "add-accent-chair",
          label: "Accent chair",
          priority: 2,
          rationale: "Add seating.",
          matchTerms: ["accent chair"],
          materialBrief: "linen",
          placementIntent: "opposite sectional",
          roleIntent: "catalog_opportunity",
          targetFootprintIn: { maxWidth: 30, maxDepth: 30 },
        },
      ],
    };
    const snapshot = buildFurnishingCandidateSnapshot("living-room", [
      item("coffee", "Warm Oak Coffee Table", {
        category: "coffee table", widthIn: 44, depthIn: 24,
      }),
      item("curtains", "Flax Linen Curtain Panels", {
        category: "curtains", widthIn: null, depthIn: null, heightIn: null,
      }),
      item("lamp", "Ceramic Table Lamp", {
        category: "lamp", widthIn: 14, depthIn: 14, heightIn: 24,
      }),
      item("sofa", "Replacement Sofa", {
        category: "sofa", widthIn: 80, depthIn: 36,
      }),
    ], undefined, unmatchedLivingProgram);

    expect(snapshot.roleSelectionDiagnostics?.rolesSentToCatalogMatching)
      .toEqual(expect.arrayContaining(["coffee-table", "lighting", "window-treatment"]));
    expect(snapshot.initialProductIds)
      .toEqual(expect.arrayContaining(["curtains", "lamp"]));
    expect(snapshot.initialProductIds).not.toContain("sofa");
  });

  it("records every rejection reason when a catalog role has zero matches", () => {
    const noMatchProgram: RoomProgram = {
      ...program,
      roles: [{
        id: "background-anchor", label: "Shallow console", priority: 1,
        rationale: "background support", matchTerms: ["console", "foyer table"],
        materialBrief: "warm oak", placementIntent: "background wall",
        roleIntent: "catalog_opportunity", targetFootprintIn: { maxWidth: 60, maxDepth: 18 },
      }],
    };
    const snapshot = buildFurnishingCandidateSnapshot("home-office", [
      item("chair", "Task Chair", { category: "chair" }),
      item("lacquer", "White lacquer console", { widthIn: 48, depthIn: 16 }),
      item("oversized", "Walnut console", { widthIn: 80, depthIn: 24 }),
      item("unsized", "Walnut cabinet console", {
        category: "storage", widthIn: null, depthIn: null, heightIn: null,
      }),
    ], { widthFt: 12, lengthFt: 10, ceilingHeightFt: 10 }, noMatchProgram);
    const diagnostic = snapshot.castingDiagnostics?.find((entry) =>
      entry.roleId === "background-anchor");
    expect(diagnostic?.selectedProductId).toBeNull();
    expect(diagnostic?.candidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        productId: "chair",
        rejectionReasons: expect.arrayContaining(["role_or_qualifier_mismatch"]),
      }),
      expect.objectContaining({
        productId: "lacquer",
        rejectionReasons: expect.arrayContaining(["earthy_modern_style_ineligible"]),
      }),
      expect.objectContaining({
        productId: "oversized",
        rejectionReasons: expect.arrayContaining([
          "exceeds_target_footprint:80x24in>84x20in",
        ]),
      }),
      expect.objectContaining({
        productId: "unsized",
        rejectionReasons: expect.arrayContaining([
          "missing_dimensions_for_target_footprint",
        ]),
      }),
    ]));
  });
});