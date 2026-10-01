import { describe, expect, it } from "vitest";
import type { RoomAnalysis } from "./roomAnalysis.js";
import {
  ROOM_PROGRAM_JSON_SCHEMA,
  ROOM_PROGRAM_MATERIAL_VALUES,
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

const officeAnalysis: RoomAnalysis = {
  ...analysis,
  observedRoomType: "home office",
  estimatedCeilingHeightFt: 10,
  fixedElements: {
    ...analysis.fixedElements,
    flooring: {
      material: "wall-to-wall carpet",
      tone: "neutral",
      value: "light",
      description: "fixed beige carpet",
    },
    wallFinish: { color: "teal green", value: "mid", undertone: "cool" },
    permanentFeatures: ["teal-green paneled accent wall"],
  },
  naturalLight: { direction: "ambient room light", strength: "moderate", quality: "neutral" },
  openings: { windows: [], doors: [] },
  existingFurnishings: ["wood desk", "task chair", "desk lamp", "monitor"],
  functionCriticalItems: ["wood desk", "task chair", "desk lamp", "monitor"],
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

  it("turns existing-function roles into catalog furnishing opportunities for fresh jobs", () => {
    const freshProgram = validateRoomProgram(
      rawProgram({
        roles: roles.map((role) => ({
          ...role,
          roleIntent: "preserve_existing_function",
        })),
        paletteAnchors: {
          ...rawProgram().paletteAnchors,
          wallTreatment: "Repaint the walls warm beige.",
        },
      }),
      officeAnalysis,
      "modern",
      "warm-collected",
      undefined,
      true,
    );
    expect(freshProgram.roles.every((role) =>
      role.roleIntent === "catalog_opportunity" ||
      role.roleIntent === "optional_catalog_upgrade")).toBe(true);
    expect(freshProgram.paletteAnchors.wallTreatment)
      .toBe("Preserve the observed teal green mid cool wall finish unchanged.");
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

  it("keeps validated catalog opportunities when measurements are incomplete downstream", async () => {
    const { planRoomFurnishings } = await import("./interiorRestyle.js");
    const program = validateRoomProgram(
      rawProgram(),
      analysis,
      "modern",
      "warm-collected",
    );
    const plan = planRoomFurnishings("living-room", [], undefined, program);
    expect(plan.requirements.map((role) => role.id)).toEqual([
      "seating", "coffee-table", "area-rug", "lighting",
    ]);
  });

  it("keeps existing office functions out of catalog-shopping roles", () => {
    const program = validateRoomProgram(rawProgram({
      roles: [
        {
          id: "desk", label: "Work desk", priority: 1, rationale: "The office needs a desk",
          matchTerms: ["desk"], materialBrief: "warm oak", placementIntent: "preserve workstation",
          roleIntent: "catalog_opportunity", targetFootprintIn: { maxWidth: 60, maxDepth: 30 },
        },
        {
          id: "task-chair", label: "Task chair", priority: 1, rationale: "Maintain ergonomic seating",
          matchTerms: ["task chair"], materialBrief: "linen", placementIntent: "at the desk",
          roleIntent: "catalog_opportunity", targetFootprintIn: { maxWidth: 30, maxDepth: 30 },
        },
        {
          id: "background-anchor", label: "Shallow console", priority: 2,
          rationale: "A secondary background anchor materially improves the exact room",
          matchTerms: ["console", "foyer table"], materialBrief: "warm oak",
          placementIntent: "against the focal wall clear of circulation",
          roleIntent: "catalog_opportunity", targetFootprintIn: { maxWidth: 84, maxDepth: 20 },
        },
      ],
    }), officeAnalysis, "modern", "warm-collected", {
      widthFt: 12, lengthFt: 10, ceilingHeightFt: 10,
    });

    expect(program.roles.find((role) => role.id === "desk")?.roleIntent)
      .toBe("preserve_existing_function");
    expect(program.roles.find((role) => role.id === "task-chair")?.roleIntent)
      .toBe("preserve_existing_function");
    expect(program.roles.find((role) => role.id === "background-anchor")?.roleIntent)
      .toBe("catalog_opportunity");
  });

  it("allows preservation roles to omit catalog terms but requires them for shopping roles", () => {
    const base = {
      id: "desk", label: "Work desk", priority: 1, rationale: "existing function",
      matchTerms: [], materialBrief: "warm oak", placementIntent: "keep the workstation",
      roleIntent: "preserve_existing_function", targetFootprintIn: null,
    };
    expect(validateRoomProgram(rawProgram({
      roles: [base, ...roles.slice(0, 2)],
    }), officeAnalysis, "modern", "warm-collected").roles[0].matchTerms).toEqual([]);
    expect(() => validateRoomProgram(rawProgram({
      roles: [{ ...base, id: "console", label: "Console", roleIntent: "catalog_opportunity" }, ...roles.slice(0, 2)],
    }), officeAnalysis, "modern", "warm-collected")).toThrow(/matchTerms must contain at least 1 entry/i);
  });

  it("enforces the exact materialStory vocabulary in the provider schema", () => {
    expect(ROOM_PROGRAM_JSON_SCHEMA.properties.materialStory.items.enum)
      .toEqual(ROOM_PROGRAM_MATERIAL_VALUES);
    expect(ROOM_PROGRAM_JSON_SCHEMA.properties.materialStory.items.enum).toContain("warm oak");
    expect(ROOM_PROGRAM_JSON_SCHEMA.properties.materialStory.items.enum).not.toContain("warm wood");
  });

  it("rejects feet-like desk dimensions instead of treating them as inches", () => {
    expect(() => validateRoomProgram(rawProgram({
      roles: [
        {
          id: "desk", label: "Desk", priority: 1, rationale: "replacement desk",
          matchTerms: ["desk"], materialBrief: "warm oak", placementIntent: "work zone",
          roleIntent: "optional_catalog_upgrade", targetFootprintIn: { maxWidth: 4, maxDepth: 2.5 },
        },
        ...roles.slice(0, 2),
      ],
    }), officeAnalysis, "modern", "warm-collected")).toThrow(
      /targetFootprintIn values must be literal inches.*48–72/i,
    );
  });

  it("rejects architectural claims that contradict the grounded office", () => {
    const groundedRoles = [
      {
        id: "console", label: "Console", priority: 1, rationale: "background anchor",
        matchTerms: ["console"], materialBrief: "warm oak", placementIntent: "against focal wall",
        roleIntent: "catalog_opportunity", targetFootprintIn: { maxWidth: 84, maxDepth: 20 },
      },
      ...roles.slice(0, 2),
    ];
    expect(() => validateRoomProgram(rawProgram({
      roles: [{ ...groundedRoles[0], placementIntent: "near the window" }, ...groundedRoles.slice(1)],
    }), officeAnalysis, "modern", "warm-collected")).toThrow(/has no windows/i);
    expect(() => validateRoomProgram(rawProgram({
      roles: groundedRoles,
      compositionNotes: "Use low ceiling proportions to compress the room.",
    }), officeAnalysis, "modern", "warm-collected")).toThrow(/10 ft ceiling low/i);
  });

  it("separates permanent carpet from rugs and protects teal paneling", () => {
    const rugRoles = [
      {
        id: "rug", label: "Area rug", priority: 2, rationale: "ground the workstation",
        matchTerms: ["rug"], materialBrief: "wool", placementIntent: "clear of circulation",
        roleIntent: "catalog_opportunity", targetFootprintIn: { maxWidth: 96, maxDepth: 72 },
      },
      ...roles.slice(0, 2),
    ];
    expect(validateRoomProgram(rawProgram({ roles: rugRoles }), officeAnalysis, "modern", "warm-collected")
      .roles.some((role) => role.id === "rug")).toBe(true);
    expect(() => validateRoomProgram(rawProgram({
      roles: rugRoles,
      excluded: [{ role: "area rug", reason: "Do not layer a rug because the floor is carpeted." }],
    }), officeAnalysis, "modern", "warm-collected")).toThrow(/cannot exclude an area rug solely/i);
    expect(() => validateRoomProgram(rawProgram({
      roles: rugRoles,
      paletteAnchors: {
        ...rawProgram().paletteAnchors,
        wallTreatment: "remove the teal green wall paneling",
      },
    }), officeAnalysis, "modern", "warm-collected")).toThrow(/contradict preserved teal/i);
  });
});