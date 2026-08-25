import type {
  MeasurementIssue,
  RoomMeasurement,
  RoomMeasurementDeliveryPath,
  RoomMeasurementObstacle,
  RoomMeasurementOpening,
  RoomMeasurementWall,
} from "@workspace/db";
import { catalogItems } from "@workspace/db";
import { categoryFrontClearance, FIT_CLEARANCE_RULES } from "./fitCheckRules.js";

export const FIT_STATUSES = [
  "VERIFIED_FIT",
  "COZY_FIT",
  "DOES_NOT_FIT",
  "NOT_VERIFIED",
  "NEEDS_REVIEW",
] as const;
export type FitStatus = (typeof FIT_STATUSES)[number];

export const FIT_LABELS: Record<FitStatus, string> = {
  VERIFIED_FIT: "N+N Verified Fit",
  COZY_FIT: "Cozy Fit",
  DOES_NOT_FIT: "Doesn't Fit This Room",
  NOT_VERIFIED: "Fit Not Verified",
  NEEDS_REVIEW: "Needs Designer Review",
};

export const FIT_DISCLAIMER = "Fit results are based on the room and delivery measurements provided.";

export type RoomMeasurementDraft = {
  roomName: string | null;
  roomType: string | null;
  lengthIn: number | null;
  widthIn: number | null;
  ceilingHeightIn: number | null;
  walls: RoomMeasurementWall[];
  doors: RoomMeasurementOpening[];
  windows: RoomMeasurementOpening[];
  obstacles: RoomMeasurementObstacle[];
  deliveryPath: RoomMeasurementDeliveryPath;
  photoStorageKeys: string[];
  walkthroughVideoStorageKey: string | null;
  confirmed: boolean;
};

export type FitCheckPlacement = {
  xIn: number;
  yIn: number;
  rotationDeg?: number;
  mainWalkwayIn?: number | null;
  secondaryWalkwayIn?: number | null;
  frontClearanceIn?: number | null;
  sideClearanceIn?: number | null;
  backClearanceIn?: number | null;
};

export type FitCheckResult = {
  status: FitStatus;
  label: string;
  reasons: string[];
  productId: string;
  disclaimer: string;
};

const EMPTY_DELIVERY_PATH: RoomMeasurementDeliveryPath = {
  doorwayWidthIn: null,
  hallwayWidthIn: null,
  stairWidthIn: null,
};

const MAX_INCHES = 1000;

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  return typeof value === "number" && Number.isFinite(value) ? value : NaN;
}

function cleanOpening(value: unknown, index: number): RoomMeasurementOpening {
  const source = (value ?? {}) as Record<string, unknown>;
  const swing = source.swing;
  return {
    id: typeof source.id === "string" && source.id ? source.id : `opening-${index + 1}`,
    wallId: typeof source.wallId === "string" ? source.wallId : "",
    offsetIn: nullableNumber(source.offsetIn),
    widthIn: nullableNumber(source.widthIn),
    heightIn: nullableNumber(source.heightIn),
    sillHeightIn: nullableNumber(source.sillHeightIn),
    swing: ["in", "out", "left", "right", "none"].includes(String(swing))
      ? swing as RoomMeasurementOpening["swing"]
      : null,
  };
}

function cleanObstacle(value: unknown, index: number): RoomMeasurementObstacle {
  const source = (value ?? {}) as Record<string, unknown>;
  return {
    id: typeof source.id === "string" && source.id ? source.id : `obstacle-${index + 1}`,
    type: typeof source.type === "string" ? source.type : "other",
    label: typeof source.label === "string" ? source.label : "",
    wallId: typeof source.wallId === "string" ? source.wallId : null,
    offsetIn: nullableNumber(source.offsetIn),
    xIn: nullableNumber(source.xIn),
    yIn: nullableNumber(source.yIn),
    widthIn: nullableNumber(source.widthIn),
    depthIn: nullableNumber(source.depthIn),
    heightIn: nullableNumber(source.heightIn),
  };
}

