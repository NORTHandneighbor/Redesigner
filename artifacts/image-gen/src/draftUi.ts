export const ink = '#292923', line = '#d9d2bf', panel = '#fbf8ef', danger = '#9b2c1f';
export const card = { background: panel, border: `1px solid ${line}`, borderRadius: 8, padding: 16, marginTop: 16 } as const;
export const btn = { padding: '10px 16px', borderRadius: 8, border: `1px solid ${ink}`, background: ink, color: '#f6f1e4', cursor: 'pointer', font: 'inherit' } as const;
export const ghost = { ...btn, background: 'transparent', color: ink } as const;
export const field = { width: '100%', padding: 8, border: `1px solid ${line}`, borderRadius: 6, font: 'inherit', boxSizing: 'border-box' } as const;
export const img = { display: 'block', width: '100%', height: 'auto', objectFit: 'contain', background: '#f3efe4', border: `1px solid ${line}`, borderRadius: 8 } as const;
export const notice = { padding: 12, background: '#fff6d8', border: '1px solid #d6aa4a', borderRadius: 8 } as const;

export type Fit = { status: 'unverified' | 'footprint-verified' | 'conflict'; explanation: string };
export type ProposalItem = {
  productId: string; productName: string; preference: string; placementIntent: string;
  source: 'preference' | 'suggested'; guidance: string[]; warnings: string[];
  zoneId?: string | null; wallId?: string | null; orientation?: string; fit?: Fit;
};
export type Proposal = {
  label: string; notes: string[]; items: ProposalItem[];
  conflicts: Array<{ code: string; productIds: string[]; message: string; blocking: boolean }>;
};
export type Capacity = { required: number; supported: number; withinCapacity: boolean; missingProductIds: string[]; message: string };
export type Obs = { description: string | null; confidence: string; provenance: string };
export type Located = Obs & { id: string; wallId?: string | null; position?: string | null };
export type Analysis = {
  version: number; sourceSha256: string; analyzedAt: string; provider: string;
  observations: {
    visibleWalls: Array<Obs & { id: string; label: string; position: string }>;
    windows: Located[]; doorsAndOpenings: Array<Located & { kind: string }>;
    permanentFeatures: Located[]; ceilingFixtures: Located[]; circulationPaths: Located[];
    usableFurnitureZones: Located[]; focalArea: Obs; unknowns: string[];
  };
};
export type MV = { value: number | null; provenance: string };
export type Effective = {
  roomWidthFt: MV; roomLengthFt: MV; ceilingHeightFt: MV;
  wallWidthsIn: Record<string, MV>; doorWidthsIn: Record<string, MV>; windowWidthsIn: Record<string, MV>;
  zoneDimensionsIn: Record<string, { widthIn: MV; depthIn: MV }>;
};
export type Measurements = {
  roomWidthFt?: number; roomLengthFt?: number; ceilingHeightFt?: number;
  wallWidthsIn?: Record<string, number>; doorWidthsIn?: Record<string, number>; windowWidthsIn?: Record<string, number>;
  zoneDimensionsIn?: Record<string, { widthIn: number; depthIn: number }>;
};
export type Status = {
  id: string; token?: string;
  status: 'analysis-required' | 'analyzing' | 'analysis-failed' | 'layout-review' | 'prepared' | 'rendering' | 'draft-review-required' | 'stopped' | 'interrupted';
  roomType?: string; direction?: string; error?: string; analysisError?: string; architectureRequest?: string;
  proposal?: Proposal; referenceCapacity?: Capacity;
  roomAnalysis?: Analysis; measurements?: Measurements; effectiveMeasurements?: Effective;
  products: Array<{ name: string; productId?: string; placementIntent?: string; preference?: string; referenceAvailable?: boolean }>;
};
/** Parse an optional positive number string. Blank is valid and omitted. */
export function parsePos(s: string, max: number): { v?: number; err?: string } {
  const t = s.trim();
  if (!t) return {};
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return { err: 'Enter a number greater than 0.' };
  if (n > max) return { err: `Must be ${max} or less.` };
  return { v: n };
}
