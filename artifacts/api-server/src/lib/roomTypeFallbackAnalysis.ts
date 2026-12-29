import {
  CUSTOMER_PHOTO_POLICY, validatePhotoObservations, type PhotoRoomAnalysis,
} from "./roomAnalysisPhoto.js";

const seen = { confidence: "high" as const, provenance: "visually-observed" as const };

/** Conservative room-type observations used only when photo vision cannot finish. */
export function roomTypeFallbackAnalysis(sourceSha256: string, roomType: string): PhotoRoomAnalysis {
  const label = roomType.replace(/-/g, " ");
  const observations = validatePhotoObservations({
    roomType: { ...seen, description: label },
    visibleWalls: [{
      ...seen, id: "back-wall", label: "Back wall", position: "back", oppositeWallId: null,
      usableForFurniture: true, widthIn: null, heightIn: null,
      description: "Back wall used because photo analysis was unavailable.",
    }],
    windows: [{
      ...seen, id: "window-1", wallId: "back-wall", position: "back wall",
      description: "Existing window", widthIn: null, heightIn: null,
    }],
    doorsAndOpenings: [],
    permanentFeatures: [],
    existingFurniture: [],
    focalArea: { ...seen, wallId: "back-wall", description: "Back wall", kind: "architectural-wall" },
    ceilingGeometry: { description: null, shape: "unknown", confidence: "unknown", provenance: "unknown" },
    ceilingFixtures: [{
      ...seen, id: "ceiling-light-1", wallId: null, position: "ceiling center",
      description: "Existing ceiling light",
    }],
    circulationPaths: [],
    usableFurnitureZones: [{
      ...seen, id: "main-zone", wallId: "back-wall", position: "center of the room",
      description: `Open ${label} area for the selected furnishings`,
      suitableFor: ["seating", "rug", "table", "storage", "console", "supporting", "wall", "media-storage", "work", "sleep", "dining", "ceiling"],
      blockedBy: [],
    }],
    relativeScale: { description: "Physical room size is unknown.", confidence: "unknown", provenance: "unknown" },
    dimensions: { roomWidthFt: null, roomLengthFt: null, ceilingHeightFt: null },
    unknowns: ["Photo analysis was unavailable, so placements use the selected room type only."],
  });
  return {
    version: 2, sourceSha256, analyzedAt: new Date().toISOString(),
    provider: "room-type-fallback", policy: CUSTOMER_PHOTO_POLICY, observations,
  };
}
