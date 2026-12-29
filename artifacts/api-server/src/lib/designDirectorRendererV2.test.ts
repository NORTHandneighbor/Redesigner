import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";
import {
  buildV2RendererPrompt,
  compileV2RendererInput,
  logV2RendererReferenceManifest,
  type V2RendererCatalogCandidate,
  V2_RENDERER_SECTION_HEADINGS,
} from "./designDirectorRendererV2.js";

const lampBase: V2RendererCatalogCandidate = {
  id: "b271278c-ba8c-430a-9011-6cbf8a639c39",
  name: "Ceramic Lamp Base Black",
  category: "lamp",
  imageUrls: ["https://example.com/base.jpg"],
  visualAttributes: {
    dominantColor: "dark brown",
    primaryMaterial: "ceramic",
    finish: "satin",
  },
};
const lampShade: V2RendererCatalogCandidate = {
  id: "d9fb520c-81e2-4102-b502-5c80b140db22",
  name: "Burlap Tapered Lamp Shade Brown",
  category: "lamp",
  imageUrls: ["https://example.com/shade.jpg"],
  visualAttributes: {
    dominantColor: "off-white",
    primaryMaterial: "woven fabric",
    finish: "matte",
  },
};
const rejected: V2RendererCatalogCandidate = {
  id: "f6b4bdc6-b8e8-412a-8f8e-65b583d16066",
  name: "Dominique 3-light Chandelier",
  category: "lamp",
  imageUrls: ["https://example.com/chandelier.jpg"],
};

const plan: DesignDirectorPlan = {
  roomType: "home office",
  designIntent: "Turn the functional but visually fragmented office into a grounded, tailored workspace while preserving the substantial dark-wood workstation.",
  functionalRequirements: [
    "Preserve an ergonomic workstation with monitor support.",
    "Maintain the clear right-side circulation path.",
    "Conceal cords while keeping outlets accessible.",
    "Retain printer and office-supply access.",
  ],
  transformationLevel: "substantial",
  catalogSelections: [
    {
      productId: lampBase.id!,
      role: "plug-in task lamp base",
      placementIntent: "Place it at the rear-left corner of the desk without interfering with the monitor arm or main work surface.",
      designPurpose: "Grounded task lighting.",
    },
    {
      productId: lampShade.id!,
      role: "tapered task lamp shade",
      placementIntent: "Fit it to the ceramic base as one complete lamp.",
      designPurpose: "Warm woven texture.",
    },
  ],
  catalogDecisions: [
    { productId: lampBase.id!, decision: "selected", rationale: "Useful." },
    { productId: lampShade.id!, decision: "selected", rationale: "Completes lamp." },
    { productId: rejected.id!, decision: "rejected", rationale: "Unsupported." },
  ],
  supportingDesign: [
    {
      item: "a tall sculptural olive tree in a dark earthenware vessel",
      placementIntent: "Place it at the back-left transition, clear of the chair and circulation.",
      designPurpose: "add organic height and soften the rectilinear room",
    },
    {
      item: "a restrained woven floor basket with a folded neutral throw",
      placementIntent: "Set it near the desk without narrowing the walkway.",
      designPurpose: "bring softness and useful visual weight to the open floor",
    },
  ],
  exactExistingObjectsToKeep: [
    { object: "dark-wood desk", reason: "Functional anchor." },
    { object: "ergonomic task chair", reason: "Supports work." },
    { object: "monitor and monitor arm", reason: "Required." },
  ],
  redesignExisting: [
    "Repaint the white walls in a warm bone-plaster tone.",
    "Refinish the teal paneling in a deeper grayed moss-teal while preserving its profile.",
    "Tone the wood cap to medium walnut.",
    "Replace the small tree print with one larger vertical abstract on the left wall.",
    "Declutter and organize the workstation.",
    "Conceal cables beneath the desk.",
  ],
  designMoves: [
    { instruction: "Keep right-side circulation open.", priority: "primary" },
  ],
  materialDirection: "Use warm bone plaster-like walls, grayed moss-teal paneling, medium walnut, dark ceramic, woven neutral texture, linen, wool felt, and one clay-ochre accent in matte or low-sheen finishes.",
  lightingDirection: "Keep the ceiling unchanged. Use existing daylight and the plug-in task lamp with a warm-neutral bulb and soft natural exposure.",
  stylingDirection: "Keep the desktop visually quiet and useful with only the monitor, input devices, catalog lamp, one closed notebook, and one small handmade vessel.",
  negativeDirection: "Do not add a ceiling fixture because no supported ceiling connection is observed.",
  wholeRoomAssessment: {
    status: "resolved",
    rationale: "Complete.",
    compositionAssessment: "Every visible zone feels intentional and complete.",
  },
};

