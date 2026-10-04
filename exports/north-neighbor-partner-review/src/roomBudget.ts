export type RoomBudgetSettings = { range: string; customAmount: string; preference: 'under' | 'around' | 'splurge' };
export const EMPTY_BUDGET: RoomBudgetSettings = { range: 'none', customAmount: '', preference: 'under' };
export const BUDGET_RANGES = [
  { id: 'under1500', label: 'Under $1,500', target: 1500 },
  { id: '1500-3000', label: '$1,500–$3,000', target: 3000 },
  { id: '3000-5000', label: '$3,000–$5,000', target: 5000 },
  { id: '5000-8000', label: '$5,000–$8,000', target: 8000 },
  { id: '8000-12000', label: '$8,000–$12,000', target: 12000 },
  { id: '12000plus', label: '$12,000+', target: 12000 },
] as const;

export function budgetTarget(settings: RoomBudgetSettings): number | null {
  if (settings.range !== 'custom') return BUDGET_RANGES.find((range) => range.id === settings.range)?.target ?? null;
  const raw = settings.customAmount.trim().replace(/^\$\s*/, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw.replace(/,/g, ''));
  return amount > 0 && amount <= 1_000_000_000 ? amount : null;
}

export const money = (amount: number) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
}).format(amount);

export function estimateRoomBudget(
  products: readonly { id: string; price: number | null }[],
  pickedIds: readonly string[],
  _roomType: string,
  settings: RoomBudgetSettings,
) {
  const selected = new Set(pickedIds);
  let cents = 0;
  let unknownCount = 0;
  let missingCount = 0;
  for (const id of selected) {
    const product = products.find((item) => item.id === id);
    if (!product) { missingCount += 1; continue; }
    if (typeof product.price !== 'number' || !Number.isFinite(product.price) || product.price < 0) {
      unknownCount += 1;
      continue;
    }
    cents += Math.round(product.price * 100);
  }
  const target = budgetTarget(settings);
  const total = cents / 100;
  return { target, total, unknownCount, missingCount, remaining: Math.max(0, (target ?? 0) - total), selected };
}