function cleanDraft(input: unknown): RoomMeasurementDraft {
  const source = (input ?? {}) as Record<string, unknown>;
  const list = (value: unknown) => Array.isArray(value) ? value : [];
  const delivery = (source.deliveryPath ?? {}) as Record<string, unknown>;
  return {
    roomName: typeof source.roomName === "string" && source.roomName.trim() ? source.roomName.trim() : null,
    roomType: typeof source.roomType === "string" && source.roomType.trim() ? source.roomType.trim() : null,
    lengthIn: nullableNumber(source.lengthIn),
    widthIn: nullableNumber(source.widthIn),
    ceilingHeightIn: nullableNumber(source.ceilingHeightIn),
    walls: list(source.walls).map((wall, index) => {
      const value = (wall ?? {}) as Record<string, unknown>;
      return {
        id: typeof value.id === "string" && value.id ? value.id : `wall-${index + 1}`,
        label: typeof value.label === "string" ? value.label : `Wall ${index + 1}`,
        lengthIn: nullableNumber(value.lengthIn),
      };
    }),
    doors: list(source.doors).map(cleanOpening),
    windows: list(source.windows).map(cleanOpening),
    obstacles: list(source.obstacles).map(cleanObstacle),
    deliveryPath: {
      doorwayWidthIn: nullableNumber(delivery.doorwayWidthIn),
      hallwayWidthIn: nullableNumber(delivery.hallwayWidthIn),
      stairWidthIn: nullableNumber(delivery.stairWidthIn),
    },
    photoStorageKeys: list(source.photoStorageKeys).filter((key): key is string => typeof key === "string" && key.length > 0).slice(0, 4),
    walkthroughVideoStorageKey:
      typeof source.walkthroughVideoStorageKey === "string" && source.walkthroughVideoStorageKey
        ? source.walkthroughVideoStorageKey
        : null,
    confirmed: source.confirmed === true,
  };
}

function addIssue(issues: MeasurementIssue[], field: string, message: string, severity: MeasurementIssue["severity"] = "error") {
  issues.push({ field, message, severity });
}

function validatePositive(value: number | null, field: string, label: string, issues: MeasurementIssue[], required: boolean) {
  if (value === null) {
    if (required) addIssue(issues, field, `${label} is required.`);
    return;
  }
  if (!Number.isFinite(value) || value <= 0) {
    addIssue(issues, field, `${label} must be greater than 0.`);
  } else if (value > MAX_INCHES) {
    addIssue(issues, field, `${label} appears unusually large. Check the value in inches.`);
  } else if (value < 4) {
    addIssue(issues, field, `${label} appears unusually small. Check the value in inches.`, "warning");
  }
}

