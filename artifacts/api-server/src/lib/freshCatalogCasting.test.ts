import { describe, expect, it } from "vitest";
import type { CatalogPromptItem, CatalogRequirementSpec } from "./interiorRestyle.js";
import {
  buildFurnishingCandidateSnapshot,
  type RoomFurnishingPlanOptions,
} from "./interiorRestyle.js";
import {
  CATALOG_FRESH_CASTING_POLICY,
  catalogCandidateRejectionReasons,
} from "./catalogCasting.js";
import type { RoomProgram } from "./roomProgram.js";

const program: RoomProgram = {
  version: 1,
  styleId: "modern",
  moodId: "warm-collected",
  paletteAnchors: {
    floorTone: "light oak",
    wallTreatment: "warm white",
    dominantWood: "oak",
    metalFinish: "brass",
    accentColor: "rust",
    groundingValue: "walnut",
  },
  materialStory: ["linen", "oak"],
  roles: [],
  maxPieces: 6,
  compositionNotes: "Keep circulation clear.",
  excluded: [],
};

function role(
  id: string,
  label: string,
  matchTerms: string[],
  targetFootprintIn?: { maxWidth: number; maxDepth: number },
): RoomProgram["roles"][number] {
  return {
    id,
    label,
    priority: 1,
    rationale: "Fresh-catalog casting regression.",
    matchTerms,
    materialBrief: "neutral upholstery",
    placementIntent: "at the intended room location",
    roleIntent: "catalog_opportunity",
    ...(targetFootprintIn ? { targetFootprintIn } : {}),
  };
}

function product(
  id: string,
  name: string,
  category: string,
  dimensions: { widthIn: number; depthIn: number; heightIn: number },
  overrides: Partial<CatalogPromptItem> = {},
): CatalogPromptItem {
  return {
    id,
    name,
    category,
    ...dimensions,
    imageUrls: [`https://catalog.test/${id}.jpg`],
    ...overrides,
  };
}

