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
      /petite armless pull-up chair upholstered in muted clay wool-linen with (?:a )?(?:low curved back and )?dark walnut legs/i,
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

  it("fails closed when renderer prose names a rejected product", () => {
    expect(() => buildV2RendererPrompt({
      ...plan,
      designIntent: `Center the ${rejected.name} as the design focal point.`,
    }, [lampBase, lampShade, rejected])).toThrow(/rejected product/i);
  });
});