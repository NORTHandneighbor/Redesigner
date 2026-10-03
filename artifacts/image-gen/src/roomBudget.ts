import { classifyProduct, roomProductRank, type BrowseProduct } from '@workspace/catalog-browser';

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
  if (settings.range !== 'custom') return BUDGET_RANGES.find(r => r.id === settings.range)?.target ?? null;
  const raw = settings.customAmount.trim().replace(/^\$\s*/, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw)) return null;
  const n = Number(raw.replace(/,/g, ''));
  return n > 0 && n <= 1_000_000_000 ? n : null;
}
export const money = (n: number) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: Number.isInteger(n) ? 0 : 2,
}).format(n);
export function knownPrice(p: BrowseProduct): number | null {
  return typeof p.price === 'number' && Number.isFinite(p.price) && p.price >= 0 ? p.price : null;
}
type Group = 'seating' | 'beds' | 'storage' | 'tables' | 'rugs' | 'lighting' | 'windows' | 'decor' | 'other';
const GROUPS: Group[] = ['seating', 'beds', 'storage', 'tables', 'rugs', 'lighting', 'windows', 'decor', 'other'];
const GROUP_LABEL: Record<Group, string> = { seating: 'Sofas and seating', beds: 'Beds', storage: 'Storage and casegoods',
  tables: 'Tables and desks', rugs: 'Rugs', lighting: 'Lighting', windows: 'Window treatments', decor: 'Decor', other: 'Other pieces' };