export function validateRoomMeasurement(input: unknown, requireSubmission = false): {
  value: RoomMeasurementDraft;
  issues: MeasurementIssue[];
} {
  const value = cleanDraft(input);
  const issues: MeasurementIssue[] = [];

  if (requireSubmission) {
    if (!value.roomName) addIssue(issues, "roomName", "Give this room a name.");
    if (!value.roomType) addIssue(issues, "roomType", "Choose a room type.");
  }
  validatePositive(value.lengthIn, "lengthIn", "Room length", issues, requireSubmission);
  validatePositive(value.widthIn, "widthIn", "Room width", issues, requireSubmission);
  validatePositive(value.ceilingHeightIn, "ceilingHeightIn", "Ceiling height", issues, requireSubmission);

  if (requireSubmission && value.walls.length < 4) {
    addIssue(issues, "walls", "Measure all four walls.");
  }
  const wallIds = new Set(value.walls.map(wall => wall.id));
  const longestRoomSide = Math.max(value.lengthIn ?? 0, value.widthIn ?? 0);
  value.walls.forEach((wall, index) => {
    validatePositive(wall.lengthIn, `walls.${index}.lengthIn`, `${wall.label} length`, issues, requireSubmission);
    if (wall.lengthIn !== null && longestRoomSide > 0 && wall.lengthIn > longestRoomSide + 6) {
      addIssue(issues, `walls.${index}.lengthIn`, `${wall.label} is longer than the room dimensions allow. Recheck the wall and room measurements.`);
    }
  });

  const validateOpening = (opening: RoomMeasurementOpening, index: number, kind: string) => {
    if (!opening.wallId || !wallIds.has(opening.wallId)) {
      addIssue(issues, `${kind}.${index}.wallId`, `Choose the wall where this ${kind === "doors" ? "door" : "window"} is located.`);
    }
    validatePositive(opening.offsetIn, `${kind}.${index}.offsetIn`, `${kind} position`, issues, requireSubmission);
    validatePositive(opening.widthIn, `${kind}.${index}.widthIn`, `${kind} width`, issues, requireSubmission);
    validatePositive(opening.heightIn, `${kind}.${index}.heightIn`, `${kind} height`, issues, requireSubmission);
    const wall = value.walls.find(candidate => candidate.id === opening.wallId);
    if (wall?.lengthIn !== null && wall?.lengthIn !== undefined && opening.offsetIn !== null && opening.widthIn !== null &&
      opening.offsetIn + opening.widthIn > wall.lengthIn) {
      addIssue(issues, `${kind}.${index}`, `This ${kind === "doors" ? "door" : "window"} extends beyond the selected wall.`);
    }
  };
  value.doors.forEach((opening, index) => validateOpening(opening, index, "doors"));
  value.windows.forEach((opening, index) => validateOpening(opening, index, "windows"));

  value.obstacles.forEach((obstacle, index) => {
    if (!obstacle.label) addIssue(issues, `obstacles.${index}.label`, "Name this fixed obstacle.");
    validatePositive(obstacle.widthIn, `obstacles.${index}.widthIn`, `${obstacle.label || "Obstacle"} width`, issues, requireSubmission);
    validatePositive(obstacle.depthIn, `obstacles.${index}.depthIn`, `${obstacle.label || "Obstacle"} depth`, issues, requireSubmission);
    if (obstacle.wallId && !wallIds.has(obstacle.wallId)) {
      addIssue(issues, `obstacles.${index}.wallId`, "Choose a valid wall for this obstacle.");
    }
  });

  if (requireSubmission) {
    for (const [key, label] of Object.entries({
      doorwayWidthIn: "Narrowest doorway",
      hallwayWidthIn: "Narrowest hallway",
      stairWidthIn: "Narrowest stair",
    })) {
      validatePositive(value.deliveryPath[key as keyof RoomMeasurementDeliveryPath], key, label, issues, true);
    }
    if (value.photoStorageKeys.length !== 4) {
      addIssue(issues, "photoStorageKeys", "Add four room photos before submitting.");
    }
    if (!value.confirmed) addIssue(issues, "confirmed", "Confirm that these measurements are accurate.");
  }

  return { value, issues };
}

export function feetAndInchesToInches(feet: number, inches: number): number {
  if (!Number.isFinite(feet) || !Number.isFinite(inches) || feet < 0 || inches < 0 || inches >= 12) {
    throw new Error("Feet must be non-negative and inches must be from 0 to 11.");
  }
  return feet * 12 + inches;
}

function overlaps(
  x: number,
  y: number,
  width: number,
  depth: number,
  obstacle: RoomMeasurementObstacle,
): boolean {
  if (obstacle.xIn === null || obstacle.xIn === undefined || obstacle.yIn === null || obstacle.yIn === undefined ||
    obstacle.widthIn === null || obstacle.depthIn === null) return false;
  return x < obstacle.xIn + obstacle.widthIn &&
    x + width > obstacle.xIn &&
    y < obstacle.yIn + obstacle.depthIn &&
    y + depth > obstacle.yIn;
}

