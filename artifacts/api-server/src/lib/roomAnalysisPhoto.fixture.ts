import type { PhotoRoomAnalysis } from "./roomAnalysisPhoto.js";
/** Offline provider-shaped fixture; never used as runtime fallback data. */
export function offlinePhotoAnalysis(sourceSha256: string): PhotoRoomAnalysis {
  const evidence = { confidence: "high" as const, provenance: "visually-observed" as const };
  return {
    version: 2, sourceSha256, analyzedAt: "2026-10-02T00:00:00.000Z", provider: "offline-mock", policy: "replacement-aware-v1",
    observations: {
      roomType: { ...evidence, description: "living room" },
      visibleWalls: [
        { ...evidence, id: "back-wall", label: "Back wall", position: "back", oppositeWallId: "foreground-wall",
          usableForFurniture: true, widthIn: null, heightIn: null, description: "A solid back wall with a built-in focal feature." },
        { ...evidence, id: "foreground-wall", label: "Foreground wall", position: "foreground", oppositeWallId: "back-wall",
          usableForFurniture: true, widthIn: null, heightIn: null, description: "Part of the foreground wall is visible." },
      ],
      windows: [{ ...evidence, id: "window-1", wallId: "back-wall", position: "left part of back wall", description: "One visible window", widthIn: null, heightIn: null }],
      doorsAndOpenings: [{ ...evidence, id: "entry-1", wallId: "foreground-wall", position: "foreground left", description: "An open passage",
        kind: "passage", widthIn: null, swingsIntoRoom: null }],
      permanentFeatures: [{ ...evidence, id: "built-in-1", wallId: "back-wall", position: "center", description: "Existing built-in shelves" }],
      existingFurniture: [{ ...evidence, id: "old-sofa", wallId: null, position: "center foreground", description: "Existing sofa", productType: "sofa", functionalRole: "seating", zoneId: null }],
      focalArea: { ...evidence, wallId: "back-wall", description: "Back wall built-in feature", kind: "architectural-wall" },
      ceilingGeometry: { description: null, shape: "unknown", confidence: "unknown", provenance: "unknown" },
      ceilingFixtures: [{ ...evidence, id: "fan-1", wallId: null, position: "ceiling center", description: "Existing ceiling fan" }],
      circulationPaths: [{ ...evidence, id: "path-1", wallId: "foreground-wall", position: "left edge", description: "Entry passage into the room" }],
      usableFurnitureZones: [{ ...evidence, id: "main-zone", wallId: "back-wall", position: "center foreground away from the window and entry path",
        description: "Visible main activity area", suitableFor: ["seating", "rug", "console", "supporting", "work", "wall", "storage"], blockedBy: [] }],
      relativeScale: { description: "The focal wall appears wide relative to the opening; physical width is unknown.",
        confidence: "medium", provenance: "visually-estimated" },
      dimensions: { roomWidthFt: null, roomLengthFt: null, ceilingHeightFt: null },
      unknowns: ["Unseen depth, exact wall widths, window sizes and safe circulation widths are unknown."],
    },
  };
}