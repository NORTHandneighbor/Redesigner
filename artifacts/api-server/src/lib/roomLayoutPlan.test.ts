import { describe, expect, it } from "vitest";
import {
  describeRoomLayout,
  placementInstruction,
  validateRoomLayoutPlan,
  type LayoutProduct,
} from "./roomLayoutPlan.js";

const carolina: LayoutProduct = {
  id: "carolina",
  name: "Carolina Craft Table",
  category: "table",
  requiredCategory: "activity-table",
  widthIn: 48,
  depthIn: 27,
  heightIn: 24,
};

const cubby: LayoutProduct = {
  id: "cubby",
  name: "Low Toy Cubby",
  category: "storage",
  requiredCategory: "toy-storage",
  widthIn: 42,
  depthIn: 16,
  heightIn: 30,
};

const unsizedStorage: LayoutProduct = {
  id: "variable-storage",
  name: "Cameron Wall Storage System",
  category: "storage",
  requiredCategory: "toy-storage",
  widthIn: null,
  depthIn: null,
  heightIn: null,
};

function roomSummary() {
  return {
    floorAreaSqFt: 144,
    boundaryDescription: "Rectangular playroom with a window wall and clear central floor.",
    walls: ["north-wall", "south-wall", "east-wall", "west-wall"],
    usableWallSpace: ["north-wall left of window", "west-wall"],
    usableFloorSpace: ["north storage zone", "east activity zone", "open center"],
    focalWalls: ["north-wall"],
    circulationPaths: [{ x: 0.42, y: 0, width: 0.16, depth: 0.45 }],
    features: [
      { id: "door", type: "door", label: "entry door", wallId: "south-wall", x: 0.42, y: 0, width: 0.16, depth: 0.18 },
      { id: "window", type: "window", label: "window", wallId: "north-wall", x: 0.35, y: 0.86, width: 0.3, depth: 0.08 },
    ],
  };
}

function deliberatePlayroomPlan() {
  return {
    roomSummary: roomSummary(),
    placements: [
      {
        productId: "cubby",
        intendedZone: "north wall storage zone",
        surface: "floor",
        wallId: "north-wall",
        x: 0.04,
        y: 0.76,
        width: 0.24,
        depth: 0.1,
        orientation: "front-facing",
        frontClearanceIn: 30,
        sideClearanceIn: 12,
        mainWalkwayIn: 36,
        reason: "Keeps toy storage at the perimeter and leaves the center open.",
      },
      {
        productId: "carolina",
        intendedZone: "east craft and activity zone",
        surface: "floor",
        wallId: null,
        x: 0.64,
        y: 0.48,
        width: 0.28,
        depth: 0.18,
        orientation: "left-facing",
        frontClearanceIn: 36,
        sideClearanceIn: 18,
        mainWalkwayIn: 36,
        reason: "Creates a deliberate activity zone with chair pull-out clearance.",
      },
    ],
  };
}

describe("validateRoomLayoutPlan", () => {
  it("keeps wall-anchored storage and Carolina in separate deliberate playroom zones", () => {
    const plan = validateRoomLayoutPlan(deliberatePlayroomPlan(), [cubby, carolina]);

    expect(plan.placements.map((item) => item.productId)).toEqual(["cubby", "carolina"]);
    expect(plan.placements.find((item) => item.productId === "cubby")?.wallId).toBe("north-wall");
    expect(plan.placements.find((item) => item.productId === "carolina")?.frontClearanceIn).toBe(36);
    expect(describeRoomLayout(plan)).toMatch(/Preserve all 1 identified circulation paths/);
    expect(placementInstruction(plan, "carolina")).toMatch(/east craft and activity zone/);
  });

  it("rejects overlap and reduces the product count instead of squeezing products together", () => {
    const raw = deliberatePlayroomPlan();
    raw.placements[1] = {
      ...raw.placements[1],
      x: 0.1,
      y: 0.78,
      width: 0.24,
      depth: 0.1,
    };
    const plan = validateRoomLayoutPlan(raw, [cubby, carolina]);

    expect(plan.placements).toHaveLength(1);
    expect(plan.omittedProducts).toEqual(expect.arrayContaining([
      expect.objectContaining({ productId: "carolina", reason: expect.stringMatching(/overlap/i) }),
    ]));
    expect(plan.validationNotes[0]).toMatch(/product count was reduced/i);
  });

  it("omits a real catalog item whose selected variant has no usable dimensions", () => {
    const raw = deliberatePlayroomPlan();
    raw.placements.push({
      ...raw.placements[0],
      productId: "variable-storage",
      x: 0.7,
    });
    const plan = validateRoomLayoutPlan(raw, [cubby, carolina, unsizedStorage]);

    expect(plan.placements.map((item) => item.productId)).not.toContain("variable-storage");
    expect(plan.omittedProducts).toEqual(expect.arrayContaining([
      expect.objectContaining({ productId: "variable-storage", reason: expect.stringMatching(/specific product size/i) }),
    ]));
  });

  it("rejects activity-table placement that lacks chair and walkway clearance", () => {
    const raw = deliberatePlayroomPlan();
    raw.placements = [raw.placements[1]];
    raw.placements[0].frontClearanceIn = 18;
    expect(() => validateRoomLayoutPlan(raw, [carolina, unsizedStorage]))
      .toThrow(/does not preserve required operating or walking clearance/);
  });
});