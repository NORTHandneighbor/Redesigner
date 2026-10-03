import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterCatalog, type BrowseProduct } from '@workspace/catalog-browser';
import { budgetTarget, estimateRoomBudget, recommendRoomBudget, type RoomBudgetSettings } from './roomBudget';

const settings: RoomBudgetSettings = { range: '3000-5000', customAmount: '', preference: 'under' };
const p = (id: string, category: string, price?: number | null, extra = {}): BrowseProduct =>
  ({ id, name: `${id} ${category}`, category, price, imageUrl: '/test.svg', imageVerification: { eligibleForRedesign: true }, ...extra });
const catalog = [p('sofa-basic', 'sofa', 1000), p('sofa-target', 'sofa', 2000), p('sofa-premium', 'sofa', 2400),
  p('sofa-expensive', 'sofa', 7000), p('rug', 'rug', 600), p('rug-less', 'rug', 200), p('cabinet', 'cabinet', 800),
  p('bed', 'bed', 1800), p('dresser', 'dresser', 1000), p('unknown', 'chair', null)];
test('ranges use a disclosed whole-room target; custom amounts accept familiar USD notation', () => {
  assert.equal(budgetTarget(settings), 5000);
  assert.equal(budgetTarget({ ...settings, range: '12000plus' }), 12000);
  for (const customAmount of ['3850', '3,850', '$3,850', '3850.50'])
    assert.equal(budgetTarget({ ...settings, range: 'custom', customAmount }), customAmount.endsWith('.50') ? 3850.5 : 3850);
  for (const customAmount of ['', '0', '-1', 'Infinity', '1,2', '5000.001', '1000000001'])
    assert.equal(budgetTarget({ ...settings, range: 'custom', customAmount }), null);
});
test('every supported room distributes the entire budget and accounts for selected prices', () => {
  for (const room of ['living-room', 'bedroom', 'dining-room', 'kitchen', 'bathroom', 'home-office', 'entryway', 'outdoor']) {
    const result = estimateRoomBudget(catalog, ['sofa-basic', 'rug'], room, settings);
    assert.ok(Math.abs(result.allocations.reduce((sum, a) => sum + a.original, 0) - 5000) < .0001);
    assert.ok(Math.abs(result.allocations.reduce((sum, a) => sum + a.remaining, 0) - 3400) < .0001);
    assert.equal(result.total, 1600);
  }
});
test('living rooms favor seating while bedrooms favor beds and casegoods', () => {
  const living = estimateRoomBudget(catalog, [], 'living-room', settings);
  const bedroom = estimateRoomBudget(catalog, [], 'bedroom', settings);
  const allocated = (r: typeof living, g: string) => r.allocations.find(a => a.group === g)!.original;
  assert.ok(allocated(living, 'seating') > allocated(living, 'storage'));
  assert.ok(allocated(bedroom, 'beds') > allocated(bedroom, 'seating'));
  assert.ok(allocated(bedroom, 'storage') > allocated(living, 'storage'));
});
test('splurging on a sofa rebalances the remaining categories without dropping any products', () => {
  const regular = recommendRoomBudget(catalog, catalog, [], 'living-room', settings);
  const result = recommendRoomBudget(catalog, catalog, ['sofa-premium'], 'living-room', settings);
  assert.equal(result.products.length, catalog.length);
  assert.equal(result.total, 2400);
  assert.ok(result.meta.get('sofa-premium')!.splurge);
  assert.ok(result.allocations.find(a => a.group === 'rugs')!.remaining < regular.allocations.find(a => a.group === 'rugs')!.remaining);
  assert.deepEqual([...result.selected], ['sofa-premium']);
});
test('even a product exceeding the total room target remains available', () => {
  const result = recommendRoomBudget(catalog, catalog, [], 'living-room', settings);
  assert.ok(result.products.some(p => p.id === 'sofa-expensive'));
  assert.equal(result.meta.get('sofa-expensive')!.splurge, true);
});
test('preferences change recommended ordering rather than price limits', () => {
  const sofas = catalog.filter(p => p.category === 'sofa');
  const under = recommendRoomBudget(sofas, catalog, [], 'living-room', settings);
  const around = recommendRoomBudget(sofas, catalog, [], 'living-room', { ...settings, preference: 'around' });
  const splurge = recommendRoomBudget(sofas, catalog, [], 'living-room', { ...settings, preference: 'splurge' });
  assert.equal(under.products[0].id, 'sofa-basic');
  assert.equal(around.products[0].id, 'sofa-target');
  assert.ok(splurge.meta.get('sofa-premium')!.recommended);
  assert.ok([...splurge.meta.values()].filter(p => p.label === 'Splurge option').length <= 2);
  assert.deepEqual(new Set(under.products.map(p => p.id)), new Set(around.products.map(p => p.id)));
});
test('unknown, invalid, or missing prices are disclosed separately, not treated as free items', () => {
  const items = [...catalog, p('bad', 'rug', NaN), p('negative', 'rug', -3), p('free', 'decor', 0)];
  const r = estimateRoomBudget(items, ['sofa-basic', 'unknown', 'bad', 'negative', 'missing', 'free'], 'living-room', settings);
  assert.equal(r.total, 1000); assert.equal(r.unknownCount, 3); assert.equal(r.missingCount, 1);
});
test('currency addition uses cents; duplicate IDs cannot inflate the total', () => {
  const r = estimateRoomBudget([p('a', 'rug', .1), p('b', 'rug', .2)], ['a', 'b', 'a'], 'living-room', settings);
  assert.equal(r.total, .3);
});
test('explicit facets and per-item price filters still run before room-budget ranking', () => {
  const items = [p('ivory', 'sofa', 1000, { color: 'Ivory', brand: 'Oak', material: 'Linen', styleTags: ['classic'], widthIn: 84 }),
    p('blue', 'sofa', 2200, { color: 'Blue', brand: 'Oak', material: 'Linen', styleTags: ['classic'], widthIn: 90 })];
  const filtered = filterCatalog(items, { category: 'furniture', color: 'Ivory', brand: 'Oak', material: 'Linen', style: 'classic', maxPrice: 1500, minWidthIn: 80 }, 'living-room');
  const r = recommendRoomBudget(filtered, items, ['blue'], 'living-room', settings);
  assert.deepEqual(r.products.map(p => p.id), ['ivory']);
  assert.equal(r.total, 2200); assert.ok(r.selected.has('blue'));
});
test('lower-price suggestions use matching product kinds, eligibility and current filters', () => {
  const r = recommendRoomBudget(catalog, catalog, ['sofa-expensive'], 'living-room', settings);
  assert.equal(r.alternatives[0].alternative.id, 'sofa-basic');
  assert.equal(r.alternatives[0].saving, 6000);
  const onlyRugs = recommendRoomBudget(catalog.filter(p => p.category === 'rug'), catalog, ['sofa-expensive'], 'living-room', settings);
  assert.equal(onlyRugs.alternatives.length, 0);
});
test('changing budget or room type never mutates selected IDs or catalog data', () => {
  const selected = Object.freeze(['sofa-expensive', 'rug']);
  const frozen = Object.freeze(catalog.map(p => Object.freeze({ ...p })));
  const before = JSON.stringify(frozen);
  for (const range of ['none', 'under1500', '12000plus', 'custom'])
    recommendRoomBudget(frozen, frozen, selected, 'bedroom', { ...settings, range, customAmount: '4000' });
  assert.equal(JSON.stringify(frozen), before);
  assert.deepEqual(selected, ['sofa-expensive', 'rug']);
});