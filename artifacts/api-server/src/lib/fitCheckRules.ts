export type ClearanceRule = { preferredIn: number; minimumIn: number; label: string };

/** The single source of truth for North + Neighbor fit clearance policy. */
export const FIT_CLEARANCE_RULES = {
  mainWalkway: { preferredIn: 36, minimumIn: 30, label: "main walkway" },
  secondaryWalkway: { preferredIn: 30, minimumIn: 24, label: "secondary walkway" },
  categoryFrontClearance: {
    sofa: { preferredIn: 16, minimumIn: 12, label: "sofa-to-coffee-table clearance" },
    "dining-table": { preferredIn: 36, minimumIn: 30, label: "dining chair pull-out clearance" },
    desk: { preferredIn: 36, minimumIn: 30, label: "desk chair clearance" },
    dresser: { preferredIn: 30, minimumIn: 24, label: "dresser operating clearance" },
    bedside: { preferredIn: 24, minimumIn: 18, label: "bedside access clearance" },
  } as Record<string, ClearanceRule>,
} as const;

export function categoryFrontClearance(category: string): ClearanceRule | null {
  const normalized = category.toLowerCase();
  const found = Object.entries(FIT_CLEARANCE_RULES.categoryFrontClearance)
    .find(([key]) => normalized.includes(key));
  return found?.[1] ?? null;
}