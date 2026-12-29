import type { PhotoRoomAnalysis } from "./roomAnalysisPhoto.js";

const confirmed = (item: { confidence: string; provenance: string }) =>
  item.provenance === "visually-observed" && (item.confidence === "high" || item.confidence === "medium");

/** Windows the photograph actually shows, with the wall they sit on. Unsure observations do not count. */
export function confirmedRoomWindows(analysis: PhotoRoomAnalysis | undefined) {
  if (!analysis) return [];
  return analysis.observations.windows.filter(window =>
    confirmed(window) && Boolean(window.wallId || window.position));
}

export function confirmedRoomWalls(analysis: PhotoRoomAnalysis | undefined) {
  if (!analysis) return [];
  return analysis.observations.visibleWalls.filter(wall => confirmed(wall));
}

export function isWindowTreatmentProduct(product: { name: string; category: string; productSubcategory?: string | null }) {
  return /\b(curtains?|drapes?|drapery|window treatments?|blinds?|shades?|roman shades?)\b/i
    .test(`${product.name} ${product.category} ${product.productSubcategory ?? ""}`);
}

export function isWallMountedProduct(product: { name: string; category: string; productSubcategory?: string | null }) {
  return /\b(sconces?|wall[- ]lights?|wall[- ]sconces?|curtain rods?)\b/i
    .test(`${product.name} ${product.category} ${product.productSubcategory ?? ""}`);
}

export function windowInventoryRule(analysis: PhotoRoomAnalysis | undefined): string {
  const windows = confirmedRoomWindows(analysis);
  if (!windows.length) {
    return "No window is confirmed in this photograph. Do not add curtains, drapes, shades, blinds, curtain rods, or a window.";
  }
  const listed = windows.map((window, index) => {
    const wall = window.wallId ? window.wallId.replace(/-/g, " ") : "a visible wall";
    const place = window.position ? `, ${window.position}` : "";
    return `window ${index + 1} on the ${wall}${place}`;
  }).join("; ");
  return `Existing windows (${windows.length}): ${listed}. Hang curtains and window treatments ONLY on these existing windows.`;
}

export const WALL_MOUNT_RULE =
  "Hang sconces, curtain rods, art, and mirrors only on walls that are already visible. Do not hang them on a wall, window, or opening that does not exist.";