describe("Design Director V2 renderer compiler", () => {
  it("keeps unplanned room items and uses the North + Neighbor design brief", () => {
    const freshPlan: DesignDirectorPlan = {
      ...plan,
      designIntent: "Create a fresh, catalog-only furnishing composition with a complete referenced lamp.",
      functionalRequirements: ["Provide balanced lighting and keep circulation usable."],
      catalogDecisions: [
        { productId: lampBase.id!, decision: "selected", rationale: "Exact catalog lamp component." },
        { productId: lampShade.id!, decision: "selected", rationale: "Exact catalog lamp component." },
      ],
      supportingDesign: [],
      exactExistingObjectsToKeep: [],
      redesignExisting: [],
      designMoves: [],
      materialDirection: "Match the exact ceramic, woven fabric, and finishes shown in the selected catalog references.",
      lightingDirection: "Use soft natural daylight and the referenced plug-in lamp only.",
      stylingDirection: "Keep the room edited and leave intentional clear space.",
      negativeDirection: "Add nothing beyond the selected products.",
    };
    const compiled = compileV2RendererInput({
      plan: freshPlan,
      originalRoomImage: "https://example.com/room.jpg",
      eligibleCatalogCandidates: [lampBase, lampShade],
      freshCatalogFurnishing: true,
      freshPromptPolicy: "north-neighbor-v2",
    });
    expect(compiled.prompt).not.toMatch(/Preserve the source lighting|Remove every photographed movable furnishing/i);
    expect(compiled.wordCount).toBeLessThanOrEqual(560);
    expect(compiled.prompt).toContain("warm, golden, cozy editorial lighting");
    expect(compiled.prompt).toContain("2700K");
    expect(compiled.prompt).toContain("Replace only planned movable items");
    expect(compiled.prompt).toContain("keep every other photographed item's identity, position and scale");
    expect(compiled.prompt).toContain("Add selected products only");
    expect(compiled.prompt).toContain("North + Neighbor style: warm, grounded, relaxed modern");
    expect(compiled.prompt).toContain("Relight the whole scene");
    expect(compiled.prompt).toContain("soft contact shadows");
    expect(compiled.prompt).not.toMatch(/Preserve the source lighting|match room direction and color temperature/i);
    expect(compiled.references.map((reference) => reference.kind)).toEqual([
      "original-room", "selected-catalog-product", "selected-catalog-product",
    ]);
    expect(compiled.references.slice(1).map((reference) => reference.productId)).toEqual([
      lampBase.id, lampShade.id,
    ]);
  });

  it("uses a constrained fresh renderer brief instead of unsafe plan prose", () => {
    const unsafeFreshPlan: DesignDirectorPlan = {
      ...plan,
      designIntent:
        "Repaint the photographed walls warm beige, retain the photographed chair, and add an unselected sofa.",
      functionalRequirements: ["Keep the current desk and chair in place."],
      catalogSelections: [{
        productId: lampBase.id!,
        role: "lamp",
        placementIntent: "Place the exact reference at a practical location.",
        designPurpose: "Provide light.",
      }],
      catalogDecisions: [{
        productId: lampBase.id!,
        decision: "selected",
        rationale: "Exact catalog product.",
      }],
      supportingDesign: [],
      exactExistingObjectsToKeep: [],
      redesignExisting: [],
      designMoves: [],
      materialDirection: "Paint the fixed trim slate and preserve the current furniture.",
      lightingDirection: "Retain the photographed chair beside the current desk.",
      stylingDirection: "Add a plant and an unselected sofa.",
      negativeDirection: "No extra furniture.",
      wholeRoomAssessment: {
        status: "resolved",
        rationale: "Preserve the photographed desk.",
        compositionAssessment: "The unselected sofa should anchor the room.",
      },
    };
    const compiled = compileV2RendererInput({
      plan: unsafeFreshPlan,
      originalRoomImage: "https://example.com/room.jpg",
      eligibleCatalogCandidates: [lampBase],
      freshCatalogFurnishing: true,
      freshPromptPolicy: "north-neighbor-v2",
    });
    expect(compiled.prompt).toContain("Add selected products only");
    expect(compiled.prompt).not.toMatch(/repaint|photographed chair|current desk|unselected sofa|slate|add a plant/i);
  });

  it("rejects unsafe architecture or global removal language in accepted fresh placements", () => {
    const unsafe = {
      ...plan,
      catalogSelections: [{
        ...plan.catalogSelections[0]!,
        productId: lampBase.id!,
        placementIntent: "Place the lamp near the sofa and repaint the existing walls beige.",
      }],
      catalogDecisions: [{ productId: lampBase.id!, decision: "selected" as const, rationale: "Exact catalog product." }],
    };
    expect(() => compileV2RendererInput({
      plan: unsafe, originalRoomImage: "https://example.com/room.jpg",
      eligibleCatalogCandidates: [lampBase], freshCatalogFurnishing: true,
      freshPromptPolicy: "north-neighbor-v2",
    })).toThrow(/rejected a placement/);
  });

  it("fails closed instead of compiling a catalog-free fresh render", () => {
    expect(() => compileV2RendererInput({
      plan: { ...plan, catalogSelections: [] },
      originalRoomImage: "https://example.com/room.jpg",
      eligibleCatalogCandidates: [lampBase],
      freshCatalogFurnishing: true,
    })).toThrow(/requires at least one selected verified catalog product/);
  });

  function approvedFixture(): {
    plan: DesignDirectorPlan;
    candidates: V2RendererCatalogCandidate[];
  } {
    const report = JSON.parse(readFileSync(
      "../../reports/design-director-v2-validation-office-2026-09-08T03-14-35-478Z-9eca11c8.json",
      "utf8",
    ));
    const candidates = report.eligibleCatalogCandidates.map((candidate: {
      productId: string;
      name: string;
      category: string;
    }) => ({
      id: candidate.productId,
      name: candidate.name,
      category: candidate.category,
      imageUrls: ["https://example.com/product.jpg"],
    }));
    return {
      plan: report.finalValidatedDesignDirectorPlan as DesignDirectorPlan,
      candidates,
    };
  }

  function correctedPlanCFixture(): {
    plan: DesignDirectorPlan;
    candidates: V2RendererCatalogCandidate[];
  } {
    const report = JSON.parse(readFileSync(
      "../../reports/design-director-v2-step-4-1-revalidation-2026-09-08T22-27-28-091Z-9eca11c8-1de65c58050e.json",
      "utf8",
    ));
    return {
      plan: report.exactCorrectedPlan.plan as DesignDirectorPlan,
      candidates: [lampBase, lampShade, rejected],
    };
  }

  function immutablePlanEFixture(): {
    plan: DesignDirectorPlan;
    candidates: V2RendererCatalogCandidate[];
  } {
    const report = JSON.parse(readFileSync(
      "../../reports/design-director-v2-validation-office-2026-09-09T00-36-33-969Z-9eca11c8.json",
      "utf8",
    ));
    return {
      plan: report.finalValidatedDesignDirectorPlan as DesignDirectorPlan,
      candidates: [lampBase, lampShade, rejected],
    };
  }

  function correctedPlanFFixture(): {
    plan: DesignDirectorPlan;
    candidates: V2RendererCatalogCandidate[];
  } {
    const report = JSON.parse(readFileSync(
      "../../reports/v2-step-9-1-plan-f-2026-09-09T05-37-14-881Z-9eca11c8.json",
      "utf8",
    ));
    return {
      plan: report.deterministicValidation.finalValidatedPlan as DesignDirectorPlan,
      candidates: [lampBase, lampShade, rejected],
    };
  }

  function rendererBudgetFailureFixture(): {
    plan: DesignDirectorPlan;
    originalWordCount: number;
  } {
    const fixture = JSON.parse(readFileSync(
      "./src/lib/fixtures/design-director-v2-renderer-budget-failure.json",
      "utf8",
    ));
    return {
      plan: fixture.plan as DesignDirectorPlan,
      originalWordCount: fixture.originalWordCount as number,
    };
  }

  function expectFiveCompleteSections(prompt: string): void {
    for (const heading of V2_RENDERER_SECTION_HEADINGS) {
      expect(prompt.match(new RegExp(`^${heading.replace("+", "\\+")}$`, "gm")))
        .toHaveLength(1);
    }
    const proseLines = prompt.split("\n")
      .map((line) => line.trim())
      .filter((line) =>
        line.length > 0 &&
        !(V2_RENDERER_SECTION_HEADINGS as readonly string[]).includes(line));
    expect(proseLines.length).toBeGreaterThan(0);
    for (const line of proseLines) expect(line).toMatch(/[.!?]$/);
  }

  function compileOrExpectExplicitFailure(
    inputPlan: DesignDirectorPlan,
    candidates: V2RendererCatalogCandidate[],
  ): string | null {
    try {
      return buildV2RendererPrompt(inputPlan, candidates);
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message)
        .toMatch(/budget|cannot|preserv|unsupported|compile/i);
      return null;
    }
  }

  it("semantically compiles the approved report fixture within its target budget", () => {
    const fixture = approvedFixture();
    const originalPlan = JSON.parse(JSON.stringify(fixture.plan));
    const result = compileV2RendererInput({
      plan: fixture.plan,
      originalRoomImage: "https://example.com/approved-room.jpg",
      eligibleCatalogCandidates: fixture.candidates,
    });

    expect(result.wordCount).toBe(result.prompt.trim().split(/\s+/).length);
    expect(result.wordCount).toBeGreaterThanOrEqual(220);
    expect(result.wordCount).toBeLessThanOrEqual(325);
    expect(result.wordCount).toBeLessThanOrEqual(325);
    expectFiveCompleteSections(result.prompt);

    // The compiler consumes the already-approved reasoning artifact; it does
    // not revise it or require another designer pass.
    expect(fixture.plan).toEqual(originalPlan);
    expect(buildV2RendererPrompt(fixture.plan, fixture.candidates))
      .toBe(result.prompt);
  });

  it("compiles deterministically without a network or designer call", () => {
    const { plan: approvedPlan, candidates } = approvedFixture();
    const network = vi.spyOn(globalThis, "fetch");
    try {
      const first = buildV2RendererPrompt(approvedPlan, candidates);
      const second = buildV2RendererPrompt(approvedPlan, candidates);
      expect(second).toBe(first);
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  });

  it("semantically compiles rich corrected Plan C without flattening its fields", () => {
    const fixture = correctedPlanCFixture();
    const originalPlan = JSON.parse(JSON.stringify(fixture.plan));
    const result = compileV2RendererInput({
      plan: fixture.plan,
      originalRoomImage: "https://example.com/plan-c-room.jpg",
      eligibleCatalogCandidates: fixture.candidates,
    });

    expect(result.wordCount).toBeGreaterThanOrEqual(220);
    expect(result.wordCount).toBeLessThanOrEqual(325);
    expectFiveCompleteSections(result.prompt);
    expect(result.prompt).toMatch(/substantial wood desk, monitor and monitor arm/i);
    expect(result.prompt).toMatch(/low-profile guest chair/i);
    expect(result.prompt).toMatch(/round pedestal table/i);
    expect(result.prompt).toMatch(/tall airy olive tree/i);
    expect(result.prompt).toMatch(/large framed abstract work[^.]*white (?:side )?wall/i);
    expect(result.prompt).toMatch(/plug-in (?:desk )?task lamp/i);
    expect(result.prompt).toMatch(/(?:clear|open)[^.]*(?:right-side|center-right) circulation/i);
    expect(result.prompt).toMatch(/Assemble Image 2[^.]*Image 3[^.]*one complete table lamp/i);
    expect(result.prompt).not.toMatch(
      /cable tray|power strip|cord sleeve|outlet|baseboard|ventilation|validation|objective conflict/i,
    );
    expect(result.prompt).not.toContain(rejected.name);
    expect(result.references.map((reference) => reference.kind)).toEqual([
      "original-room",
      "selected-catalog-product",
      "selected-catalog-product",
    ]);
    expect(result.references.slice(1).map((reference) => reference.productId))
      .toEqual([lampBase.id, lampShade.id]);
    expect(fixture.plan).toEqual(originalPlan);
  });

  it("compiles the exact immutable Plan E through generic canonical normalization", () => {
    const fixture = immutablePlanEFixture();
    const result = compileV2RendererInput({
      plan: fixture.plan,
      originalRoomImage: "https://example.com/plan-e-room.jpg",
      eligibleCatalogCandidates: fixture.candidates,
    });
    expect(result.wordCount).toBeLessThanOrEqual(325);
    expectFiveCompleteSections(result.prompt);
    expect(result.prompt).toMatch(/petite armless pull-up chair/i);
    expect(result.prompt).toMatch(
      /petite armless pull-up chair upholstered in muted clay wool-linen with (?:a )?(?:(?:low )?curved back and )?dark walnut legs/i,
    );
    expect(result.prompt).toMatch(/round pedestal table/i);
    expect(result.prompt).toMatch(
      /small round pedestal table in honed mushroom limestone or dark walnut/i,
    );
    expect(result.prompt).toMatch(/sparse asymmetrical branch/i);
    expect(result.prompt).toMatch(
      /tall narrow floor vessel in matte mushroom ceramic with sparse asymmetrical branch/i,
    );
    expect(result.prompt).toMatch(/vertical abstract/i);
    expect(result.prompt).toMatch(/ergonomic task chair/i);
    expect(result.prompt).toMatch(/plug-in task lamp/i);
    expect(result.prompt).toMatch(/center-right.*(?:route|circulation)|(?:route|circulation).*center-right/i);
    expect(result.prompt).not.toMatch(/exemplar|\bPlan [CD]\b|designPurpose|rationale/i);
    expect(result.prompt).not.toMatch(
      /espresso-stained\s+(?:Replace|Remove|Add|Place|Group)\b/i,
    );
    expect(result.prompt).toMatch(
      /(?:Create|Keep styling)[^.]*\b(?:warm|collected|residential|earthy)\b/i,
    );
    expect(result.references.slice(1).map((reference) => reference.productId))
      .toEqual([lampBase.id, lampShade.id]);
    expect(result.semanticSummary.canonicalVisualBrief).toBeDefined();
    expect(result.semanticSummary.collapsedOperationalConcepts?.length).toBeGreaterThan(0);
  });

  it("locks only exact existing objects and keeps clean photography within Plan F's hard budget", () => {
    const fixture = correctedPlanFFixture();
    const result = compileV2RendererInput({
      plan: fixture.plan,
      originalRoomImage: "https://example.com/plan-f-room.jpg",
      eligibleCatalogCandidates: fixture.candidates,
      rendererBehavior: "exact-clean",
    });

    expect(result.wordCount).toBeLessThanOrEqual(325);
    expectFiveCompleteSections(result.prompt);
    expect(result.prompt).toMatch(/EXACT EXISTING OBJECTS/i);
    expect(result.prompt).toMatch(/wood desk, monitor and monitor arm/i);
    expect(result.prompt).toMatch(/exact visible geometry\/proportions\/silhouette\/material-appearance\/position\/orientation\/construction/i);
    expect(result.prompt).toMatch(/no redesign\/restyle\/simplification\/enlarging\/shrinking\/rotation\/substitution\/reinterpretation/i);
    expect(result.prompt).not.toMatch(/EXACT EXISTING OBJECTS[^.]*task chair/i);
    expect(result.prompt).toMatch(/Replace (?:the existing )?white task chair/i);
    for (const prohibited of [
      "film/digital grain/noise/haze",
      "diffusion-filter/matte-film/texture overlays", "vintage treatment",
      "faded/lifted blacks", "painterly softness",
      "painterly softness/atmospheric veil/artificial vignette/heavy grading",
    ]) expect(result.prompt).toContain(prohibited);
    expect(result.prompt).toMatch(/realistic wood\/wool\/linen\/ceramic\/stone texture/i);
    expect(result.prompt).toMatch(/optically clean\/smooth image/i);
    expect(result.prompt).toMatch(/soft daylight/i);
    expect(result.prompt).toMatch(/natural highlight[- ]rolloff/i);
    expect(result.prompt).toMatch(/clean neutral blacks/i);
  });

  it("deduplicates a synthetic rich concept repeated across every reasoning field", () => {
    const repeated = "tall sculptural ficus in a weathered clay vessel beside the garden doors";
    const synthetic: DesignDirectorPlan = {
      ...plan,
      roomType: "living room",
      designIntent: `Create a serene living room with a ${repeated}.`,
      redesignExisting: [`Replace the small plant with a ${repeated}.`],
      designMoves: [{
        instruction: `Balance the room with the ${repeated}.`,
        priority: "primary",
      }],
      supportingDesign: [{
        item: "tall sculptural ficus in a weathered clay vessel",
        placementIntent: "Place beside the garden doors.",
        designPurpose: "Provide organic height and depth.",
      }],
      wholeRoomAssessment: {
        status: "resolved",
        rationale: `The ${repeated} resolves the composition.`,
        compositionAssessment: `The ${repeated} balances the room.`,
      },
    };
    const result = compileV2RendererInput({
      plan: synthetic,
      originalRoomImage: "https://example.com/synthetic-room.jpg",
      eligibleCatalogCandidates: [lampBase, lampShade],
    });
    expect(result.wordCount).toBeLessThanOrEqual(325);
    expectFiveCompleteSections(result.prompt);
    expect(result.prompt.match(/tall sculptural ficus/gi)).toHaveLength(1);
    expect(result.prompt).not.toMatch(/resolves the composition|balances the room|organic height and depth/i);
  });

  it("compiles the immutable paused living-room plan without losing major operations", () => {
    const fixture = rendererBudgetFailureFixture();
    const before = JSON.stringify(fixture.plan);
    const input = {
      plan: fixture.plan,
      originalRoomImage: "https://example.com/immutable-paused-room.jpg",
      eligibleCatalogCandidates: [],
    };

    const first = compileV2RendererInput(input);
    const second = compileV2RendererInput(input);
    const ledger = first.semanticSummary.includedMajorVisualTransformations.join(" ");

    expect(fixture.originalWordCount).toBe(494);
    expect(first.prompt).toBe(second.prompt);
    expect(first.wordCount).toBeLessThanOrEqual(325);
    expect(JSON.stringify(fixture.plan)).toBe(before);
    expectFiveCompleteSections(first.prompt);
    for (const requirement of [
      /EXACT EXISTING OBJECTS[^.]*(?:TV|television)[^.]*poster art[^.]*window with blinds[^.]*track light/i,
      /replace sectional[^.]*mushroom linen[^.]*right-and-back-wall orientation/i,
      /replace pale rug[^.]*textured wool area rug/i,
      /oval coffee table[^.]*warm oak/i,
      /linen curtain panels[^.]*right-wall window/i,
      /plant[^.]*(?:display cabinet is removed|removing adjacent freestanding display cabinet)/i,
      /refinish long low media cabinet[^.]*mushroom-taupe/i,
      /clear right-side circulation/i,
    ]) {
      expect(first.prompt).toMatch(requirement);
      expect(ledger).toMatch(requirement);
    }
  });

  it("preserves every major approved visual outcome under semantic reduction", () => {
    const { plan: approvedPlan, candidates } = approvedFixture();
    const prompt = buildV2RendererPrompt(approvedPlan, candidates);

    expect(prompt).toMatch(/(?:retain|keep|preserve)[^.]*substantial wood desk/i);
    expect(prompt).toMatch(/(?:(?:replace|replacing)[^.]*white task chair[^.]*(?:mushroom|camel)|(?:mushroom|camel)[^.]*task chair)/i);
    expect(prompt).toMatch(/low[^.]*walnut credenza/i);
    expect(prompt).toMatch(/(?:larger|large)[^.]*abstract (?:artwork|art)/i);
    expect(prompt).toMatch(/tall olive tree[^.]*dark clay planter/i);
    expect(prompt).toMatch(/(?:remove|without|no)[^.]*ring light/i);
    expect(prompt).toMatch(/(?:clear|declutter|edited|uncluttered)[^.]*workstation|desktop[^.]*(?:clear|declutter|edited|uncluttered)/i);
    expect(prompt).toMatch(/(?:compact|articulated)[^.]*task lamp/i);
    expect(prompt).toMatch(/(?:open|clear|uninterrupted)[^.]*circulation/i);
  });

  it("fully locks architecture while retaining approved materials and lighting", () => {
    const { plan: approvedPlan, candidates } = approvedFixture();
    const prompt = buildV2RendererPrompt(approvedPlan, candidates);
    const originalRoom = prompt.split("\n\n")[0]!;

    for (const authority of [
      "Image 1", "camera", "crop", "perspective", "room geometry",
      "openings", "ceiling", "permanent architecture", "exactly",
    ]) expect(originalRoom.toLowerCase()).toContain(authority.toLowerCase());

    expect(prompt).toMatch(/teal[^.]*walnut|walnut[^.]*teal/i);
    expect(prompt).toMatch(/mushroom[^.]*woven upholstery/i);
    expect(prompt).toMatch(/(?:dark clay|matte dark ceramic)/i);
    expect(prompt).toMatch(/blackened bronze/i);
    expect(prompt).toMatch(/(?:left-side|side) daylight/i);
    expect(prompt).toMatch(/warm[^.]*ambient/i);
    expect(prompt).toMatch(/focused[^.]*task (?:light|lamp)|task lamp[^.]*focused/i);
    expect(prompt).toMatch(/(?:photorealistic|realistic)[^.]*photograph/i);
  });

  it("maps only the two selected products plus the source image", () => {
    const { plan: approvedPlan, candidates } = approvedFixture();
    const result = compileV2RendererInput({
      plan: approvedPlan,
      originalRoomImage: "https://example.com/approved-room.jpg",
      eligibleCatalogCandidates: candidates,
    });

    expect(result.references).toHaveLength(3);
    expect(result.references.map((reference) => reference.kind)).toEqual([
      "original-room",
      "selected-catalog-product",
      "selected-catalog-product",
    ]);
    expect(result.references.slice(1).map((reference) => reference.productId))
      .toEqual(approvedPlan.catalogSelections.map((selection) => selection.productId));
    expect(result.prompt).toMatch(/Image 2[^.\n]*Ceramic Lamp Base Black/i);
    expect(result.prompt).toMatch(/Image 3[^.\n]*Burlap Tapered Lamp Shade Brown/i);
    expect(result.prompt).toMatch(/(?:exact|faithful)[^.\n]*(?:proportions|materials|texture|finish|construction)|(?:proportions|materials|texture|finish|construction)[^.\n]*(?:exact|faithful)/i);
    expect(result.prompt).toMatch(/(?:lamp|assembled)[^.]*credenza/i);
    expect(result.references).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "supporting-design" }),
    ]));
  });

  it("compiles exactly five sections and enforces only the hard maximum", () => {
    const prompt = buildV2RendererPrompt(plan, [lampBase, lampShade, rejected]);
    expectFiveCompleteSections(prompt);
    const count = prompt.trim().split(/\s+/).length;
    expect(count).toBeLessThanOrEqual(325);
  });

  it("uses only selected references in plan order", () => {
    const result = compileV2RendererInput({
      plan,
      originalRoomImage: "https://example.com/room.jpg",
      eligibleCatalogCandidates: [rejected, lampShade, lampBase],
    });
    expect(result.references.map((reference) => reference.label)).toEqual([
      "Original room authority",
      lampBase.name,
      lampShade.name,
    ]);
    expect(result.prompt).toMatch(/Image 2[^.\n]*Ceramic Lamp Base Black/i);
    expect(result.prompt).toMatch(/Image 3[^.\n]*Burlap Tapered Lamp Shade Brown/i);
    expect(result.prompt).not.toContain(rejected.name);
    expect(result.references).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ productId: rejected.id }),
    ]));
    expect(result.references).toHaveLength(3);
    expect(result.prompt).not.toContain("non-shoppable");
  });

  it("keeps internal identifiers and V1 planning vocabulary out of prose", () => {
    const prompt = buildV2RendererPrompt(plan, [lampBase, lampShade, rejected]);
    for (const forbidden of [
      lampBase.id!, lampShade.id!, rejected.id!, "RoomProgram", "layoutPlan",
      "normalized", "coordinate", "evidence", "validation", "productId",
    ]) expect(prompt).not.toContain(forbidden);
  });

  it("compiles architecture, finishes, function, styling, and photography", () => {
    const prompt = buildV2RendererPrompt(plan, [lampBase, lampShade]);
    expect(prompt).toMatch(/camera[^.\n]*(?:crop|perspective)/i);
    expect(prompt).toMatch(/bone[- ]plaster/i);
    expect(prompt).toMatch(/moss[- ]teal/i);
    expect(prompt).toMatch(/medium walnut/i);
    expect(prompt).toMatch(/right-side circulation/i);
    expect(prompt).toMatch(/tall sculptural olive tree/i);
    expect(prompt).toMatch(/woven floor basket/i);
    expect(prompt).toMatch(/restrained contrast/i);
  });

  it("omits minor operational hardware but keeps a visible cabinet that mentions wires", () => {
    const prompt = buildV2RendererPrompt({
      ...plan,
      supportingDesign: [
        ...plan.supportingDesign,
        {
          item: "adhesive cable raceway, reusable cord wraps, and surge-protector box",
          placementIntent: "Install beneath the desktop and down the rear leg.",
          designPurpose: "route power safely without visible loose cords",
        },
        {
          item: "ventilated printer cabinet",
          placementIntent: "Maintain a printer ventilation gap behind the cabinet.",
          designPurpose: "keep printing supplies operational",
        },
        {
          item: "low fluted walnut cabinet with a discreet rear opening for wires",
          placementIntent: "Place the cabinet against the long wall beside the olive tree.",
          designPurpose: "create a visible storage anchor",
        },
      ],
    }, [lampBase, lampShade]);
    expect(prompt).toMatch(/low fluted walnut cabinet/i);
    expect(prompt).toMatch(/(?:cables|cords|wires)[^.]*concealed|concealed[^.]*(?:cables|cords|wires)/i);
    expect(prompt).toMatch(/printer[^.]*(?:stored|organized|concealed)|(?:stored|organized|concealed)[^.]*printer/i);
    expect(prompt).not.toMatch(/raceway|cord wraps|surge-protector|ventilation gap|cable tray|power strip|cord sleeve|outlet lead/i);
  });

  it("does not hallucinate office contents for a non-office plan", () => {
    const livingPlan: DesignDirectorPlan = {
      roomType: "living room",
      designIntent: "Create a serene collected living room centered on conversation and the garden view.",
      functionalRequirements: ["Maintain a clear path to the garden doors."],
      transformationLevel: "moderate",
      catalogSelections: [],
      catalogDecisions: [],
      supportingDesign: [{
        item: "sculptural ficus in a weathered clay vessel",
        placementIntent: "Place beside the garden doors without narrowing the path.",
        designPurpose: "add organic height",
      }],
      exactExistingObjectsToKeep: [
        { object: "linen sofa", reason: "Primary seating." },
        { object: "stone fireplace", reason: "Permanent focal point." },
      ],
      redesignExisting: [
        "Replace the small print with one broad landscape painting.",
        "Edit the coffee table to a ceramic bowl and two books.",
      ],
      designMoves: [{
        instruction: "Orient the lounge chairs toward the sofa and fireplace.",
        priority: "primary",
      }],
      materialDirection: "Use oat linen, smoked oak, weathered clay, aged brass, and honed limestone.",
      lightingDirection: "Preserve garden daylight and add warm light from the existing floor lamp.",
      stylingDirection: "Keep the room calm, tactile, and lightly layered.",
      negativeDirection: "Do not block the garden doors.",
      wholeRoomAssessment: {
        status: "resolved",
        rationale: "The seating and view are balanced.",
        compositionAssessment: "The room has a clear conversational center.",
      },
    };
    const prompt = buildV2RendererPrompt(livingPlan, []);
    expect(prompt).toMatch(/linen sofa/i);
    expect(prompt).toMatch(/stone fireplace/i);
    expect(prompt).toMatch(/garden doors/i);
    expect(prompt).not.toMatch(/\boffice\b|\bdesk\b|\bworkstation\b|\bprinter\b|\btask chair\b/i);
    expect(prompt.trim().split(/\s+/).length).toBeLessThanOrEqual(325);
  });

  it.each(["bedroom", "living room", "dining room", "home office"])(
    "promotes exact-object locking and clean photography for every room type: %s",
    (roomType) => {
      const roomPlan: DesignDirectorPlan = {
        ...plan,
        roomType,
        designIntent: `Create a softly luminous, contemporary residential ${roomType} with balanced visual weight.`,
        functionalRequirements: ["Maintain clear circulation and preserve the room's useful existing furnishings."],
        catalogSelections: [],
        catalogDecisions: [],
        supportingDesign: [{
          item: "sculptural organic vessel in matte clay",
          placementIntent: "Place near the primary visual mass without narrowing circulation.",
          designPurpose: "Add organic counterpoint and soften rectilinear forms.",
        }],
        exactExistingObjectsToKeep: [{ object: "existing substantial wood table", reason: "Useful visible anchor." }],
        redesignExisting: ["Replace the small print with one larger abstract artwork on the main wall."],
        designMoves: [{ instruction: "Balance primary and secondary visual masses while preserving negative space.", priority: "primary" }],
        materialDirection: "Counterbalance the existing wood with tactile light and mid-tone materials in low-sheen finishes.",
        lightingDirection: "Use soft natural illumination with warm-neutral light, gentle dimensional shadows, gradual light-to-shadow transitions, and realistic exposure.",
        stylingDirection: "Keep the composition collected, residential, and uncluttered.",
        negativeDirection: "Do not add architectural lighting infrastructure.",
      };
      const result = compileV2RendererInput({
        plan: roomPlan,
        originalRoomImage: `https://example.com/${roomType.replace(/\s+/g, "-")}.jpg`,
        eligibleCatalogCandidates: [],
      });

      expect(result.wordCount).toBeLessThanOrEqual(325);
      expectFiveCompleteSections(result.prompt);
      expect(result.prompt).toMatch(/EXACT EXISTING OBJECTS.*substantial wood table/i);
      expect(result.prompt).toMatch(/exact visible geometry\/proportions\/silhouette\/material-appearance\/position\/orientation\/construction/i);
      expect(result.prompt).toMatch(/Crisp high-resolution.*optically clean\/smooth image/i);
      expect(result.prompt).not.toMatch(/\b(?:desk|workstation|printer|task chair|monitor)\b/i);
      expect(result.references).toHaveLength(1);
      expect(result.references[0]?.kind).toBe("original-room");
    },
  );

  it("preserves arbitrary major finishes and placements or fails closed explicitly", () => {
    const unusualPlan: DesignDirectorPlan = {
      ...plan,
      redesignExisting: [
        ...plan.redesignExisting,
        "Finish the full-height hearth surround in moonstone terrazzo.",
      ],
      designMoves: [
        ...plan.designMoves,
        {
          instruction: "Suspend the ribbed zinc screen precisely within the north alcove.",
          priority: "primary",
        },
      ],
    };

    let prompt: string;
    try {
      prompt = buildV2RendererPrompt(unusualPlan, [lampBase, lampShade]);
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/budget|cannot|preserv|unsupported|compile/i);
      return;
    }
    expect(prompt).toMatch(/moonstone terrazzo/i);
    expect(prompt).toMatch(/ribbed zinc screen/i);
    expect(prompt).toMatch(/north alcove/i);
    expectFiveCompleteSections(prompt);
    expect(prompt.trim().split(/\s+/).length).toBeLessThanOrEqual(325);
  });

  it.each(["redesignExisting", "designMoves"] as const)(
    "never quietly drops a primary zinc-screen instruction from %s",
    (sourceField) => {
      const instruction = "Clear the wall and install a ribbed zinc screen.";
      const edgePlan: DesignDirectorPlan = {
        ...plan,
        ...(sourceField === "redesignExisting"
          ? { redesignExisting: [...plan.redesignExisting, instruction] }
          : {
            designMoves: [
              ...plan.designMoves,
              { instruction, priority: "primary" as const },
            ],
          }),
      };
      const prompt = compileOrExpectExplicitFailure(edgePlan, [lampBase, lampShade]);
      if (prompt === null) return;

      expect(prompt).toMatch(/ribbed zinc screen/i);
      expect(prompt).toMatch(/(?:clear|cleared|empty)[^.]*wall/i);
      expect(prompt.trim().split(/\s+/).length).toBeLessThanOrEqual(325);
    },
  );

  it("keeps a major sofa replacement and its specific wall placement under pressure", () => {
    const { plan: approvedPlan, candidates } = approvedFixture();
    const pressuredPlan: DesignDirectorPlan = {
      ...approvedPlan,
      supportingDesign: [
        ...approvedPlan.supportingDesign,
        {
          item: "full-length channel-tufted camel sofa",
          placementIntent: "Replace the underscaled loveseat specifically on the west wall.",
          designPurpose: "establish the room's primary seating composition",
        },
      ],
    };
    const prompt = compileOrExpectExplicitFailure(pressuredPlan, candidates);
    if (prompt === null) return;

    expect(prompt).toMatch(/channel-tufted camel sofa/i);
    expect(prompt).toMatch(/(?:sofa|loveseat)[^.]*west wall|west wall[^.]*(?:sofa|loveseat)/i);
    expect(prompt.trim().split(/\s+/).length).toBeLessThanOrEqual(325);
  });

  it("keeps a visible credenza while dropping its integrated cable hardware", () => {
    const edgePlan: DesignDirectorPlan = {
      ...plan,
      supportingDesign: [
        ...plan.supportingDesign,
        {
          item: "low walnut credenza with integrated cable management",
          placementIntent: "Place along the right wall beneath the abstract artwork.",
          designPurpose: "anchor the visible storage composition",
        },
      ],
    };
    const prompt = buildV2RendererPrompt(edgePlan, [lampBase, lampShade]);

    expect(prompt).toMatch(/low walnut credenza/i);
    expect(prompt).toMatch(/right wall|beneath the abstract artwork/i);
    expect(prompt).not.toMatch(/integrated cable management/i);
  });

  it("pairs reversed selected base and shade references with their source images", () => {
    const reversedPlan: DesignDirectorPlan = {
      ...plan,
      catalogSelections: [...plan.catalogSelections].reverse(),
    };
    const result = compileV2RendererInput({
      plan: reversedPlan,
      originalRoomImage: "https://example.com/room.jpg",
      eligibleCatalogCandidates: [lampBase, lampShade],
    });

    expect(result.references.map((reference) => reference.source)).toEqual([
      "https://example.com/room.jpg",
      lampShade.imageUrls![0],
      lampBase.imageUrls![0],
    ]);
    expect(result.references.map((reference) => reference.label)).toEqual([
      "Original room authority",
      lampShade.name,
      lampBase.name,
    ]);
    expect(result.prompt).toMatch(/Image 2[^.\n]*Burlap Tapered Lamp Shade Brown/i);
    expect(result.prompt).toMatch(/Image 3[^.\n]*Ceramic Lamp Base Black/i);
  });

  it("preserves primary cabinet placement while omitting a harmless ventilation clause", () => {
    const edgePlan: DesignDirectorPlan = {
      ...plan,
      supportingDesign: [
        ...plan.supportingDesign,
        {
          item: "tall fluted walnut printer cabinet",
          placementIntent: "Place the cabinet on the east wall beside the doorway, with a printer ventilation gap behind it.",
          designPurpose: "provide a visible storage anchor",
        },
      ],
    };
    const prompt = buildV2RendererPrompt(edgePlan, [lampBase, lampShade]);

    expect(prompt).toMatch(/tall fluted walnut printer cabinet/i);
    expect(prompt).toMatch(/(?:cabinet|printer)[^.]*east wall|east wall[^.]*(?:cabinet|printer)/i);
    expect(prompt).toMatch(/(?:cabinet|printer)[^.]*doorway|doorway[^.]*(?:cabinet|printer)/i);
    expect(prompt).not.toMatch(/printer ventilation|ventilation gap/i);
  });

  it("logs only the redacted reference manifest", () => {
    const compilation = compileV2RendererInput({
      plan,
      originalRoomImage: "https://example.com/room.jpg",
      eligibleCatalogCandidates: [lampBase, lampShade],
    });
    const info = vi.fn();
    logV2RendererReferenceManifest(compilation, { info });
    const fields = info.mock.calls[0]![0];
    expect(JSON.stringify(fields)).not.toContain("https://");
    expect(JSON.stringify(fields)).not.toContain(lampBase.id);
    expect(fields.referenceManifest).toEqual(compilation.redactedReferenceManifest);
  });

  it("fails closed when a selected reference is missing", () => {
    expect(() => buildV2RendererPrompt(plan, [lampBase]))
      .toThrow(/missing selected catalog product/i);
  });

  it("fails closed when schema-valid prose contains forbidden metadata", () => {
    expect(() => buildV2RendererPrompt({
      ...plan,
      designIntent: "Create a tailored office using normalized coordinates.",
    }, [lampBase, lampShade])).toThrow(/forbidden metadata term/i);
  });

  it("allows ordinary coordinated design language without treating it as coordinate metadata", () => {
    const prompt = buildV2RendererPrompt({
      ...plan,
      redesignExisting: [
        ...plan.redesignExisting,
        "Replace the bedside tables with a coordinated pair of closed-storage nightstands.",
      ],
    }, [lampBase, lampShade]);
    expect(prompt).toMatch(/coordinated pair/i);
  });

  it("compiles the dense bedroom plan that previously failed renderer preparation", () => {
    const denseBedroomPlan: DesignDirectorPlan = {
      ...plan,
      roomType: "bedroom",
      designIntent: "Create a warm Earthy Modern bedroom with lighter textiles, warm oak, flax linen, restrained deep blue, and collected but uncluttered styling.",
      functionalRequirements: [
        "Preserve clear bedside and window circulation.",
        "Retain practical bedside storage and balanced lighting.",
      ],
      catalogSelections: [],
      catalogDecisions: [],
      exactExistingObjectsToKeep: [
        "metal-framed bed",
        "floating wall shelf",
        "single window on right-wall with curtain rod",
        "Window covering on patterned curtains",
        "ceiling-mounted light fixture",
        "Low-pile neutral beige/gray carpet covering the visible floor area.",
        "wall finish: off-white",
        "Simple white baseboards and standard painted trim; minimal millwork visible.",
        "standard interior walls with no visible built-in storage",
      ].map((object) => ({ object, reason: "Verified source evidence." })),
      supportingDesign: [
        {
          item: "Pair of slim warm-oak nightstands with rounded corners and discreet drawers",
          placementIntent: "Place one tightly on each side of the metal-framed bed, with the slimmer unit on the tighter left circulation side.",
          designPurpose: "Add balanced closed storage.",
        },
        {
          item: "Pair of compact mushroom-toned ceramic table lamps with flax linen shades",
          placementIntent: "Center one lamp on each warm-oak nightstand.",
          designPurpose: "Balance bedside illumination.",
        },
        {
          item: "Layered bone, flax, deep-blue, and clay bed textiles",
          placementIntent: "Dress the metal-framed bed with a tailored bone quilt as the dominant surface, a deep-blue linen coverlet folded across the lower portion, flax pillows, and one clay lumbar cushion.",
          designPurpose: "Lighten the bed while retaining one grounded accent.",
        },
        {
          item: "Solid flax linen curtain panels",
          placementIntent: "Install restrained, floor-length panels on the existing right-wall curtain rod while maintaining access to the existing window covering.",
          designPurpose: "Quiet the window plane.",
        },
        {
          item: "Large horizontal abstract work on textured paper in a thin dark-wood frame",
          placementIntent: "Rest or secure the artwork as the dominant focal element at the floating wall shelf, centered in relation to the bed without altering the shelf or wall geometry.",
          designPurpose: "Create one calm focal work.",
        },
        {
          item: "Small grouping of matte ceramic and aged-brass objects with one restrained leafy branch",
          placementIntent: "Arrange asymmetrically on the floating wall shelf around the larger artwork, preserving generous open space.",
          designPurpose: "Add sparse collected styling.",
        },
      ],
      redesignExisting: [
        "Remove the window-frame wall decor while leaving the floating wall shelf and wall geometry unchanged.",
        "Remove the small potted cactus from the floating wall shelf.",
        "Remove the lantern decor from the floating wall shelf.",
        "Replace the left bedside table with the slimmer of the two coordinated closed-storage nightstands.",
        "Replace the right bedside table with the corresponding coordinated closed-storage nightstand.",
        "Replace the left bedside lamp with one compact mushroom-toned ceramic lamp.",
        "Replace the right bedside lamp with the matching compact mushroom-toned ceramic lamp.",
        "Remove the basket under left bedside table and transfer bedside overflow into the new drawer storage.",
        "Replace the patterned curtains with solid flax linen panels while preserving the existing right-wall window, curtain rod, and privacy covering.",
        "Refine the visible shade finish of the large pendant light with a quiet parchment-linen appearance while preserving its existing ceiling position and electrical connection.",
      ],
      designMoves: [
        { instruction: "Conceal bedside overflow in drawer storage and replace small rustic accessories with fewer, larger, materially distinct accents.", priority: "primary" },
        { instruction: "Preserve clear circulation and access.", priority: "primary" },
      ],
      materialDirection: "Warm oak, flax linen, washed cotton, wool, matte mushroom ceramic, textured paper, and restrained aged brass against the existing black metal frame.",
      stylingDirection: "Keep the composition tailored but relaxed, with controlled textile depth and visible negative space.",
      lightingDirection: "Use the existing window for soft natural illumination moderated by flax linen and the woven blind. Combine a compact parchment ceiling shade with paired warm-neutral bedside lamps for luminous, realistic exposure, gentle dimensional shadows, and no harsh glare or isolated orange pools.",
      negativeDirection: "Do not add an area rug over the existing wall-to-wall carpet.",
    };
    const before = JSON.stringify(denseBedroomPlan);
    const first = compileV2RendererInput({
      plan: denseBedroomPlan,
      originalRoomImage: "https://example.com/dense-bedroom.jpg",
      eligibleCatalogCandidates: [],
    });
    const second = compileV2RendererInput({
      plan: denseBedroomPlan,
      originalRoomImage: "https://example.com/dense-bedroom.jpg",
      eligibleCatalogCandidates: [],
    });

    expect(first.prompt).toBe(second.prompt);
    expect(first.wordCount).toBeLessThanOrEqual(325);
    expect(JSON.stringify(denseBedroomPlan)).toBe(before);
    expectFiveCompleteSections(first.prompt);
    expect(first.prompt).toMatch(/warm-oak nightstands[^.]*each side/i);
    expect(first.prompt).toMatch(/ceramic table lamps[^.]*each[^.]*nightstand/i);
    expect(first.prompt).toMatch(/flax linen curtain panels[^.]*right-wall curtain rod/i);
    expect(first.prompt).toMatch(/horizontal abstract work[^.]*floating wall shelf/i);
    expect(first.prompt).toMatch(/soft window daylight[^.]*paired warm-neutral bedside lamps/i);
  });

  it("compiles the dense media-room plan that previously exceeded the renderer budget", () => {
    const denseMediaRoomPlan: DesignDirectorPlan = {
      ...plan,
      roomType: "living room",
      designIntent: "Transform the gray perimeter-heavy media room into a warm-collected Earthy Modern lounge with a central organic anchor, edited display styling, and softer vertical layers.",
      functionalRequirements: [
        "Maintain sectional seating and clear television sightlines.",
        "Keep central and right-side circulation unobstructed.",
        "Maintain access to the right-side window and blinds.",
      ],
      catalogSelections: [],
      catalogDecisions: [],
      exactExistingObjectsToKeep: [
        "Sectional sofa",
        "long low media cabinet wall unit along left wall",
        "Tall glass-front cabinet",
        "Flat-screen TV",
        "Framed posters",
        "single window on right wall with woven shade",
        "ceiling-mounted track lighting centered overhead",
        "Medium-tone wood plank flooring visible around the rug perimeter.",
        "Simple painted baseboards and clean wall-to-ceiling transitions; no ornate trim visible.",
        "wall finish: off-white",
      ].map((object) => ({ object, reason: "Verified source evidence." })),
      supportingDesign: [
        {
          item: "Large warm-beige vintage-patterned area rug",
          placementIntent: "Replace the existing pale rug and center the new rug between the media cabinetry and sectional, grounding the sectional's front legs while retaining clear circulation along both edges.",
          designPurpose: "Define the floor plane.",
        },
        {
          item: "Low sculptural coffee table in honed light travertine with softly rounded corners",
          placementIntent: "Center it on the rug within easy reach of the sectional while preserving generous clearance around all sides.",
          designPurpose: "Create an organic middle-ground anchor.",
        },
        {
          item: "Full-length flax linen curtain panels on a dark bronze rod",
          placementIntent: "Frame the existing right-wall window while retaining the woven shade as the functional light-control layer.",
          designPurpose: "Add vertical softness.",
        },
        {
          item: "Tall airy olive tree in a matte charcoal ceramic planter",
          placementIntent: "Place it near the back-left transition between the media storage and sectional, clear of the poster grouping and both circulation paths.",
          designPurpose: "Add organic height.",
        },
        {
          item: "Tailored pillow grouping in parchment boucle, deep moss wool, and one clay-colored woven lumbar",
          placementIntent: "Distribute sparingly across the sectional, concentrating the clay accent near the corner and leaving visible upholstery between pillows.",
          designPurpose: "Warm the sofa.",
        },
        {
          item: "Textured mushroom wool throw",
          placementIntent: "Fold loosely over the foreground section of the sofa rather than fully covering the arm and seat.",
          designPurpose: "Add deliberate softness.",
        },
        {
          item: "Large shallow aged-bronze tray with a ceramic vessel and two stacked books",
          placementIntent: "Compose it asymmetrically on the coffee table, leaving most of the stone surface open.",
          designPurpose: "Create one collected table grouping.",
        },
      ],
      redesignExisting: [
        "Replace the current pale rug with a large warm-beige vintage-patterned rug of comparable generous scale.",
        "Refinish the visible media cabinetry in a warm charcoal-mushroom tone and update the existing hardware to restrained aged-brass pulls, preserving the current configuration and dimensions.",
        "Edit the glass cabinets to a small number of grouped ceramics, books, woven boxes, and greenery, leaving portions of each shelf open.",
        "Reframe the existing posters consistently in slim dark-walnut frames with warm off-white mats and align them as one disciplined composition.",
        "Remove the striped pillow, excess gray cushions, and bulky bright throw; replace them with the edited tactile textile grouping.",
        "Conceal loose media cables and keep the long cabinet top largely clear around the television.",
      ],
      designMoves: [
        { priority: "primary", instruction: "Make the coffee table and warmer rug the central middle-ground anchor." },
        { priority: "primary", instruction: "Warm and streamline the media wall with warmer charcoal, restrained metal accents, and edited cabinet contents." },
        { priority: "supporting", instruction: "Use linen curtains and a tall airy plant to introduce vertical softness without obstructing the window or circulation." },
        { priority: "supporting", instruction: "Treat the poster grouping as the personal focal artwork rather than replacing it with generic decor." },
        { priority: "supporting", instruction: "Keep accessory density low and emphasize tactile scale, tonal range, and visible breathing room." },
      ],
      materialDirection: "Balance the existing gray upholstery with flax linen, mushroom wool, parchment boucle, warm walnut, honed light travertine, matte ceramic, aged brass, and restrained charcoal. Use deep moss and clay only as controlled accents; avoid adding more cool gray, glossy finishes, or rustic rattan.",
      stylingDirection: "Favor substantial, quiet groupings over scattered objects while leaving open surfaces and visible upholstery.",
      lightingDirection: "Retain the track fixture but fit it with warm-neutral, high-quality dimmable lamps and aim the heads toward the poster wall, coffee-table plane, and media cabinetry rather than directly at the camera or seating. Combine moderate warm daylight from the existing window with luminous but realistic exposure, gentle dimensional shadows, and natural highlight rolloff; avoid the current harsh ceiling glare and cool cast.",
      negativeDirection: "Do not add secondary seating because it would constrict circulation. Do not add a console or more storage because the left wall already has a long cabinet run. Do not replace the poster grouping with oversized generic artwork. Do not install another major ceiling fixture.",
    };
    const before = JSON.stringify(denseMediaRoomPlan);
    const result = compileV2RendererInput({
      plan: denseMediaRoomPlan,
      originalRoomImage: "https://example.com/dense-media-room.jpg",
      eligibleCatalogCandidates: [],
    });

    expect(result.wordCount).toBeLessThanOrEqual(325);
    expect(JSON.stringify(denseMediaRoomPlan)).toBe(before);
    expectFiveCompleteSections(result.prompt);
    expect(result.prompt).toMatch(/Replace pale rug[^.]*warm-beige vintage-patterned area rug/i);
    expect(result.prompt).toMatch(/coffee table[^.]*honed light travertine/i);
    expect(result.prompt).toMatch(/Refinish media cabinetry[^.]*aged-brass pulls/i);
    expect(result.prompt).toMatch(/Reframe posters[^.]*dark-walnut frames[^.]*off-white mats/i);
    expect(result.prompt).toMatch(/existing track lighting[^.]*moderate warm daylight/i);
    expect(result.prompt).toMatch(/No [^.]*oversized generic artwork/i);
  });

  it("compiles the persisted renderer-retry plan without changing its approved outcomes", () => {
    const retryPlan: DesignDirectorPlan = {
      ...plan,
      roomType: "living room",
      designIntent: "Transform the gray media room into a warm-collected Earthy Modern lounge while retaining useful storage and the sectional footprint.",
      functionalRequirements: [
        "Preserve sectional seating and clear television viewing.",
        "Maintain media and display storage.",
        "Keep both circulation paths unobstructed.",
        "Control daylight at the existing window.",
      ],
      catalogSelections: [],
      catalogDecisions: [],
      exactExistingObjectsToKeep: [
        "Long media cabinet and coordinated glass-front display cabinets",
        "Flat-screen television",
        "Window with woven shade",
        "Ceiling track light",
        "Sectional sofa frame and L-shaped placement",
        "Three personal movie posters",
      ].map((object) => ({ object, reason: "Validated source evidence." })),
      supportingDesign: [
        {
          item: "Low oval coffee table in warm medium oak with a matte finish",
          placementIntent: "Center it within the seating zone while preserving generous clearance along both circulation edges.",
          designPurpose: "Activate the large empty rug plane.",
        },
        {
          item: "Tailored hand-knotted or woven wool rug in flax and warm taupe with restrained rust and charcoal patterning",
          placementIntent: "Replace the washed-out existing rug and anchor the full sectional and coffee-table grouping without overtaking the exposed wood perimeter.",
          designPurpose: "Unite the media wall and seating area.",
        },
        {
          item: "Full-length flax linen-blend drapery on a slim dark bronze rod",
          placementIntent: "Frame the existing window without covering or replacing its woven shade.",
          designPurpose: "Soften the window edge.",
        },
        {
          item: "Large sculptural ceramic vessel with airy olive or eucalyptus branches",
          placementIntent: "Place on the media cabinetry near the transition toward the back wall, clear of the television screen.",
          designPurpose: "Add an organic vertical counterpoint.",
        },
        {
          item: "Edited pillow and throw collection in flax, bark, charcoal, and restrained rust",
          placementIntent: "Distribute asymmetrically across the sectional while leaving upholstery visible.",
          designPurpose: "Warm the sectional.",
        },
        {
          item: "Coffee-table styling group of a shallow stoneware bowl, two art books, and one small dark bronze object",
          placementIntent: "Arrange as one low, offset composition on the coffee table.",
          designPurpose: "Create a collected focal moment.",
        },
      ],
      redesignExisting: [
        "Reupholster or fit the sectional with a tailored warm mushroom performance-linen cover to reduce the cool gray mass while retaining its useful frame and configuration.",
        "Replace the sectional's current mixed pillows and loosely draped pale throw with the edited earthy textile collection; fold the throw neatly over the near arm or corner.",
        "Reframe the three movie posters in matching slim walnut frames with generous warm-white mats, then align them consistently as a deliberate personal-art series.",
        "Restyle the glass-front cabinets sparsely with books, matte ceramics, one woven box, and a small amount of greenery; remove miscellaneous soft items and leave open shelf space.",
        "Replace the media cabinetry's bright knobs with simple aged-brass hardware to warm the gray finish without making the extensive storage visually heavier.",
        "Remove the existing pale rug and keep the exposed hardwood perimeter clean and visible.",
      ],
      designMoves: [
        { priority: "primary", instruction: "Establish the sectional, warmer wool rug, and oval oak coffee table as one cohesive central composition." },
        { priority: "primary", instruction: "Use the reframed poster series as the back-wall focal point." },
        { priority: "supporting", instruction: "Keep cabinetry styling edited and asymmetrical." },
        { priority: "supporting", instruction: "Preserve open circulation along both sides of the rug." },
      ],
      materialDirection: "Warm mushroom performance linen, flax drapery, textured wool, matte medium oak, walnut framing, aged brass, dark bronze, and handmade stoneware.",
      stylingDirection: "Favor broad tactile layers and a few collected objects over small accessories.",
      lightingDirection: "Retain the existing track and aim its heads toward the poster series, coffee-table zone, and display cabinetry. Use warm-neutral lamps with softened output so moderate natural light remains primary, with realistic exposure, gentle dimensional shadows, and no cool cast or harsh glare.",
      negativeDirection: "Do not add secondary seating because the sectional already supplies ample capacity and another chair would narrow circulation or crowd the window. Do not add a console or further storage because the media wall already carries substantial visual and functional weight. Do not replace the track with a chandelier or pendant, as a suspended fixture would compete with the low room composition and reduce directional control. Do not introduce unrelated major artwork; refining the personal poster series produces a more authentic focal wall.",
    };

    const result = compileV2RendererInput({
      plan: retryPlan,
      originalRoomImage: "https://example.com/persisted-retry.jpg",
      eligibleCatalogCandidates: [],
    });

    expect(result.wordCount).toBeLessThanOrEqual(325);
    expect(result.prompt).toMatch(/sectional frame\/L-shaped placement/i);
    expect(result.prompt).toMatch(/approved [^.]*upholstery\/textiles/i);
    expect(result.prompt).toMatch(/aged-brass hardware/i);
    expect(result.prompt).toMatch(/Reframe three movie posters/i);
    expect(result.prompt).toMatch(/No [^.]*replacement chandelier\/pendant/i);
  });

  it.each([
    {
      label: "design intent",
      change: { designIntent: "Create a tailored office using visual evidence." },
    },
    {
      label: "redesign instruction",
      change: { redesignExisting: [...plan.redesignExisting, "Place the desk at stored coordinates."] },
    },
    {
      label: "exact-object label",
      change: {
        exactExistingObjectsToKeep: [
          ...plan.exactExistingObjectsToKeep,
          { object: "chair evidence marker", reason: "Recorded fact." },
        ],
      },
    },
    {
      label: "design move",
      change: {
        designMoves: [
          ...plan.designMoves,
          { instruction: "Position art at normalized coordinates.", priority: "supporting" as const },
        ],
      },
    },
    {
      label: "material direction",
      change: { materialDirection: "Use visual evidence to select the finish palette." },
    },
    {
      label: "styling direction",
      change: { stylingDirection: "Use visual evidence to arrange a quiet desktop." },
    },
    {
      label: "lighting direction",
      change: { lightingDirection: "Use visual evidence for exposure." },
    },
  ])("rejects generic coordinate/evidence prose in $label", ({ change }) => {
    expect(() => buildV2RendererPrompt({
      ...plan,
      ...change,
    }, [lampBase, lampShade])).toThrow(/forbidden metadata term/i);
  });

  it("never raw-truncates over-budget semantic instructions into fragments", () => {
    const longPlan: DesignDirectorPlan = {
      ...plan,
      stylingDirection: `${plan.stylingDirection} ${[
        "Add a hand-thrown bowl beside the notebook.",
        "Keep a folded textile inside the floor basket.",
        "Place one pencil cup beside the monitor.",
        "Leave the center of the work surface open.",
        "Use a small stone tray for loose objects.",
        "Keep the credenza arrangement asymmetrical.",
      ].join(" ")}`,
    };
    let prompt: string;
    try {
      prompt = buildV2RendererPrompt(longPlan, [lampBase, lampShade]);
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/budget|cannot|preserv|compile/i);
      return;
    }
    expect(prompt.trim().split(/\s+/).length).toBeLessThanOrEqual(325);
    expectFiveCompleteSections(prompt);
    expect(prompt).toMatch(/dark-wood desk/i);
    expect(prompt).toMatch(/right-side circulation/i);
    expect(prompt).toMatch(/Image 2[^.\n]*Ceramic Lamp Base Black/i);
    expect(prompt).toMatch(/Image 3[^.\n]*Burlap Tapered Lamp Shade Brown/i);
  });

  it("progressively compresses a dense plan while protecting visible relationships", () => {
    const densePlan: DesignDirectorPlan = {
      ...plan,
      designIntent: "Create a softly luminous, contemporary residential office while counterbalancing the retained dark wood desk with tactile light and mid-tone furnishings.",
      exactExistingObjectsToKeep: [
        { object: "substantial dark wood desk", reason: "Primary workstation." },
        { object: "monitor and monitor arm", reason: "Required equipment." },
      ],
      redesignExisting: [
        "Retain the room's fixed geometry and authoritative architecture: high ceiling, white walls, teal-green paneled wall, natural wood cap, baseboards, visible outlets, and wall-to-wall carpet.",
        "Remove the ring light, loose papers, adapters, excess desktop objects, and trailing cords.",
        "Do not construct, remove, relocate, resize, or simulate any door, window, wall, ceiling plane, panel, trim, outlet, or fixed architectural feature.",
      ],
      supportingDesign: [
        {
          item: "petite armless guest chair in flax wool-linen upholstery with a softly curved back, slim aged-bronze feet, and one muted moss lumbar cushion",
          placementIntent: "Place near the outer-right portion of the paneled wall as a shallow middle ground angled toward the desk.",
          designPurpose: "Create a contemporary residential guest layer.",
        },
        {
          item: "round pedestal table in honed pale mushroom limestone",
          placementIntent: "Place beside the guest chair with removable cable-management hardware routed to an existing outlet.",
          designPurpose: "Counterbalance the dark desk.",
        },
        {
          item: "tall vessel in matte putty ceramic with sparse asymmetrical olive branches",
          placementIntent: "Place behind the guest chair without narrowing circulation.",
          designPurpose: "Create vertical balance.",
        },
        {
          item: "ergonomic task chair in mushroom performance wool with a slim charcoal rolling base",
          placementIntent: "Replace the white task chair at the workstation.",
          designPurpose: "Keep work seating tailored and residential.",
        },
        {
          item: "compact adjustable plug-in task lamp in blackened metal with aged-brass detail",
          placementIntent: "Place at the workstation with cord routing concealed beneath the desk.",
          designPurpose: "Provide focused light.",
        },
        {
          item: "compact flat-front equipment cabinet in pale putty-stained oak with integrated cable openings",
          placementIntent: "Place beside the workstation and conceal waste and office supplies.",
          designPurpose: "Provide quiet storage.",
        },
        {
          item: "large vertical abstract artwork in linen-textured paper in parchment, chalky clay, muted moss, and sparse charcoal marks within a pale oak frame",
          placementIntent: "Replace the small print on the white wall.",
          designPurpose: "Create a light vertical counterweight.",
        },
      ],
      materialDirection: "Treat the existing dark wood desk as the room's established brown content. Counter it with parchment, flax, mushroom, putty, pale limestone, chalky clay, muted moss, and teal-green; use wool-linen, honed stone, matte ceramic accessories, pale closed-grain oak, and restrained blackened metal. Keep finishes tactile and predominantly low-sheen, with the dark catalog lamp serving as a controlled grounding accent.",
      lightingDirection: "Use the selected plug-in catalog lamp with a light shade and a compact plug-in task lamp. Specify warm-neutral bulbs with gentle output, soft dimensional shadows, gradual light-to-shadow transitions, and realistic exposure. Avoid a cool-gray ambient cast and harsh clinical brightness; use no new electrical infrastructure.",
      stylingDirection: "Keep the room collected but disciplined with sparse accessories.",
      negativeDirection: "Do not add an area rug, long console, storage wall, deep lounge seating, ceiling fixture, or hardwired lighting.",
      wholeRoomAssessment: {
        status: "resolved",
        rationale: "Light tactile materials and small dark grounding notes balance the retained desk.",
        compositionAssessment: "Artwork and branches provide vertical balance while open center-right circulation remains visual relief.",
      },
    };
    const first = compileV2RendererInput({
      plan: densePlan,
      originalRoomImage: "https://example.com/dense-room.jpg",
      eligibleCatalogCandidates: [lampBase, lampShade, rejected],
    });
    const second = buildV2RendererPrompt(densePlan, [lampBase, lampShade, rejected]);

    expect(first.wordCount).toBeLessThanOrEqual(325);
    expect(first.prompt).toBe(second);
    expect(first.semanticSummary.compressionSteps.length).toBeGreaterThan(0);
    expectFiveCompleteSections(first.prompt);
    expect(first.prompt).not.toMatch(/Layer Treat|cable-management|cable openings|cord routing|outlet|validation|objective conflict/i);
    expect(first.prompt).toMatch(/substantial dark wood desk/i);
    expect(first.prompt).toMatch(/EXACT EXISTING OBJECTS.*substantial dark wood desk/i);
    expect(first.prompt).toMatch(/teal[- ]green paneling|teal paneling/i);
    expect(first.prompt).toMatch(/primary brown anchor|brown anchor/i);
    expect(first.prompt).toMatch(/warm-neutral illumination/i);
    expect(first.prompt).toMatch(/flax[^.]*guest chair|guest chair[^.]*flax/i);
    expect(first.prompt).toMatch(/pale mushroom limestone/i);
    expect(first.prompt).toMatch(/mushroom[^.]*task chair|task chair[^.]*mushroom/i);
    expect(first.prompt).toMatch(/pale putty-stained oak/i);
    expect(first.prompt).toMatch(/sparse asymmetrical olive branches/i);
    expect(first.prompt).toMatch(/(?:primary brown anchor|brown anchor)/i);
    expect(first.prompt).toMatch(/Counterbalance[^.]*with/i);
    expect(first.prompt).toMatch(/Counterbalance[^.]*with[^.]*parchment/i);
    expect(first.prompt).toMatch(/low-sheen/i);
    expect(first.prompt).toMatch(/warm-neutral illumination/i);
    expect(first.prompt).toMatch(/soft dimensional shadows/i);
    expect(first.prompt).toMatch(/gradual light-to-shadow transitions/i);
    expect(first.prompt).toMatch(/cool-gray ambient cast/i);
    expect(first.prompt).toMatch(/clinical brightness/i);
    expect(first.references.slice(1).map((item) => item.productId))
      .toEqual([lampBase.id, lampShade.id]);
    expect(first.prompt).not.toContain(rejected.name);
  });

  it("preserves an explicit left-side guest grouping instead of inventing a right-side zone", () => {
    const result = compileV2RendererInput({
      plan: {
        ...plan,
        supportingDesign: [
          {
            item: "compact guest chair in flax wool-linen upholstery",
            placementIntent: "Place in the living room's left corner.",
            designPurpose: "Create a guest layer.",
          },
          {
            item: "small side table in pale oak",
            placementIntent: "Place beside the guest chair.",
            designPurpose: "Support the guest seat.",
          },
        ],
      },
      originalRoomImage: "https://example.com/left-room.jpg",
      eligibleCatalogCandidates: [lampBase, lampShade, rejected],
    });

    expect(result.prompt).toMatch(/left corner/i);
    expect(result.prompt).not.toMatch(/right-side middle ground|outer-right middle ground/i);
  });

  it("retains alternate material contrast and atmospheric lighting phrasing", () => {
    const result = compileV2RendererInput({
      plan: {
        ...plan,
        materialDirection: "Keep dark walnut as the tonal anchor. Contrast dark walnut with pale linen and chalk plaster.",
        lightingDirection: "Use natural daylight with warm golden evening illumination, dappled shadows, and dimmable lamps.",
      },
      originalRoomImage: "https://example.com/atmosphere-room.jpg",
      eligibleCatalogCandidates: [lampBase, lampShade, rejected],
    });

    expect(result.prompt).not.toMatch(/Use Keep/i);
    expect(result.prompt).toMatch(/Keep dark walnut as the tonal anchor/i);
    expect(result.prompt).toMatch(/Contrast dark walnut with pale linen and chalk plaster/i);
    expect(result.prompt).toMatch(/warm golden evening illumination/i);
    expect(result.prompt).toMatch(/dappled shadows/i);
    expect(result.prompt).toMatch(/dimmable output/i);
  });

  it("preserves lighting polarity and equivalent material relationship verbs", () => {
    const result = compileV2RendererInput({
      plan: {
        ...plan,
        materialDirection: "Preserve walnut as the dark anchor. Offset its visual weight with pale linen and chalk plaster.",
        lightingDirection: "Use neutral daylight and explicitly prohibit warm amber light and dappled shadows.",
      },
      originalRoomImage: "https://example.com/polarity-room.jpg",
      eligibleCatalogCandidates: [lampBase, lampShade, rejected],
    });

    expect(result.prompt).not.toMatch(/Use Preserve/i);
    expect(result.prompt).toMatch(/Preserve walnut as the dark anchor/i);
    expect(result.prompt).toMatch(/Offset its visual weight with pale linen and chalk plaster/i);
    expect(result.prompt).toMatch(/neutral daylight/i);
    expect(result.prompt).not.toMatch(/Use[^.]*warm amber light|Use[^.]*dappled shadows/i);
  });

  it("does not promote prohibited standard attributes or contrast tails", () => {
    const prohibited = compileV2RendererInput({
      plan: {
        ...plan,
        lightingDirection: "Use neutral daylight. Avoid warm-neutral illumination and soft shadows.",
      },
      originalRoomImage: "https://example.com/prohibited-lighting-room.jpg",
      eligibleCatalogCandidates: [lampBase, lampShade, rejected],
    });
    const contrasted = compileV2RendererInput({
      plan: {
        ...plan,
        lightingDirection: "Use neutral illumination rather than warm amber light.",
      },
      originalRoomImage: "https://example.com/contrast-lighting-room.jpg",
      eligibleCatalogCandidates: [lampBase, lampShade, rejected],
    });

    expect(prohibited.prompt).toMatch(/neutral daylight/i);
    expect(prohibited.prompt).not.toMatch(/with warm-neutral illumination|with soft shadows/i);
    expect(contrasted.prompt).toMatch(/neutral illumination/i);
    expect(contrasted.prompt).not.toMatch(/warm amber light/i);
  });

  it("fails closed when renderer prose names a rejected product", () => {
    expect(() => buildV2RendererPrompt({
      ...plan,
      designIntent: `Center the ${rejected.name} as the design focal point.`,
    }, [lampBase, lampShade, rejected])).toThrow(/rejected product/i);
  });
});