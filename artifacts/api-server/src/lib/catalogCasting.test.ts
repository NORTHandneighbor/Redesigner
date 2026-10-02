import { describe, expect, it } from "vitest";
import type {
  CatalogPromptItem,
  CatalogRequirementSpec,
} from "./interiorRestyle.js";
import { buildFurnishingCandidateSnapshot, planRoomFurnishings } from "./interiorRestyle.js";
import { selectCatalogCandidateRows } from "./catalogMatch.js";
import {
  catalogCandidateRejectionReasons,
  inferProductVisualAttributes,
  isEarthyModernEligible,
  rankCatalogCandidatesForRole,
  requirementMatches,
  scoreCatalogCandidate,
  scoreCatalogCandidateBreakdown,
  targetFootprintFitOrientation,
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
    )).toBe(false);
    expect(requirementMatches(
      item("lamp", "Ceramic Table Lamp", { category: "lamp" }),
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

  it("keeps French Country Easel out of pillow and rug roles while admitting actual catalog product types", () => {
    // The easel/id/category mirror the currently uploaded catalog example; the
    // other items model the candidate types in the reported living-room cast.
    const easel = item("ea0aff5c-b4a9-423c-bd79-15f3714021ef", "French Country Easel", {
      category: "decor",
      productSubcategory: "accent decor",
      styleTags: ["French country", "warm wood"],
      imageUrls: ["https://catalog.test/french-country-easel.jpg"],
      widthIn: 18,
      depthIn: 12,
      heightIn: 60,
    });
    const throwPillows = item("pillows", "Pair of Textured Throw Pillows", {
      category: "decor",
      productSubcategory: "throw pillows",
      imageUrls: ["https://catalog.test/throw-pillows.jpg"],
    });
    const chair = item("chair", "Walnut Frame Accent Chair", {
      category: "chair",
      imageUrls: ["https://catalog.test/accent-chair.jpg"],
      widthIn: 28,
      depthIn: 32,
    });
    const arlo = item("arlo", "Arlo Accent Chair", {
      category: "chair",
      imageUrls: ["https://catalog.test/arlo-chair.jpg"],
      widthIn: 29,
      depthIn: 38,
    });
    const sideTable = item("side-table", "Round Walnut Side Table", {
      category: "table",
      productSubcategory: "side table",
      imageUrls: ["https://catalog.test/side-table.jpg"],
      widthIn: 22,
      depthIn: 22,
    });
    const rug = item("rug", "Handwoven Wool Area Rug", {
      category: "rug",
      imageUrls: ["https://catalog.test/area-rug.jpg"],
      widthIn: 96,
      depthIn: 120,
    });
    const undimensionedTable = item("undimensioned-table", "Compact Walnut Side Table", {
      category: "table",
      productSubcategory: "side table",
      imageUrls: ["https://catalog.test/undimensioned-side-table.jpg"],
      widthIn: null,
      depthIn: null,
    });
    const requirements: CatalogRequirementSpec[] = [
      { id: "throw-pillows", label: "A pair of throw pillows", matchTerms: ["throw pillows pair", "pillows"] },
      { id: "area-rug", label: "Area rug", matchTerms: ["area rug", "rug"] },
      {
        id: "accent-chair", label: "Accent chair", matchTerms: ["accent chair", "chair"],
        targetFootprintIn: { maxWidth: 30, maxDepth: 34 },
      },
      { id: "side-table", label: "Side table", matchTerms: ["side table", "table"] },
    ];

    expect(requirementMatches(easel, requirements[0])).toBe(false);
    expect(requirementMatches(easel, requirements[1])).toBe(false);
    expect(requirementMatches(throwPillows, requirements[0])).toBe(true);
    expect(requirementMatches(chair, requirements[2])).toBe(true);
    expect(requirementMatches(sideTable, requirements[3])).toBe(true);
    expect(requirementMatches(rug, requirements[1])).toBe(true);
    expect(requirementMatches(arlo, requirements[2])).toBe(true);
    expect(catalogCandidateRejectionReasons(arlo, requirements[2])).toContain(
      "exceeds_target_footprint:29x38in>30x34in",
    );
    expect(catalogCandidateRejectionReasons(undimensionedTable, {
      ...requirements[3],
      targetFootprintIn: { maxWidth: 30, maxDepth: 30 },
    })).toContain("missing_dimensions_for_target_footprint");

    const programWithRoles: RoomProgram = {
      ...program,
      maxPieces: requirements.length,
      roles: requirements.map((role, index) => ({
        id: role.id,
        label: role.label,
        priority: (index < 2 ? 1 : 2) as 1 | 2,
        rationale: "Catalog example regression",
        matchTerms: role.matchTerms,
        materialBrief: "warm natural material",
        placementIntent: "place at the intended furnishing location",
        roleIntent: "catalog_opportunity" as const,
        ...(role.id === "side-table"
          ? { targetFootprintIn: { maxWidth: 30, maxDepth: 30 } }
          : {}),
      })),
    };
    const snapshot = buildFurnishingCandidateSnapshot(
      "living-room",
      [easel, throwPillows, chair, arlo, sideTable, undimensionedTable, rug],
      undefined,
      programWithRoles,
    );
    expect(snapshot.initialSelections?.map((selection) => selection.productId)).toEqual([
      "pillows", "rug", "chair", "side-table",
    ]);
    const pillowDiagnostic = snapshot.castingDiagnostics?.find((entry) =>
      entry.roleId === "throw-pillows");
    expect(pillowDiagnostic?.candidates?.find((candidate) =>
      candidate.productId === easel.id)?.rejectionReasons).toContain("role_or_qualifier_mismatch");
  });

  it("keeps lamp bases, shades, floor lamps, and ceiling lights in explicit compatible lighting roles", () => {
    const base = item("base", "Ceramic Lamp Base", { category: "lamp" });
    const shade = item("shade", "Burlap Tapered Shade Brown", { category: "lamp" });
    const floorLamp = item("floor", "Brass Floor Lamp", { category: "lamp" });
    const ceilingLight = item("ceiling", "Aged Brass Chandelier with Shades", { category: "chandelier" });
    const wallSconce = item("sconce", "Brass Wall Sconce", { category: "lamp" });
    const baseRole: CatalogRequirementSpec = {
      id: "lamp-base", label: "Lamp base", matchTerms: ["lamp base"],
    };
    const shadeRole: CatalogRequirementSpec = {
      id: "lamp-shade", label: "Lamp shade", matchTerms: ["lamp shade"],
    };
    const floorRole: CatalogRequirementSpec = {
      id: "floor-light", label: "Floor lamp", matchTerms: ["floor lamp", "lamp"],
    };
    const ceilingRole: CatalogRequirementSpec = {
      id: "ceiling-light", label: "Ceiling lighting", matchTerms: ["ceiling light", "pendant"],
    };
    const sconceRole: CatalogRequirementSpec = {
      id: "wall-sconce", label: "Wall sconce", matchTerms: ["sconce"],
    };

    expect(requirementMatches(base, baseRole)).toBe(true);
    expect(requirementMatches(shade, shadeRole)).toBe(true);
    expect(requirementMatches(base, shadeRole)).toBe(false);
    expect(requirementMatches(shade, baseRole)).toBe(false);
    expect(requirementMatches(floorLamp, floorRole)).toBe(true);
    expect(requirementMatches(ceilingLight, ceilingRole)).toBe(true);
    expect(requirementMatches(ceilingLight, floorRole)).toBe(false);
    expect(requirementMatches(base, ceilingRole)).toBe(false);
    expect(requirementMatches(shade, floorRole)).toBe(false);
    expect(requirementMatches(wallSconce, floorRole)).toBe(false);
    expect(requirementMatches(wallSconce, sconceRole)).toBe(true);
  });

  it("fails closed for unknown decor and unrelated furniture subtypes despite broad tags", () => {
    const rugRole: CatalogRequirementSpec = {
      id: "area_rug",
      label: "Area rug",
      matchTerms: ["rug", "runner"],
    };
    const pillowRole: CatalogRequirementSpec = {
      id: "throw-pillows",
      label: "Throw pillows",
      matchTerms: ["pillows", "textiles"],
    };
    const sideTableRole: CatalogRequirementSpec = {
      id: "side_table",
      label: "Side table",
      matchTerms: ["side table", "table"],
    };
    const chairRole: CatalogRequirementSpec = {
      id: "accent_chair",
      label: "Accent chair",
      matchTerms: ["chair", "seating"],
    };
    const vase = item("vase", "Handmade Ceramic Vase", {
      category: "decor",
      styleTags: ["area rug", "throw pillows"],
      notes: "Pairs beautifully with rugs and pillows.",
    });
    const foyerTable = item("foyer-table", "Narrow Foyer Table", {
      category: "table",
      widthIn: 36,
      depthIn: 12,
    });
    const sofa = item("sofa", "Compact Linen Sofa", {
      category: "sofa",
      widthIn: 72,
      depthIn: 34,
    });

    expect(requirementMatches(vase, rugRole)).toBe(false);
    expect(requirementMatches(vase, pillowRole)).toBe(false);
    expect(requirementMatches(foyerTable, sideTableRole)).toBe(false);
    expect(requirementMatches(sofa, chairRole)).toBe(false);
    expect(catalogCandidateRejectionReasons(
      item("oversized-generic-rug", "Wool Area Rug", {
        category: "rug",
        widthIn: 96,
        depthIn: 120,
      }),
      {
        ...rugRole,
        targetFootprintIn: { maxWidth: 90, maxDepth: 110 },
      },
    )).toContain("exceeds_target_footprint:96x120in>90x110in");
  });

  it("does not let general retrieval limits hide verified-image role alternatives", () => {
    const uploadedLivingCatalog = Array.from({ length: 33 }, (_, index) => ({
      id: `uploaded-${index}`,
      imageUrls: [`https://catalog.test/uploaded-${index}.jpg`],
    }));
    expect(selectCatalogCandidateRows(uploadedLivingCatalog, 24, true)).toHaveLength(33);
    expect(selectCatalogCandidateRows(uploadedLivingCatalog, 24, false)).toHaveLength(24);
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

  it("allows a rug to quarter-turn inside its target rectangle without rotating furniture", () => {
    const rugRole: CatalogRequirementSpec = {
      id: "area-rug",
      label: "Area rug",
      priority: 1,
      matchTerms: ["area rug", "rug"],
      targetFootprintIn: { maxWidth: 132, maxDepth: 96 },
    };
    const attributes = {
      version: 1 as const,
      dominantColor: "warm neutral",
      colorValue: "mid" as const,
      undertone: "warm" as const,
      primaryMaterial: "wool",
      formality: "tailored" as const,
      visualWeight: "medium" as const,
      finish: "matte" as const,
    };
    const loloiPolly = item("loloi-polly", "Loloi Polly Wool Area Rug", {
      category: "rug",
      productSubcategory: "area rug",
      widthIn: 95,
      depthIn: 117,
      heightIn: 0.2,
      imageUrls: ["https://catalog.test/loloi-polly-verified-reference.jpg"],
      visualAttributes: attributes,
    });
    const tooLarge = item("too-large-rug", "Loloi Polly Oversized Area Rug", {
      category: "rug",
      widthIn: 108,
      depthIn: 144,
      heightIn: 0.2,
      imageUrls: ["https://catalog.test/too-large-rug.jpg"],
      visualAttributes: attributes,
    });
    const freshRugProgram: RoomProgram = {
      ...program,
      maxPieces: 1,
      roles: [{
        id: rugRole.id,
        label: rugRole.label,
        priority: 1,
        rationale: "Ground the seating group.",
        matchTerms: rugRole.matchTerms,
        materialBrief: "warm wool",
        placementIntent: "under the seating group",
        roleIntent: "catalog_opportunity",
        targetFootprintIn: rugRole.targetFootprintIn,
      }],
    };

    expect(requirementMatches(loloiPolly, rugRole)).toBe(true);
    expect(isEarthyModernEligible(loloiPolly)).toBe(true);
    expect(targetFootprintFitOrientation(loloiPolly, rugRole)).toBe("rotated_90");
    expect(catalogCandidateRejectionReasons(loloiPolly, rugRole)).toEqual([]);
    expect(scoreCatalogCandidateBreakdown(loloiPolly, rugRole, [], program).dimensionalScore)
      .toBe(42);
    expect(targetFootprintFitOrientation(tooLarge, rugRole)).toBeUndefined();
    expect(catalogCandidateRejectionReasons(tooLarge, rugRole)).toContain(
      "exceeds_target_footprint:108x144in>132x96in",
    );

    const chairRole: CatalogRequirementSpec = {
      id: "accent-chair",
      label: "Accent chair",
      priority: 1,
      matchTerms: ["accent chair"],
      targetFootprintIn: rugRole.targetFootprintIn,
    };
    const chair = item("wide-chair", "Warm Upholstered Accent Chair", {
      category: "chair",
      widthIn: 95,
      depthIn: 117,
      heightIn: 32,
      visualAttributes: attributes,
    });
    expect(targetFootprintFitOrientation(chair, chairRole)).toBeUndefined();
    expect(catalogCandidateRejectionReasons(chair, chairRole)).toContain(
      "exceeds_target_footprint:95x117in>132x96in",
    );

    const snapshot = buildFurnishingCandidateSnapshot(
      "living-room",
      [loloiPolly, tooLarge],
      undefined,
      freshRugProgram,
      { preserveProgramRoles: true },
    );
    expect(snapshot.initialProductIds).toEqual(["loloi-polly"]);
    expect(snapshot.requirements[0]?.alternatives[0]?.imageUrls).toEqual(loloiPolly.imageUrls);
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

  it("preserves every fresh frozen RoomProgram role and fails closed when no role candidate qualifies", () => {
    const frozenProgram: RoomProgram = {
      ...program,
      maxPieces: 6,
      roles: [
        { id: "pillows", label: "Throw pillows", priority: 1, rationale: "soft layer", matchTerms: ["pillows"], materialBrief: "linen", placementIntent: "on sofa", roleIntent: "catalog_opportunity" },
        { id: "rug", label: "Area rug", priority: 1, rationale: "grounding", matchTerms: ["area rug"], materialBrief: "wool", placementIntent: "under seating", roleIntent: "catalog_opportunity", targetFootprintIn: { maxWidth: 96, maxDepth: 120 } },
        { id: "chair", label: "Accent chair", priority: 2, rationale: "seating", matchTerms: ["accent chair"], materialBrief: "wood and linen", placementIntent: "beside sofa", roleIntent: "catalog_opportunity", targetFootprintIn: { maxWidth: 32, maxDepth: 34 } },
        { id: "side-table", label: "Side table", priority: 2, rationale: "surface", matchTerms: ["side table"], materialBrief: "walnut", placementIntent: "beside chair", roleIntent: "catalog_opportunity", targetFootprintIn: { maxWidth: 24, maxDepth: 24 } },
        { id: "floor-lamp", label: "Floor lamp", priority: 2, rationale: "task light", matchTerms: ["floor lamp"], materialBrief: "aged brass", placementIntent: "beside chair", roleIntent: "catalog_opportunity" },
        { id: "wall-art", label: "Large wall art", priority: 3, rationale: "focal point", matchTerms: ["large wall art"], materialBrief: "earth colors", placementIntent: "above console", roleIntent: "catalog_opportunity" },
      ],
    };
    const easel = item("easel", "French Country Easel", {
      category: "decor",
      styleTags: ["throw pillows", "area rug", "accent chair", "side table", "floor lamp", "large wall art"],
      notes: "Decor that coordinates with pillows, rugs, chairs, tables, lighting, and art.",
      imageUrls: ["https://catalog.test/french-country-easel.jpg"],
      widthIn: 18,
      depthIn: 12,
      heightIn: 60,
    });

    const freshSnapshot = buildFurnishingCandidateSnapshot(
      "living-room",
      [easel],
      undefined,
      frozenProgram,
      { preserveProgramRoles: true },
    );
    const freshPlan = planRoomFurnishings(
      "living-room",
      [easel],
      undefined,
      frozenProgram,
      { preserveProgramRoles: true },
    );
    expect(freshSnapshot.requirements.map((requirement) => requirement.requiredCategory))
      .toEqual(frozenProgram.roles.map((role) => role.id));
    expect(freshPlan.requirements.map((requirement) => ({
      roleIntent: requirement.roleIntent,
      targetFootprintIn: requirement.targetFootprintIn ?? null,
    }))).toEqual(frozenProgram.roles.map((role) => ({
      roleIntent: role.roleIntent,
      targetFootprintIn: role.targetFootprintIn ?? null,
    })));
    expect(freshSnapshot.requirements.every((requirement) => requirement.alternatives.length === 0))
      .toBe(true);
    expect(freshSnapshot.initialProductIds).toEqual([]);
    expect(freshSnapshot.initialSelections).toEqual([]);
    expect(freshSnapshot.roleSelectionDiagnostics?.rolesSentToCatalogMatching)
      .toEqual(frozenProgram.roles.map((role) => role.id));
    expect(freshSnapshot.castingDiagnostics?.every((role) =>
      role.candidates?.some((candidate) =>
        candidate.productId === "easel" &&
        candidate.rejectionReasons.includes("role_or_qualifier_mismatch")))).toBe(true);

    const legacySnapshot = buildFurnishingCandidateSnapshot(
      "living-room",
      [easel],
      undefined,
      frozenProgram,
    );
    expect(legacySnapshot.requirements.map((requirement) => requirement.requiredCategory))
      .not.toEqual(frozenProgram.roles.map((role) => role.id));
    expect(legacySnapshot.requirements.map((requirement) => requirement.requiredCategory))
      .toEqual([
        "seating", "coffee-table", "area-rug", "lighting", "window-treatment", "storage",
      ]);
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