// Planning guides, not constraints or a model-generated room plan. All rows total 100%.
const profiles: Record<string, number[]> = {
  'living-room': [.42, 0, .15, .12, .12, .08, .06, .03, .02],
  bedroom: [.04, .36, .25, .08, .10, .08, .05, .02, .02],
  'dining-room': [.24, 0, .12, .40, .08, .08, .04, .02, .02],
  kitchen: [.15, 0, .40, .25, .03, .10, .03, .02, .02],
  bathroom: [0, 0, .45, 0, .10, .20, .05, .10, .10],
  'home-office': [.25, 0, .20, .40, .05, .06, .02, .01, .01],
  entryway: [.15, 0, .35, .25, .10, .08, .01, .05, .01],
  outdoor: [.40, 0, .05, .30, .10, .08, .01, .04, .02],
};
export function budgetGroup(p: BrowseProduct): Group {
  const c = classifyProduct(p);
  if (c.browseSubcategory === 'beds') return 'beds';
  if (['nightstands', 'dressers'].includes(c.browseSubcategory) || c.browseCategory === 'storage-built-ins') return 'storage';
  if (['sofas-sectionals', 'chairs', 'dining-chairs', 'benches'].includes(c.browseSubcategory)) return 'seating';
  if (['coffee-tables', 'side-tables', 'consoles', 'dining-tables', 'desks'].includes(c.browseSubcategory)) return 'tables';
  if (c.browseCategory === 'rugs') return 'rugs';
  if (c.browseCategory === 'lighting') return 'lighting';
  if (c.browseCategory === 'window-treatments') return 'windows';
  if (c.browseCategory === 'decor') return 'decor';
  return 'other';
}
export function estimateRoomBudget(products: readonly BrowseProduct[], pickedIds: readonly string[], roomType: string, settings: RoomBudgetSettings) {
  const target = budgetTarget(settings), weights = profiles[roomType] ?? profiles['living-room'];
  const spend = Object.fromEntries(GROUPS.map(g => [g, 0])) as Record<Group, number>;
  let cents = 0, unknownCount = 0, missingCount = 0;
  const selected = new Set(pickedIds);
  for (const id of selected) {
    const p = products.find(p => p.id === id);
    if (!p) { missingCount++; continue; }
    const price = knownPrice(p);
    if (price === null) { unknownCount++; continue; }
    cents += Math.round(price * 100); spend[budgetGroup(p)] += Math.round(price * 100) / 100;
  }
  const total = cents / 100;
  const base = Object.fromEntries(GROUPS.map((g, i) => [g, (target ?? 0) * weights[i]])) as Record<Group, number>;
  const residual = Object.fromEntries(GROUPS.map(g => [g, Math.max(0, base[g] - spend[g])])) as Record<Group, number>;
  const residualSum = GROUPS.reduce((s, g) => s + residual[g], 0);
  const remaining = Math.max(0, (target ?? 0) - total);
  const allocations = GROUPS.map(group => ({
    group, label: GROUP_LABEL[group], share: weights[GROUPS.indexOf(group)],
    original: base[group], spent: spend[group],
    remaining: residualSum ? remaining * residual[group] / residualSum : 0,
  }));
  return { target, total, unknownCount, missingCount, remaining, allocations, selected };
}
export function recommendRoomBudget<T extends BrowseProduct>(
  matches: readonly T[], allProducts: readonly BrowseProduct[], pickedIds: readonly string[], roomType: string, settings: RoomBudgetSettings,
) {
  const estimate = estimateRoomBudget(allProducts, pickedIds, roomType, settings);
  const guides = new Map(estimate.allocations.map(a => [a.group, a]));
  const meta = new Map<string, { label: string; splurge: boolean; guide: number; recommended: boolean }>();
  if (estimate.target === null) return { ...estimate, products: [...matches], meta, alternatives: [] as { selected: BrowseProduct; alternative: T; saving: number }[] };
  const guideFor = (p: BrowseProduct) => {
    const g = guides.get(budgetGroup(p))!;
    return estimate.selected.has(p.id) ? g.original : g.remaining;
  };
  const regular = new Set<string>(), premium = new Set<string>();
  const score = (p: BrowseProduct) => {
    const price = knownPrice(p), guide = guideFor(p);
    if (price === null) return 100;
    const ratio = price / Math.max(guide, 1);
    return settings.preference === 'under' ? (price <= guide ? ratio : 2 + ratio)
      : Math.abs(ratio - 1) + (price > guide ? .3 : 0);
  };
  for (const group of GROUPS) {
    const candidates = matches.filter(p => budgetGroup(p) === group && !estimate.selected.has(p.id) && p.imageVerification?.eligibleForRedesign === true && knownPrice(p) !== null);
    const affordable = candidates.filter(p => knownPrice(p)! <= guideFor(p)).sort((a, b) => score(a) - score(b));
    affordable.slice(0, 2).forEach(p => regular.add(p.id));
    if (settings.preference === 'splurge' && premium.size < 2) {
      const p = candidates.filter(p => knownPrice(p)! > guideFor(p) && knownPrice(p)! <= guideFor(p) * 1.3)
        .sort((a, b) => score(a) - score(b))[0];
      if (p) premium.add(p.id);
    }
  }
  for (const p of matches) {
    const price = knownPrice(p), guide = guideFor(p), splurge = price !== null && price > guide;
    meta.set(p.id, { guide, splurge, recommended: regular.has(p.id) || premium.has(p.id),
      label: price === null ? 'Price not yet available' : premium.has(p.id) ? 'Splurge option'
        : splurge ? 'Splurge — above category guide' : regular.has(p.id) ? 'Room-budget pick' : '' });
  }
  const products = matches.map((p, index) => ({ p, index }))
    .sort((a, b) => roomProductRank(a.p, roomType) - roomProductRank(b.p, roomType) ||
      Number(meta.get(b.p.id)?.recommended) - Number(meta.get(a.p.id)?.recommended) ||
      score(a.p) - score(b.p) || a.index - b.index).map(x => x.p);
  const alternatives: { selected: BrowseProduct; alternative: T; saving: number }[] = [];
  for (const id of estimate.selected) {
    const p = allProducts.find(p => p.id === id);
    if (!p || knownPrice(p) === null || (estimate.total <= estimate.target && knownPrice(p)! <= guides.get(budgetGroup(p))!.original)) continue;
    const sub = classifyProduct(p).browseSubcategory;
    const alternative = matches.filter(c => !estimate.selected.has(c.id) && c.imageVerification?.eligibleForRedesign === true &&
      classifyProduct(c).browseSubcategory === sub && knownPrice(c) !== null && knownPrice(c)! < knownPrice(p)!)
      .sort((a, b) => knownPrice(a)! - knownPrice(b)!)[0];
    if (alternative) alternatives.push({ selected: p, alternative, saving: knownPrice(p)! - knownPrice(alternative)! });
  }
  return { ...estimate, products, meta, alternatives: alternatives.slice(0, 3) };
}