describe("fresh catalog casting policy", () => {
  it("keeps strictly matching oversized sofa and cream chair with unchanged catalog identity and dimensions", () => {
    const sofa = product("sofa-148", "Neutral Linen Sofa", "sofa", {
      widthIn: 148, depthIn: 113, heightIn: 34,
    }, { notes: "Neutral upholstery." });
    const arlo = product("arlo-chair", "Arlo Accent Chair", "chair", {
      widthIn: 29, depthIn: 38, heightIn: 31,
    }, { name: "Arlo Chair", notes: "Cream upholstery." });
    const frozenProgram: RoomProgram = {
      ...program,
      roles: [
        role("living-room-sofa", "Living room sofa", ["sofa"], { maxWidth: 34, maxDepth: 36 }),
        role("accent-chair", "Accent chair", ["accent chair", "chair"], { maxWidth: 34, maxDepth: 36 }),
      ],
    };

    expect(catalogCandidateRejectionReasons(sofa, {
      id: "living-room-sofa",
      label: "Living room sofa",
      matchTerms: ["sofa"],
      targetFootprintIn: { maxWidth: 34, maxDepth: 36 },
    })).toContain("exceeds_target_footprint:148x113in>34x36in");
    expect(catalogCandidateRejectionReasons(arlo, {
      id: "accent-chair",
      label: "Accent chair",
      matchTerms: ["accent chair", "chair"],
      targetFootprintIn: { maxWidth: 34, maxDepth: 36 },
    })).toContain("earthy_modern_style_ineligible");

    const options: RoomFurnishingPlanOptions = {
      preserveProgramRoles: true,
      freshCatalogFurnishing: true,
    };
    const snapshot = buildFurnishingCandidateSnapshot(
      "living-room", [sofa, arlo], undefined, frozenProgram, options,
    );

    expect(snapshot.initialSelections?.map((selection) => selection.productId))
      .toEqual(["sofa-148", "arlo-chair"]);
    const selected = snapshot.requirements.flatMap((entry) => entry.alternatives);
    expect(selected.find((item) => item.id === sofa.id)).toMatchObject({
      id: sofa.id,
      name: sofa.name,
      widthIn: 148,
      depthIn: 113,
      heightIn: 34,
    });
    expect(selected.find((item) => item.id === arlo.id)).toMatchObject({
      id: arlo.id,
      name: arlo.name,
      widthIn: 29,
      depthIn: 38,
      heightIn: 31,
    });
    expect(snapshot.castingDiagnostics?.flatMap((entry) => entry.candidates ?? [])
      .filter((candidate) => candidate.accepted)).toHaveLength(2);
  });

  it("bypasses estimated footprint bounds in fresh casting while retaining strict roles, qualifiers, and placeholder rejection", () => {
    const sofa = product("sofa", "Neutral Linen Sofa", "sofa", {
      widthIn: 148, depthIn: 113, heightIn: 34,
    });
    const sofaRole: CatalogRequirementSpec = {
      id: "sofa", label: "Sofa", matchTerms: ["sofa"],
      targetFootprintIn: { maxWidth: 34, maxDepth: 36 },
    };
    expect(catalogCandidateRejectionReasons(
      sofa, sofaRole, CATALOG_FRESH_CASTING_POLICY,
    )).toEqual([]);

    const warmSofa = {
      ...sofa, id: "warm-sofa", name: "Walnut Sofa", notes: "Warm rust upholstery.",
    };
    const qualifiedRole = { ...sofaRole, qualifierTerms: ["neutral"] };
    expect(catalogCandidateRejectionReasons(
      warmSofa, qualifiedRole, CATALOG_FRESH_CASTING_POLICY,
    )).toContain("role_or_qualifier_mismatch");
    expect(catalogCandidateRejectionReasons({
      ...sofa, id: "placeholder", isPlaceholder: true,
    }, sofaRole, CATALOG_FRESH_CASTING_POLICY)).toContain("placeholder_not_shoppable");
  });

  it("does not substitute easels, rugs, lamp bases, or consoles for unrelated fresh roles", () => {
    const easel = product("easel", "French Country Easel", "decor", {
      widthIn: 18, depthIn: 12, heightIn: 60,
    });
    const rug = product("rug", "Wool Area Rug", "rug", {
      widthIn: 96, depthIn: 120, heightIn: 1,
    });
    const lampBase = product("lamp-base", "Ceramic Lamp Base", "lamp", {
      widthIn: 10, depthIn: 10, heightIn: 18,
    });
    const console = product("console", "Narrow Console Table", "console", {
      widthIn: 48, depthIn: 14, heightIn: 30,
    });
    const cases: Array<[CatalogPromptItem, CatalogRequirementSpec]> = [
      [easel, { id: "artwork", label: "Artwork", matchTerms: ["artwork", "print"] }],
      [rug, { id: "accent-chair", label: "Accent chair", matchTerms: ["chair"] }],
      [lampBase, { id: "floor-light", label: "Floor lamp", matchTerms: ["floor lamp", "lamp"] }],
      [console, { id: "coffee-table", label: "Coffee table", matchTerms: ["coffee table", "table"] }],
    ];

    for (const [candidate, requirement] of cases) {
      expect(catalogCandidateRejectionReasons(
        candidate, requirement, CATALOG_FRESH_CASTING_POLICY,
      )).toContain("role_or_qualifier_mismatch");
    }
  });

  it("uses a valid whole-product quarter turn against measured room bounds", () => {
    const rotated = product("rotated", "Wool Area Rug", "rug", {
      widthIn: 108, depthIn: 40, heightIn: 1,
    });
    const unfit = product("unfit", "Wool Area Rug", "rug", {
      widthIn: 121, depthIn: 50, heightIn: 1,
    });
    const snapshot = buildFurnishingCandidateSnapshot(
      "living-room",
      [unfit, rotated],
      { widthFt: 8, lengthFt: 10 },
      null,
      { freshCatalogFurnishing: true },
    );
    expect(snapshot.initialProductIds).toEqual(["rotated"]);
    expect(snapshot.requirements.find((entry) => entry.requiredCategory === "area-rug")
      ?.alternatives[0]).toMatchObject({
      id: "rotated", widthIn: 108, depthIn: 40, heightIn: 1,
    });
  });
});