export const ink = '#292923', line = '#d9d2bf', panel = '#fbf8ef', danger = '#9b2c1f';
export const card = { background: panel, border: `1px solid ${line}`, borderRadius: 8, padding: 16, marginTop: 16 } as const;
export const btn = { padding: '10px 16px', borderRadius: 8, border: `1px solid ${ink}`, background: ink, color: '#f6f1e4', cursor: 'pointer', font: 'inherit' } as const;
export const ghost = { ...btn, background: 'transparent', color: ink } as const;
export const field = { width: '100%', padding: 8, border: `1px solid ${line}`, borderRadius: 6, font: 'inherit', boxSizing: 'border-box' } as const;
export const img = { display: 'block', width: '100%', height: 'auto', objectFit: 'contain', background: '#f3efe4', border: `1px solid ${line}`, borderRadius: 8 } as const;
export const notice = { padding: 12, background: '#fff6d8', border: '1px solid #d6aa4a', borderRadius: 8 } as const;

export type ProposalItem = {
  productId: string; productName: string; preference: string; placementIntent: string;
  source: 'preference' | 'suggested'; guidance: string[]; warnings: string[];
};
export type Proposal = {
  label: string; notes: string[]; items: ProposalItem[];
  conflicts: Array<{ code: string; productIds: string[]; message: string; blocking: boolean }>;
};
export type Capacity = { required: number; supported: number; withinCapacity: boolean; missingProductIds: string[]; message: string };
export type Status = {
  id: string; status: 'layout-review' | 'prepared' | 'rendering' | 'draft-review-required' | 'stopped' | 'interrupted';
  roomType?: string; direction?: string; error?: string;
  proposal?: Proposal; referenceCapacity?: Capacity;
  products: Array<{ name: string; productId?: string; placementIntent?: string; preference?: string; referenceAvailable?: boolean }>;
};
