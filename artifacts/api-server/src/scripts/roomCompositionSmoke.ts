import {
  buildCompositionRequirements,
  buildPreservationRequirements,
  compositionLogSummary,
  planRoomComposition,
} from "../lib/roomCompositionPlan.js";
import type { CatalogPromptItem, PipelineLogger } from "../lib/interiorRestyle.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";
import type { RoomLayoutPlan } from "../lib/roomLayoutPlan.js";

if (!process.env.REPLICATE_API_TOKEN) {
  throw new Error("REPLICATE_API_TOKEN is not configured");
}

const roomAnalysis: RoomAnalysis = {
  version: 1,
  observedRoomType: "home office",
  shape: "rectangular",
  proportions: "balanced",
  estimatedFloorAreaSqFt: 120,
  estimatedCeilingHeightFt: 9,
  confidence: "high",
  fixedElements: {
    flooring: {
      material: "oak",
      tone: "warm",
      value: "mid",
      description: "warm medium-value oak plank flooring",
    },
    wallFinish: { color: "warm white", value: "light", undertone: "warm" },
    trimAndMillwork: "simple painted trim and a paneled back wall",
    builtIns: [],
    permanentFeatures: ["paneled feature wall"],
  },
  naturalLight: {
    direction: "from a window at camera left",
    strength: "bright",
    quality: "warm",
  },
  openings: { windows: [], doors: [] },
  focalWall: {
    wallId: "back-wall",
    rationale: "The paneled wall is the strongest architectural backdrop.",
  },
  circulationPaths: ["Keep a clear path from the doorway to the workstation."],
  existingFurnishings: ["wood desk", "desktop monitor", "task chair", "laptop"],
  functionCriticalItems: ["desktop monitor", "task chair", "laptop"],
  constraints: ["Do not block doorway circulation."],
  capacity: {
    recommendedPieceCount: { min: 2, max: 4 },
    rationale: "A focused workstation plus restrained support pieces suits the room.",
  },
};

const products: CatalogPromptItem[] = [{
  id: "office-desk-smoke",
  name: "North + Neighbor Warm Oak Writing Desk",
  category: "desk",
  requiredCategory: "desk",
  widthIn: 60,
  depthIn: 30,
  heightIn: 30,
  shoppable: true,
}];

const layoutPlan: RoomLayoutPlan = {
  version: 2,
  label: "VERIFIED LAYOUT",
  verifiedFit: true,
  roomSummary: {
    floorAreaSqFt: 120,
    boundaryDescription: "10 by 12 foot rectangular home office",
    approximateWidthFt: 10,
    approximateDepthFt: 12,
    dimensionSource: "provided",
    dimensionsConfidence: 1,
    walls: [],
    doors: [],
    windows: [],
    closetsBuiltIns: [],
    usableWallSegments: [],
    circulationZones: [{
      id: "door-workstation-path",
      label: "door-to-workstation circulation",
      reason: "Maintain comfortable access to the desk.",
      x: 0,
      y: 0.2,
      width: 0.25,
      depth: 0.7,
    }],
    noPlacementZones: [{
      id: "door-clearance",
      label: "door clearance",
      reason: "Keep the doorway fully unobstructed.",
      x: 0,
      y: 0,
      width: 0.25,
      depth: 0.25,
    }],
    focalWall: {
      wallId: "back-wall",
      reason: "Use the paneled feature wall as the architectural backdrop.",
    },
    recommendedFurnitureZones: [],
    features: [],
  },
  placements: [{
    productId: "office-desk-smoke",
    productName: "North + Neighbor Warm Oak Writing Desk",
    requiredCategory: "desk",
    referenceImageIndex: null,
    preserveExactProductIdentity: true,
    intendedZone: "centered against the paneled back wall",
    zoneId: "workstation-zone",
    surface: "floor",
    wallId: "back-wall",
    orientation: "front-facing",
    x: 0.28,
    y: 0.45,
    width: 0.5,
    depth: 0.21,
    widthIn: 60,
    depthIn: 30,
    heightIn: 30,
    frontClearanceIn: 42,
    sideClearanceIn: 18,
    mainWalkwayIn: 36,
    reason: "Make the desk and feature wall the functional hero.",
    clearanceChecks: {
      front: { requiredIn: 30, plannedIn: 42, passes: true },
      side: { requiredIn: 12, plannedIn: 18, passes: true },
      mainWalkway: { requiredIn: 30, plannedIn: 36, passes: true },
      boundarySafe: true,
      overlapFree: true,
      obstructionFree: true,
    },
  }],
  omittedProducts: [],
  validationNotes: [],
};

const log: PipelineLogger = {
  info: (fields, message) => console.log(JSON.stringify({
    event: "planner_log",
    message,
    fields,
  })),
};

const result = await planRoomComposition({
  roomAnalysis,
  layoutPlan,
  selectedProducts: products,
  roomProgram: null,
  roomType: "home-office",
  styleId: "earthy-modern",
  requirements: buildCompositionRequirements(layoutPlan, products),
  preservationRequirements: buildPreservationRequirements(roomAnalysis),
}, log);

console.log(JSON.stringify({
  event: "room_composition_plan_validated",
  ...compositionLogSummary(result),
  compositionSummary: result.plan.compositionSummary,
}, null, 2));