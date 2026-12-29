import { describe, expect, it } from "vitest";
import { applyCustomerMeasurements } from "./roomAnalysisPhoto.js";
import { proposePhotoAwareRoomLayout } from "./roomLayoutPlan.js";
import { roomTypeFallbackAnalysis } from "./roomTypeFallbackAnalysis.js";

describe("room-type fallback analysis", () => {
  it("plans selected living-room products without inventing room dimensions", () => {
    const analysis = roomTypeFallbackAnalysis("a".repeat(64), "living-room");
    expect(analysis.provider).toBe("room-type-fallback");
    expect(analysis.observations.dimensions).toEqual({ roomWidthFt: null, roomLengthFt: null, ceilingHeightFt: null });
    const proposal = proposePhotoAwareRoomLayout(analysis, applyCustomerMeasurements(analysis, {}), [
      { id: "sofa", name: "Linen sofa", category: "sofa" },
      { id: "curtain", name: "Sheer curtain", category: "curtain" },
      { id: "light", name: "Iron chandelier", category: "chandelier" },
    ]);
    expect(proposal.mode).toBe("photo-aware");
    expect(proposal.items).toHaveLength(3);
    expect(proposal.conflicts.filter(conflict => conflict.blocking)).toEqual([]);
  });
});
