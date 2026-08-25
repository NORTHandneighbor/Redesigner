import { describe, expect, it } from "vitest";
import { evaluateFit, validateRoomMeasurement } from "./fitCheck.js";

const measurement = {
  lengthIn: 240,
  widthIn: 180,
  ceilingHeightIn: 108,
  doors: [],
  windows: [],
  obstacles: [],
  deliveryPath: {
    doorwayWidthIn: 42,
    hallwayWidthIn: 44,
    stairWidthIn: 42,
  },
  validationErrors: [],
};

const product = {
  id: "b284364d-23ca-4c69-a11c-283bec011903",
  category: "sofa",
  widthIn: 84,
  depthIn: 36,
  heightIn: 34,
  packagedWidthIn: 40,
  packagedDepthIn: 38,
  packagedHeightIn: 40,
  requiredFrontClearanceIn: null,
  requiredSideClearanceIn: null,
  requiredBackClearanceIn: null,
};

describe("N+N Fit Check evaluator", () => {
  it("returns VERIFIED_FIT only when footprint, clearance, and delivery path pass", () => {
    const result = evaluateFit(measurement, product, {
      xIn: 24,
      yIn: 48,
      mainWalkwayIn: 38,
      secondaryWalkwayIn: 32,
      frontClearanceIn: 16,
    });
    expect(result.status).toBe("VERIFIED_FIT");
    expect(result.label).toBe("N+N Verified Fit");
  });

  it("returns COZY_FIT when a usable walkway is under the preferred clearance", () => {
    const result = evaluateFit(measurement, product, {
      xIn: 24,
      yIn: 48,
      mainWalkwayIn: 32,
      secondaryWalkwayIn: 30,
      frontClearanceIn: 16,
    });
    expect(result.status).toBe("COZY_FIT");
    expect(result.reasons[0]).toContain("32-inch main walkway");
  });

  it("fails with the exact room measurement that cannot contain the product", () => {
    const result = evaluateFit(measurement, product, {
      xIn: 120,
      yIn: 24,
      mainWalkwayIn: 36,
    });
    expect(result.status).toBe("DOES_NOT_FIT");
    expect(result.reasons).toContain("This product ends at 204 inches, beyond the 180-inch room width.");
  });

  it("does not verify an item when package dimensions are missing", () => {
    const result = evaluateFit(measurement, { ...product, packagedHeightIn: null }, {
      xIn: 24,
      yIn: 24,
    });
    expect(result.status).toBe("NOT_VERIFIED");
    expect(result.reasons[0]).toContain("packaged height");
  });

  it("requests designer review if stored measurements already conflict", () => {
    const result = evaluateFit({ ...measurement, validationErrors: [{ field: "doors.0", message: "Door conflicts", severity: "error" as const }] }, product, {
      xIn: 24,
      yIn: 24,
    });
    expect(result.status).toBe("NEEDS_REVIEW");
  });

  it("never verifies a fit from room dimensions alone when clearance data is missing", () => {
    const result = evaluateFit(measurement, product, { xIn: 24, yIn: 24 });
    expect(result.status).toBe("NEEDS_REVIEW");
    expect(result.reasons[0]).toContain("main walkway");
  });

  it("fails closed when a door, window, or unpositioned obstacle can affect the placement", () => {
    const doorResult = evaluateFit({ ...measurement, doors: [{ id: "door", wallId: "wall-1", offsetIn: 0, widthIn: 36, heightIn: 80 }], windows: [] }, product, {
      xIn: 24, yIn: 24, mainWalkwayIn: 36, secondaryWalkwayIn: 30,
    });
    expect(doorResult.status).toBe("NEEDS_REVIEW");
    const obstacleResult = evaluateFit({ ...measurement, doors: [], windows: [], obstacles: [{ id: "fireplace", type: "fireplace", label: "Fireplace", widthIn: 48, depthIn: 12 }] }, product, {
      xIn: 24, yIn: 24, mainWalkwayIn: 36, secondaryWalkwayIn: 30,
    });
    expect(obstacleResult.status).toBe("NEEDS_REVIEW");
  });
});

describe("measurement submission validation", () => {
  it("flags an opening that extends beyond its selected wall", () => {
    const { issues } = validateRoomMeasurement({
      roomName: "Living room",
      roomType: "living-room",
      lengthIn: 180,
      widthIn: 144,
      ceilingHeightIn: 96,
      walls: [
        { id: "wall-1", label: "North", lengthIn: 144 },
        { id: "wall-2", label: "East", lengthIn: 180 },
        { id: "wall-3", label: "South", lengthIn: 144 },
        { id: "wall-4", label: "West", lengthIn: 180 },
      ],
      doors: [{ id: "door-1", wallId: "wall-1", offsetIn: 100, widthIn: 48, heightIn: 80 }],
      windows: [],
      obstacles: [],
      deliveryPath: { doorwayWidthIn: 36, hallwayWidthIn: 36, stairWidthIn: 36 },
      photoStorageKeys: ["1", "2", "3", "4"],
      walkthroughVideoStorageKey: null,
      confirmed: true,
    }, true);
    expect(issues).toContainEqual(expect.objectContaining({ field: "doors.0" }));
  });
});