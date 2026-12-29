import { describe, expect, it } from "vitest";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import { confirmedRoomWindows, isWindowTreatmentProduct, windowInventoryRule } from "./customerArchitectureFit.js";

describe("window evidence for customer curtain picks", () => {
  it("treats an empty window list as no place for curtains", () => {
    const analysis = offlinePhotoAnalysis("a".repeat(64));
    analysis.observations.windows = [];
    expect(confirmedRoomWindows(analysis)).toEqual([]);
    expect(windowInventoryRule(analysis)).toContain("No window is confirmed");
    expect(isWindowTreatmentProduct({ name: "Classic Voile Sheer Curtain Set of 2", category: "curtains" })).toBe(true);
  });

  it("ignores an unsure window and lists a confirmed one", () => {
    const analysis = offlinePhotoAnalysis("b".repeat(64));
    analysis.observations.windows = [{
      id: "window-maybe", wallId: "right-wall", position: "right wall", description: "Possible window",
      confidence: "low", provenance: "visually-estimated", widthIn: null, heightIn: null,
    }];
    expect(confirmedRoomWindows(analysis)).toEqual([]);
    analysis.observations.windows = [{
      id: "window-1", wallId: "back-wall", position: "left part of back wall", description: "One visible window",
      confidence: "high", provenance: "visually-observed", widthIn: null, heightIn: null,
    }];
    expect(windowInventoryRule(analysis)).toContain("Hang curtains and window treatments ONLY on these existing windows.");
    expect(windowInventoryRule(analysis)).toContain("back wall");
  });
});
