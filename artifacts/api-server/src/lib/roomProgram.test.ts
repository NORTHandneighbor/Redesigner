import { describe, expect, it } from "vitest";
import type { RoomAnalysis } from "./roomAnalysis.js";
import {
  parseRoomProgramResponse,
  roomProgramMaxPieces,
  validateRoomProgram,
} from "./roomProgram.js";

const analysis: RoomAnalysis = {
  version: 1,
  observedRoomType: "living room",
  shape: "rectangular",
  proportions: "balanced",
  estimatedFloorAreaSqFt: 180,
  estimatedCeilingHeightFt: 9,
  confidence: "medium",
  fixedElements: {
    flooring: {
      material: "white-oak planks",
      tone: "warm",
      value: "light",
      description: "matte honeyed white oak",
    },
    wallFinish: { color: "soft ivory", value: "light", undertone: "warm" },
    trimAndMillwork: "painted white",
    builtIns: [],
    permanentFeatures: [],
  },
  naturalLight: { direction: "left window", strength: "bright", quality: "warm" },
  openings: { windows: [], doors: [] },
  focalWall: { wallId: "north", rationale: "long uninterrupted wall" },
  circulationPaths: ["door to hall"],
  existingFurnishings: [],
  constraints: ["radiator on east wall"],
  capacity: {
    recommendedPieceCount: { min: 4, max: 4 },
    rationale: "four pieces preserve circulation",
  },
};

const roles = [
  ["art", 3],
  ["seating", 1],
  ["rug", 2],
  ["table", 1],
  ["lighting", 2],
].map(([id, priority]) => ({
  id,
  label: String(id),
  priority,
  rationale: `${id} belongs in this exact room`,
  matchTerms: [String(id)],
  materialBrief: "warm oak and linen",
  placementIntent: `place ${id} clear of the hall path`,
}));

function rawProgram(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    styleId: "modern",
    moodId: "warm-collected",
    paletteAnchors: {
      floorTone: "invented cool tile",
      wallTreatment: "keep the existing soft ivory",
      dominantWood: "walnut",
      metalFinish: "blackened steel",
      accentColor: "burnt sienna",
      groundingValue: "charcoal",
    },
    materialStory: ["parchment", "walnut", "honed stone"],
    roles,
    maxPieces: 8,
    compositionNotes: "Anchor the north wall and keep the hall path open.",
    excluded: [],
    ...overrides,
  };
}

describe("room program", () => {
  it("uses measured floor area ahead of the visual capacity estimate", () => {
    expect(roomProgramMaxPieces(analysis)).toBe(4);
    expect(roomProgramMaxPieces(analysis, { widthFt: 10, lengthFt: 9 })).toBe(3);
    expect(roomProgramMaxPieces(analysis, { widthFt: 20, lengthFt: 20 })).toBe(8);
  });

  it("locks the observed floor, sorts priorities, truncates capacity, and diagnoses exclusions", () => {
    const program = validateRoomProgram(
      rawProgram(),
      analysis,
      "modern",
      "warm-collected",
    );

    expect(program.paletteAnchors.floorTone).toMatch(/light warm white-oak planks/i);
    expect(program.roles.map((role) => role.priority)).toEqual([1, 1, 2, 2]);
    expect(program.roles.map((role) => role.id)).not.toContain("art");
    expect(program.maxPieces).toBe(4);
    expect(program.excluded).toContainEqual(expect.objectContaining({
      role: "art",
      reason: expect.stringMatching(/capacity is limited to 4/i),
    }));
  });

  it("derives distinct non-empty palette anchors for warm and cool fixed floors", () => {
    const warm = validateRoomProgram(rawProgram(), analysis, "modern", "warm-collected");
    const coolAnalysis: RoomAnalysis = {
      ...analysis,
      fixedElements: {
        ...analysis.fixedElements,
        flooring: {
          material: "slate tile",
          tone: "cool",
          value: "dark",
          description: "blue-gray honed slate",
        },
      },
    };
    const cool = validateRoomProgram(rawProgram(), coolAnalysis, "modern", "warm-collected");

    expect(warm.paletteAnchors).not.toEqual(cool.paletteAnchors);
    for (const program of [warm, cool]) {
      expect(program.paletteAnchors.accentColor.trim()).not.toBe("");
      expect(program.paletteAnchors.groundingValue.trim()).not.toBe("");
    }
  });

  it("accepts fenced JSON but rejects provider identity boilerplate", () => {
    expect(parseRoomProgramResponse(
      `\`\`\`json\n${JSON.stringify(rawProgram())}\n\`\`\``,
      analysis,
      "modern",
      "warm-collected",
    ).version).toBe(1);
    expect(() => parseRoomProgramResponse(
      "My name is Meta AI",
      analysis,
      "modern",
      "warm-collected",
    )).toThrow(/canned identity/i);
  });

  it("rejects neutral accents and materials outside the selected style palette", () => {
    expect(() => validateRoomProgram(
      rawProgram({
        paletteAnchors: {
          ...rawProgram().paletteAnchors,
          accentColor: "beige",
        },
      }),
      analysis,
      "modern",
      "warm-collected",
    )).toThrow(/saturated earth contrast/i);

    expect(() => validateRoomProgram(
      rawProgram({ materialStory: ["warm white", "walnut", "polished chrome"] }),
      analysis,
      "modern",
      "warm-collected",
    )).toThrow(/Earthy Modern palette/i);
  });

  it("keeps only priority-one roles when measurements are incomplete downstream", async () => {
    const { planRoomFurnishings } = await import("./interiorRestyle.js");
    const program = validateRoomProgram(
      rawProgram(),
      analysis,
      "modern",
      "warm-collected",
    );
    const plan = planRoomFurnishings("living-room", [], undefined, program);
    expect(plan.requirements.map((role) => role.id)).toEqual(["seating", "table"]);
  });
});