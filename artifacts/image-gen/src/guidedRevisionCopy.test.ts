import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GuidedRevisionProduct, GuidedRevisionChange } from '@workspace/api-client-react';
import { CATEGORY_LABEL, ACTION_LABEL_CUSTOMER, sizeInFeet, friendlyRole, formatChange, fitMessages, unchangedRoles } from './guidedRevisionCopy';

const product = (productId: string, name: string, category: string, color = '', widthIn?: number, depthIn?: number): GuidedRevisionProduct =>
  ({ productId, name, category, color, widthIn, depthIn, productSource: 'catalog', variantIds: [], placementIntent: '' });
const sofa = product('sofa', 'Sofa — light beige', 'sofa', 'light beige', 96, 40);
const dark = product('dark', 'Sofa — darker beige', 'sofa', 'darker beige', 96, 40);
const rug = product('rug', 'Stripe Rug — 5 × 7', 'rug', 'cream', 60, 84);
const large = product('large', 'Stripe Rug — 6 × 9', 'rug', 'cream', 72, 108);
const chandelier = product('light', 'Fixed Iron Chandelier', 'chandelier');
const cabinet = product('cabinet', 'Private Find Cabinet', 'cabinet');
const items = [sofa, dark, rug, large, chandelier, cabinet];
const lookup = (id: string) => items.find(p => p.productId === id);
const change = (action: GuidedRevisionChange['action'], productId: string, replacementProductId?: string, text = '') =>
  ({ action, productId, replacementProductId, text });

test('display labels leave stored categories/actions unchanged', () => {
  assert.equal(CATEGORY_LABEL['Storage / cabinetry'], 'Storage');
  assert.equal(CATEGORY_LABEL['Placement / layout'], 'Layout');
  assert.equal(ACTION_LABEL_CUSTOMER.other, 'Another change');
});
test('customer item roles do not expose raw compound taxonomy or internal names', () => {
  assert.deepEqual([sofa, rug, chandelier, cabinet].map(friendlyRole), ['Sofa', 'Rug', 'Chandelier', 'Cabinet']);
  assert.doesNotMatch(friendlyRole(product('unknown', 'internal_object_93823', 'Other')), /93823|internal_object/);
});
test('size labels use actual positive finite dimensions only', () => {
  assert.equal(sizeInFeet(large), '6’ × 9’');
  for (const widthIn of [undefined, 0, -1, NaN, Infinity]) assert.equal(sizeInFeet({ widthIn, depthIn: 108 }), null);
  assert.equal(sizeInFeet({ widthIn: 72 }), null);
});
test('change and history lines are concise and optional notes remain complete', () => {
  const text = 'Keep the existing upholstery texture.\n' + 'A full customer note. '.repeat(35);
  const c = Object.freeze(change('color', 'sofa', 'dark', text));
  const line = formatChange(c, lookup);
  assert.equal(line.label, 'Sofa: darker beige');
  assert.equal(line.short, 'Sofa: darker beige');
  assert.equal(line.note, text.trim());
  assert.equal(c.text, text);
  assert.equal(formatChange(change('larger', 'rug', 'large'), lookup).label, 'Rug: larger size, 6’ × 9’');
  assert.equal(formatChange(change('larger', 'rug', 'large'), lookup).short, 'Rug: 6’ × 9’');
});
test('a chained replacement can derive its role from the frozen replacement metadata', () => {
  assert.equal(formatChange(change('color', 'prior-id', 'dark'), lookup).label, 'Sofa: darker beige');
});
test('unchanged items remain separate from requested changes', () => {
  assert.deepEqual(unchangedRoles([sofa, rug, chandelier, cabinet], ['sofa', 'rug']), ['Chandelier', 'Cabinet']);
});
test('fit translation respects exact names and separates footprint from circulation', () => {
  const check = `${large.name}: measured footprint fits; overall circulation is not verified.`;
  assert.deepEqual(fitMessages([check, `${dark.name}: fit unverified where product or zone measurements are missing.`], [large, dark]),
    ['Rug size fits the measured area', 'Sofa fit still needs confirmation']);
  assert.deepEqual(fitMessages([check], [product('other', 'Stripe Sofa', 'sofa')]), ['Sofa fit still needs confirmation']);
});
test('negative or ambiguous fit evidence never becomes a positive customer claim', () => {
  for (const status of ['does not fit the measured area', 'fit unverified', 'measured footprint does not fit', 'fits an unknown footprint'])
    assert.deepEqual(fitMessages([`${large.name}: ${status}`], [large]), ['Rug fit still needs confirmation']);
  assert.deepEqual(fitMessages([`${large.name}: measured footprint fits`, `${large.name}: fit unverified`], [large]),
    ['Rug fit still needs confirmation']);
});