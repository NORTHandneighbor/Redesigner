import { describe, expect, it } from "vitest";
import { draftUserRendererBodies } from "./draftUserRendererBrief.js";
import { NORTH_NEIGHBOR_LIGHTING } from "./northNeighborDesignerBrief.js";
import type { DesignDirectorPlan } from "./designDirectorPlanV2.js";

const plan = {
  roomType: "living-room",
  designIntent: "Furnish the room with the selected catalog products.",
  catalogSelections: [{ productId: "sofa", role: "sofa", placementIntent: "Place the sofa on the main wall." }],
} as DesignDirectorPlan;

describe("customer-path lighting prompt", () => {
  it("requires whole-scene relighting and does not preserve the original exposure", () => {
    const bodies = draftUserRendererBodies(plan, [{
      name: "Linen sofa", category: "sofa", widthIn: 84, depthIn: 36, heightIn: 32,
    }], [], {
      changeCategories: ["Sofa / sectional"],
      existingItemsToKeep: ["Existing window"],
      roomFacts: [],
      architectureRequest: "",
      productPlacements: ["Replace only the existing sofa with this product."],
    });
    const prompt = bodies.join("\n");
    expect(prompt).toContain(NORTH_NEIGHBOR_LIGHTING);
    expect(prompt).toContain("Relight the whole scene");
    expect(prompt).toContain("Lift shadows and correct exposure");
    expect(prompt).toContain("warm, golden, cozy editorial lighting");
    expect(prompt).toContain("late-afternoon or early-evening ambience");
    expect(prompt).toContain("2700K");
    expect(prompt).toContain("soft contact shadows");
    expect(prompt).toContain("Lift shadows and correct exposure");
    expect(prompt).toContain("Same camera position, same framing, same lens perspective");
    expect(prompt).toContain("Do not zoom out");
    expect(prompt).toContain("Never add, remove, enlarge or move windows, doors, openings, or walls. If no window is visible, do not create one.");
    expect(prompt).toContain("camera position, framing, perspective, windows, doors");
    expect(prompt).toContain("Reproduce each product exactly as in its reference photo");
    expect(prompt).not.toMatch(/bright, airy/i);
    expect(prompt).not.toMatch(/Preserve (?:the )?source lighting|natural illumination and fixed lighting hardware|match the room's light direction|keep them unchanged|same identity, position, scale, and appearance/i);
  });
});
