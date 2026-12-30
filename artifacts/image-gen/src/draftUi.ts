import type { CustomerLayoutProposal, PhotoRoomAnalysis, HomeownerObjectCorrection, HomeownerCorrectionOption } from '@workspace/api-client-react';

export const ink = '#292923', line = '#d9d2bf', panel = '#fbf8ef', danger = '#9b2c1f';
export const card = { background: panel, border: `1px solid ${line}`, borderRadius: 8, padding: 16, marginTop: 16 } as const;
export const btn = { padding: '10px 16px', borderRadius: 8, border: `1px solid ${ink}`, background: ink, color: '#f6f1e4', cursor: 'pointer', font: 'inherit' } as const;
export const ghost = { ...btn, background: 'transparent', color: ink } as const;
export const field = { width: '100%', padding: 8, border: `1px solid ${line}`, borderRadius: 6, font: 'inherit', boxSizing: 'border-box' } as const;
export const img = { display: 'block', width: '100%', height: 'auto', objectFit: 'contain', background: '#f3efe4', border: `1px solid ${line}`, borderRadius: 8 } as const;
export const notice = { padding: 12, background: '#fff6d8', border: '1px solid #d6aa4a', borderRadius: 8 } as const;

export type ProposalItem = CustomerLayoutProposal['items'][number];
export type Fit = NonNullable<ProposalItem['fit']>;
export type Proposal = CustomerLayoutProposal;
export type Capacity = { required: number; supported: number; withinCapacity: boolean; missingProductIds: string[]; message: string };
export type Obs = { description: string | null; confidence: string; provenance: string };
export type Located = Obs & { id: string; wallId?: string | null; position?: string | null };
export type Analysis = PhotoRoomAnalysis;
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
  productDimensionsIn?: Record<string, { widthIn?: number; depthIn?: number; heightIn?: number }>;
};
export type Status = {
  id: string; token?: string; customerProjectId?: string; createdAt?: string;
  status: 'analysis-required' | 'analyzing' | 'analysis-failed' | 'layout-review' | 'prepared' | 'rendering' | 'draft-review-required' | 'stopped' | 'interrupted';
  roomType?: string; direction?: string; error?: string; analysisError?: string; architectureRequest?: string;
  changeCategories?: string[];
  keepCategories?: string[];
  proposal?: Proposal; referenceCapacity?: Capacity;
  roomAnalysis?: Analysis; measurements?: Measurements; effectiveMeasurements?: Effective;
  arrangementRevision?: number;
  omittedProductIds?: string[];
  objectCorrections?: HomeownerObjectCorrection[];
  correctionOptions?: HomeownerCorrectionOption[];
  products: Array<{ name: string; productId?: string; productSource?: 'catalog' | 'customer_find'; placementIntent?: string; preference?: string; referenceAvailable?: boolean; shopUrl?: string | null; price?: number | null; currency?: string | null }>;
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