export function evaluateFit(
  measurement: Pick<RoomMeasurement, "lengthIn" | "widthIn" | "ceilingHeightIn" | "doors" | "windows" | "obstacles" | "deliveryPath" | "validationErrors">,
  product: Pick<typeof catalogItems.$inferSelect, "id" | "category" | "widthIn" | "depthIn" | "heightIn" | "packagedWidthIn" | "packagedDepthIn" | "packagedHeightIn" | "requiredFrontClearanceIn" | "requiredSideClearanceIn" | "requiredBackClearanceIn">,
  placement: FitCheckPlacement,
): FitCheckResult {
  const reasons: string[] = [];
  const base = { productId: product.id, disclaimer: FIT_DISCLAIMER };
  const missingProductFields = [
    ["width", product.widthIn],
    ["depth", product.depthIn],
    ["height", product.heightIn],
    ["packaged width", product.packagedWidthIn],
    ["packaged depth", product.packagedDepthIn],
    ["packaged height", product.packagedHeightIn],
  ].filter(([, value]) => value === null || value === undefined);
  if (missingProductFields.length > 0) {
    reasons.push(`Product dimensions are missing: ${missingProductFields.map(([label]) => label).join(", ")}.`);
    return { ...base, status: "NOT_VERIFIED", label: FIT_LABELS.NOT_VERIFIED, reasons };
  }

  if ((measurement.validationErrors ?? []).some(issue => issue.severity === "error")) {
    reasons.push("The room measurements contain conflicts that must be corrected before fit can be verified.");
    return { ...base, status: "NEEDS_REVIEW", label: FIT_LABELS.NEEDS_REVIEW, reasons };
  }
  if ((measurement.doors ?? []).length > 0 || (measurement.windows ?? []).length > 0) {
    reasons.push("A designer must review door and window clearances before this placement can be verified.");
    return { ...base, status: "NEEDS_REVIEW", label: FIT_LABELS.NEEDS_REVIEW, reasons };
  }
  if ((measurement.obstacles ?? []).some(obstacle => obstacle.xIn === null || obstacle.xIn === undefined || obstacle.yIn === null || obstacle.yIn === undefined)) {
    reasons.push("Give each fixed obstacle a measured floor position before this placement can be verified.");
    return { ...base, status: "NEEDS_REVIEW", label: FIT_LABELS.NEEDS_REVIEW, reasons };
  }
  if (measurement.widthIn === null || measurement.lengthIn === null || measurement.ceilingHeightIn === null) {
    reasons.push("Overall room length, width, and ceiling height are required.");
    return { ...base, status: "NOT_VERIFIED", label: FIT_LABELS.NOT_VERIFIED, reasons };
  }
  if (Object.values(measurement.deliveryPath).some(value => value === null || value === undefined)) {
    reasons.push("Delivery doorway, hallway, and stair measurements are required.");
    return { ...base, status: "NOT_VERIFIED", label: FIT_LABELS.NOT_VERIFIED, reasons };
  }

  const rotated = placement.rotationDeg === 90;
  const itemWidth = rotated ? product.depthIn! : product.widthIn!;
  const itemDepth = rotated ? product.widthIn! : product.depthIn!;
  const itemHeight = product.heightIn!;
  if (!Number.isFinite(placement.xIn) || !Number.isFinite(placement.yIn) || placement.xIn < 0 || placement.yIn < 0) {
    reasons.push("The proposed placement must start inside the room at a non-negative position.");
    return { ...base, status: "NEEDS_REVIEW", label: FIT_LABELS.NEEDS_REVIEW, reasons };
  }
  if (placement.xIn + itemWidth > measurement.widthIn) {
    reasons.push(`This product ends at ${Math.round(placement.xIn + itemWidth)} inches, beyond the ${measurement.widthIn}-inch room width.`);
  }
  if (placement.yIn + itemDepth > measurement.lengthIn) {
    reasons.push(`This product ends at ${Math.round(placement.yIn + itemDepth)} inches, beyond the ${measurement.lengthIn}-inch room length.`);
  }
  if (itemHeight > measurement.ceilingHeightIn) {
    reasons.push(`This product is ${itemHeight} inches high, taller than the ${measurement.ceilingHeightIn}-inch ceiling.`);
  }
  for (const obstacle of measurement.obstacles ?? []) {
    if (overlaps(placement.xIn, placement.yIn, itemWidth, itemDepth, obstacle)) {
      reasons.push(`The proposed footprint overlaps the fixed obstacle “${obstacle.label || obstacle.type}”.`);
    }
  }

  const packageMax = Math.max(product.packagedWidthIn!, product.packagedDepthIn!, product.packagedHeightIn!);
  const routeMin = Math.min(
    measurement.deliveryPath.doorwayWidthIn!,
    measurement.deliveryPath.hallwayWidthIn!,
    measurement.deliveryPath.stairWidthIn!,
  );
  if (packageMax > routeMin) {
    reasons.push(`The largest packaged dimension is ${packageMax} inches, but the narrowest delivery route is ${routeMin} inches.`);
  }

  const softReasons: string[] = [];
  const checkClearance = (
    value: number | null | undefined,
    preferred: number,
    minimum: number,
    label: string,
  ) => {
    if (value === null || value === undefined) return;
    if (value < minimum) reasons.push(`This leaves a ${value}-inch ${label}; the minimum is ${minimum} inches.`);
    else if (value < preferred) softReasons.push(`This leaves a ${value}-inch ${label}; the preferred clearance is ${preferred} inches.`);
  };
  checkClearance(placement.mainWalkwayIn, FIT_CLEARANCE_RULES.mainWalkway.preferredIn, FIT_CLEARANCE_RULES.mainWalkway.minimumIn, FIT_CLEARANCE_RULES.mainWalkway.label);
  checkClearance(placement.secondaryWalkwayIn, FIT_CLEARANCE_RULES.secondaryWalkway.preferredIn, FIT_CLEARANCE_RULES.secondaryWalkway.minimumIn, FIT_CLEARANCE_RULES.secondaryWalkway.label);
  const categoryRule = categoryFrontClearance(product.category);
  const frontRequirement = product.requiredFrontClearanceIn ?? categoryRule?.preferredIn ?? null;
  if (frontRequirement !== null) {
    checkClearance(placement.frontClearanceIn, frontRequirement, product.requiredFrontClearanceIn ? Math.max(12, frontRequirement - 6) : categoryRule!.minimumIn, categoryRule?.label ?? "front clearance");
  }
  if ((product.requiredSideClearanceIn ?? 0) > 0) {
    checkClearance(placement.sideClearanceIn, product.requiredSideClearanceIn!, Math.max(12, product.requiredSideClearanceIn! - 6), "side clearance");
  }
  if ((product.requiredBackClearanceIn ?? 0) > 0) {
    checkClearance(placement.backClearanceIn, product.requiredBackClearanceIn!, Math.max(3, product.requiredBackClearanceIn! - 3), "back clearance");
  }

  if (reasons.length > 0) {
    return { ...base, status: "DOES_NOT_FIT", label: FIT_LABELS.DOES_NOT_FIT, reasons };
  }
  const missingClearanceFields: string[] = [];
  if (placement.mainWalkwayIn === null || placement.mainWalkwayIn === undefined) missingClearanceFields.push("main walkway");
  if (placement.secondaryWalkwayIn === null || placement.secondaryWalkwayIn === undefined) missingClearanceFields.push("secondary walkway");
  if (frontRequirement !== null && (placement.frontClearanceIn === null || placement.frontClearanceIn === undefined)) {
    missingClearanceFields.push("front clearance");
  }
  if ((product.requiredSideClearanceIn ?? 0) > 0 && (placement.sideClearanceIn === null || placement.sideClearanceIn === undefined)) {
    missingClearanceFields.push("side clearance");
  }
  if ((product.requiredBackClearanceIn ?? 0) > 0 && (placement.backClearanceIn === null || placement.backClearanceIn === undefined)) {
    missingClearanceFields.push("back clearance");
  }
  if (missingClearanceFields.length > 0) {
    return {
      ...base,
      status: "NEEDS_REVIEW",
      label: FIT_LABELS.NEEDS_REVIEW,
      reasons: [`Measure the ${missingClearanceFields.join(", ")} before North + Neighbor can verify this fit.`],
    };
  }
  if (softReasons.length > 0) {
    return { ...base, status: "COZY_FIT", label: FIT_LABELS.COZY_FIT, reasons: softReasons };
  }
  return { ...base, status: "VERIFIED_FIT", label: FIT_LABELS.VERIFIED_FIT, reasons: ["The footprint, clearances, ceiling height, and delivery route meet the available measurements."] };
}