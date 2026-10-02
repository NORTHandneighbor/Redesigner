import { describe, expect, it } from "vitest";
import type { CatalogPromptItem } from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import {
  architectureOnlyRoomAnalysis,
  buildFreshCatalogRoomProgram,
  buildFreshFitAssessment,
} from "./freshRoomPlanning.js";

const architecturalRoom: RoomAnalysis = {
  version: 1,
  observedRoomType: "living room",
  shape: "rectangular",
  proportions: "balanced",
  estimatedFloorAreaSqFt: 180,
  estimatedCeilingHeightFt: 9,
  confidence: "medium",
  fixedElements: {
    flooring: {
      material: "white oak",
      tone: "warm",
      value: "light",
      description: "light white oak",
    },
  wallFinish: { color: "taupe beige", value: "light", undertone: "warm" },
    trimAndMillwork: "simple white painted baseboards",
  builtIns: ["recessed fixed built-in cabinet and shelves on north wall"],
    permanentFeatures: ["radiator below the left window"],
  },
  naturalLight: { direction: "left window wall", strength: "bright", quality: "neutral" },
  openings: {
    windows: [{ wallId: "left-wall", normalizedX: 0.2, normalizedWidth: 0.35 }],
    doors: [{ wallId: "right-wall", normalizedX: 0.7, normalizedWidth: 0.2, swingsInto: true }],
  },
  focalWall: { wallId: "back-wall", rationale: "The existing TV is the visual focal point." },
  circulationPaths: ["Route around the sectional and media console to the door."],
  existingFurnishings: ["large sectional", "TV", "rug", "coffee table"],
  observedObjects: [
    {
      canonicalType: "radiator",
      displayLabel: "radiator",
      fixed: true,
      visuallyObserved: true,
      confidence: "high",
    },
    {
      canonicalType: "hvac_vent",
      displayLabel: "HVAC vent",
      fixed: true,
      visuallyObserved: true,
      confidence: "medium",
    },
    {
      canonicalType: "television",
      displayLabel: "large television",
      fixed: true,
      visuallyObserved: true,
      confidence: "high",
    },
    {
      canonicalType: "wall-art",
      displayLabel: "framed wall art",
      fixed: true,
      visuallyObserved: true,
      confidence: "medium",
    },
  ],
  functionCriticalItems: ["TV", "sectional"],
  constraints: ["Keep the sofa facing the television.", "Do not block the media cabinet."],
  capacity: {
    recommendedPieceCount: { min: 6, max: 8 },
    rationale: "The current arrangement comfortably holds six pieces.",
  },
};

function contaminatedAnalysis(): RoomAnalysis {
  const source = structuredClone(architecturalRoom);
  source.fixedElements.flooring.description = "oak beneath the blue rug and sectional";
  source.fixedElements.trimAndMillwork = "simple white painted baseboards behind the media console";
  source.fixedElements.builtIns = [
    "recessed fixed built-in cabinet and shelves on north wall beside TV",
  ];
  source.fixedElements.permanentFeatures = ["radiator below the left window beside the speaker"];
  source.focalWall = { wallId: "back-wall", rationale: "The wall-mounted TV must remain the focal point." };
  source.circulationPaths = ["Walk around sofa, side table, and rug to reach the entry."];
  source.existingFurnishings = ["sectional", "TV", "media console", "rug", "art", "speaker"];
  source.functionCriticalItems = ["TV", "speaker"];
  source.constraints = [
    "The television must stay centered above the media console.",
    "Keep the existing rug under the sofa.",
    "Maintain a path between the armchair and coffee table.",
  ];
  source.capacity = {
    recommendedPieceCount: { min: 6, max: 8 },
    rationale: "The sofa, TV, media console, coffee table, art, and rug all need to remain.",
  };
  source.observedObjects = [
    ...(source.observedObjects ?? []),
    {
      canonicalType: "speaker",
      displayLabel: "wall speaker",
      fixed: true,
      visuallyObserved: true,
      confidence: "high",
    },
    {
      canonicalType: "fireplace",
      displayLabel: "fireplace",
      fixed: false,
      visuallyObserved: true,
      confidence: "high",
    },
  ];
  return source;
}

