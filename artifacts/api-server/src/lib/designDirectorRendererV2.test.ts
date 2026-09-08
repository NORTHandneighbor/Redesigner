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
  it("fails closed rather than losing real-plan decisions to meet the budget", () => {
    const report = JSON.parse(readFileSync(
      "../../reports/design-director-v2-validation-office-2026-09-08T03-14-35-478Z-9eca11c8.json",
      "utf8",
    ));
    const realPlan = report.finalValidatedDesignDirectorPlan as DesignDirectorPlan;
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
    expect(() => buildV2RendererPrompt(realPlan, candidates))
      .toThrow(/compiler produced 690/);
  });

  it("compiles exactly five sections and stays within the target range", () => {
    const prompt = buildV2RendererPrompt(plan, [lampBase, lampShade, rejected]);
    for (const heading of V2_RENDERER_SECTION_HEADINGS) {
      expect(prompt.match(new RegExp(`^${heading.replace("+", "\\+")}$`, "gm")))
        .toHaveLength(1);
    }
    const count = prompt.trim().split(/\s+/).length;
    expect(count).toBeGreaterThanOrEqual(200);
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
    expect(result.prompt).toContain("Image 2: exact");
    expect(result.prompt).toContain("Image 3: exact");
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
    expect(prompt).toContain("camera, perspective, crop");
    expect(prompt).toContain("warm bone-plaster");
    expect(prompt).toContain("grayed moss-teal");
    expect(prompt).toContain("medium walnut");
    expect(prompt).toContain("right-side circulation");
    expect(prompt).toContain("tall sculptural olive tree");
    expect(prompt).toContain("restrained woven floor basket");
    expect(prompt).toContain("Supporting composition");
    expect(prompt).toContain("restrained contrast");
  });

  it("renders supporting design as composition and translates implementation hardware", () => {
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
      ],
    }, [lampBase, lampShade]);
    expect(prompt).toContain("Place a tall sculptural olive tree");
    expect(prompt).toContain("Keep cables concealed");
    expect(prompt).toContain("printer and office supplies discreetly organized");
    expect(prompt).not.toMatch(/raceway|cord wraps|surge-protector|ventilation gap/i);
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

  it("fails closed when overlong schema-valid prose cannot fit the renderer budget", () => {
    expect(() => buildV2RendererPrompt({
      ...plan,
      designIntent: `Create a tailored office ${"with deliberate layered detail ".repeat(100)}`,
    }, [lampBase, lampShade])).toThrow(/200–325 words/i);
  });

  it("fails closed when renderer prose names a rejected product", () => {
    expect(() => buildV2RendererPrompt({
      ...plan,
      designIntent: `Center the ${rejected.name} as the design focal point.`,
    }, [lampBase, lampShade, rejected])).toThrow(/rejected product/i);
  });
});