const catalog: CatalogPromptItem[] = ([
  {
    id: "sofa-arlo",
    name: "Arlo Sofa",
    category: "Sofas",
    productSubcategory: "sofa",
    widthIn: 88,
    depthIn: 39,
    notes: "Natural linen upholstery; walnut legs.",
  },
  {
    id: "sofa-everett",
    name: "Everett Sectional",
    category: "Sectionals",
    productSubcategory: "sectional",
    widthIn: 110,
    depthIn: 84,
  },
  {
    id: "chair-one",
    name: "Marlow Armchair",
    category: "Chairs",
    productSubcategory: "armchair",
  },
  { id: "console-one", name: "Low Oak Console", category: "Console Tables" },
  { id: "coffee-one", name: "Round Coffee Table", category: "Coffee Tables" },
  { id: "side-one", name: "Oak End Table", category: "End Tables" },
  { id: "floor-lamp", name: "Arc Floor Lamp", category: "Floor Lamps" },
  { id: "table-lamp", name: "Ceramic Table Lamp", category: "Table Lamps" },
  { id: "lamp-base", name: "Brass Lamp Base", category: "Lamp Bases" },
]).map((item) => ({
  ...item,
  imageUrls: [`https://catalog.example.test/${item.id}.jpg`],
}));

describe("freshRoomPlanning", () => {
  it("projects only stable architecture and is invariant to stale movable evidence", () => {
    const cleanSource = structuredClone(architecturalRoom);
    const contaminated = contaminatedAnalysis();
    const cleanBefore = structuredClone(cleanSource);
    const contaminatedBefore = structuredClone(contaminated);

    const cleanProjection = architectureOnlyRoomAnalysis(cleanSource);
    const contaminatedProjection = architectureOnlyRoomAnalysis(contaminated);

    expect(cleanProjection).toEqual(contaminatedProjection);
    expect(cleanSource).toEqual(cleanBefore);
    expect(contaminated).toEqual(contaminatedBefore);
    expect(cleanProjection.existingFurnishings).toEqual([]);
    expect(cleanProjection.functionCriticalItems).toEqual([]);
    expect(cleanProjection.observedObjects?.map((object) => object.canonicalType))
      .toEqual(["radiator", "hvac-vent"]);
    expect(cleanProjection.fixedElements.wallFinish.color).toBe("taupe beige");
    expect(cleanProjection.fixedElements.builtIns).toEqual([
      "recessed fixed built-in cabinet and shelves on north wall",
    ]);
    expect(cleanProjection.focalWall.wallId).toBe("back-wall");
    expect(cleanProjection.focalWall.rationale).toMatch(/Nonbinding architectural hypothesis/);
    expect(cleanProjection.focalWall.rationale).not.toMatch(/tv|television|media/i);
    expect(cleanProjection.circulationPaths.join(" ")).not.toMatch(/sofa|sectional|rug|table/i);
    expect(cleanProjection.constraints.join(" ")).not.toMatch(/sofa|sectional|rug|tv|media|speaker/i);
    expect(cleanProjection.capacity).toEqual({
      recommendedPieceCount: { min: 1, max: 8 },
      rationale: "This is an empty-room planning cap only; usable capacity and clearances require field measurements.",
    });
  });

  it("builds the same fresh catalog program despite a stale six-role setup and keeps accessories optional", () => {
    const source = contaminatedAnalysis();
    const before = structuredClone(source);
    const cleanProgram = buildFreshCatalogRoomProgram(
      architecturalRoom, catalog, "living room", "earthy-modern", "calm",
    );
    const staleProgram = buildFreshCatalogRoomProgram(
      source, catalog, "living room", "earthy-modern", "calm",
    );

    expect(staleProgram).toEqual(cleanProgram);
    expect(source).toEqual(before);
    expect(staleProgram.maxPieces).toBe(8);
    expect(staleProgram.roles.length).toBeLessThanOrEqual(8);
    expect(staleProgram.roles.find((role) => role.id === "primary-sofa")?.matchTerms)
      .toEqual(["sofa", "Arlo Sofa", "Everett Sectional"]);
    expect(staleProgram.roles.find((role) => role.id === "supporting-chair")?.priority).toBe(2);
    expect(staleProgram.roles.find((role) => role.id === "floor-lamp")?.matchTerms)
      .toEqual(["floor-light", "Arc Floor Lamp"]);
    expect(staleProgram.roles.some((role) => role.matchTerms.includes("Brass Lamp Base"))).toBe(false);
    expect(staleProgram.roles.some((role) => role.priority === 3)).toBe(false);
    expect(staleProgram.roles.some((role) => /pillow|art|rug|curtain/i.test(role.id))).toBe(false);
    expect(staleProgram.roles.find((role) => role.id === "primary-sofa")?.materialBrief)
      .toMatch(/Arlo Sofa.*88 in × 39 in.*Everett Sectional.*110 in × 84 in.*Do not recolor/i);
    expect(staleProgram.paletteAnchors.accentColor).toMatch(/no accent color required/);
  });

  it("can use chair-only primary seating and reports measurements as advisory", () => {
    const chairOnlyProgram = buildFreshCatalogRoomProgram(
      architecturalRoom,
      [catalog[2]],
      "living room",
      "earthy-modern",
      "calm",
    );
    expect(chairOnlyProgram.roles.map((role) => [role.id, role.priority])).toEqual([
      ["primary-chair", 1],
    ]);

    const assessment = buildFreshFitAssessment(catalog.slice(0, 3), {
      widthFt: 12,
      lengthFt: 15,
    });
    expect(assessment.status).toBe("uncertain");
    expect(assessment.physicallyVerified).toBe(false);
    expect(assessment.catalogDimensionsProvenance).toBe("unknown");
    expect(assessment.catalogDimensionsRecorded).toContainEqual({
      sku: "sofa-arlo",
      name: "Arlo Sofa",
      widthIn: 88,
      depthIn: 39,
    });
    expect(assessment.measurementRequests.map((request) => request.field)).toContain(
      "openingOffsetsWidthsAndSwings",
    );
    expect(assessment.measurementRequests.map((request) => request.field)).toContain(
      "sectional:sofa-everett:configurationAndMeasuredSize",
    );
    expect(assessment.measurementRequests.some((request) =>
      request.field.includes("chair:chair-one:reclineOrSwivelClearance"))).toBe(true);

    const missingMeasurements = buildFreshFitAssessment([], undefined);
    expect(missingMeasurements.status).toBe("needs_measurements");
    expect(missingMeasurements.measurementRequests[0]?.field).toBe("roomClearWidthAndLength");
  });

  it("recognizes the existing foyer-table console identity without casting easels or craft tables", () => {
    const foyerTable: CatalogPromptItem = {
      id: "foyer-longwood",
      name: "LongWoodFoyerTable",
      category: "Table",
      productSubcategory: "table",
      imageUrls: ["https://catalog.example.test/foyer.jpg"],
    };
    const foyerProgram = buildFreshCatalogRoomProgram(
      architecturalRoom,
      [foyerTable],
      "living room",
      "earthy-modern",
      "calm",
    );
    expect(foyerProgram.roles.find((role) => role.id === "console")?.matchTerms)
      .toEqual(["console-table", "LongWoodFoyerTable"]);

    const notFurniture: CatalogPromptItem[] = [
      {
        id: "easel-art",
        name: "Mirror Easel",
        category: "Decor",
        productSubcategory: "wall art",
        imageUrls: ["https://catalog.example.test/easel.jpg"],
        notes: "Product photo shows artwork and mirror.",
      },
      {
        id: "craft-table",
        name: "Craft Table",
        category: "Table",
        productSubcategory: "table",
        imageUrls: ["https://catalog.example.test/craft.jpg"],
      },
      { name: "Unverified Sofa", category: "Sofas", productSubcategory: "sofa" },
    ];
    const filteredProgram = buildFreshCatalogRoomProgram(
      architecturalRoom,
      notFurniture,
      "living room",
      "earthy-modern",
      "calm",
    );
    expect(filteredProgram.roles).toEqual([]);
    expect(buildFreshFitAssessment(notFurniture).catalogDimensionsRecorded).toEqual([]);
  });
});