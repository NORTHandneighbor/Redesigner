import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const products = [
  { id: 'sofa-splurge', name: 'Ivory Linen Sofa', category: 'sofa', price: 2400 },
  { id: 'sofa-value', name: 'Everyday Linen Sofa', category: 'sofa', price: 1400 },
  { id: 'sofa-target', name: 'Tailored Linen Sofa', category: 'sofa', price: 2050 },
  { id: 'sofa-extra', name: 'Premium Linen Sofa', category: 'sofa', price: 4000 },
  { id: 'rug', name: 'Woven Ivory Rug', category: 'rug', price: 650 },
  { id: 'rug-value', name: 'Simple Woven Rug', category: 'rug', price: 350 },
  { id: 'cabinet', name: 'Oak Storage Cabinet', category: 'cabinet', price: 800 },
  { id: 'bed', name: 'Oak Platform Bed', category: 'bed', price: 1800 },
  { id: 'dresser', name: 'Oak Dresser', category: 'dresser', price: 1100 },
  { id: 'lamp', name: 'Ivory Table Lamp', category: 'table-lamp', price: 180 },
  { id: 'pending', name: 'Ivory Accent Chair', category: 'chair', price: null },
].map(p => ({ ...p, brand: 'Oak & Loom', color: 'Ivory', material: 'Linen', styleTags: ['classic'],
  widthIn: 84, depthIn: 36, heightIn: 32, imageUrl: '/image-gen/offline-budget.svg', imageVerification: { eligibleForRedesign: true } }));

test('room budget preview: total-room ranking, retained selections, filters, rebalancing and no live mutations', async ({ page }, info) => {
  const origin = `http://127.0.0.1:${process.env.PW_PORT ?? 4174}`;
  const dir = path.resolve(import.meta.dirname, '../../../screenshots/room-budget-polish/regression', info.project.name.includes('mobile') ? 'mobile' : 'desktop');
  await mkdir(dir, { recursive: true });
  let forbidden = 0;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.route('**/api/**', route => {
    const r = route.request();
    if (r.method() === 'GET' && new URL(r.url()).pathname === '/api/catalog') return route.fulfill({ json: products });
    forbidden++;
    return route.fulfill({ status: 500, json: { error: 'No live project or provider calls are allowed' } });
  });
  await page.route('**/offline-budget.svg', route => route.fulfill({ contentType: 'image/svg+xml', body:
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><rect width="240" height="180" fill="#ede6d7"/><rect x="35" y="75" width="170" height="60" rx="12" fill="#a5aa8c"/><rect x="45" y="60" width="150" height="50" rx="10" fill="#bbb99c"/><text x="120" y="163" text-anchor="middle" fill="#575846" font-size="10">OFFLINE PRODUCT UI FIXTURE</text></svg>' }));
  await page.addInitScript(() => {
    if (!localStorage.getItem('north-neighbor.customer.saved-projects')) localStorage.setItem('north-neighbor.customer.saved-projects', '["protected-project-sentinel"]');
    if (!localStorage.getItem('north-neighbor.customer.last-project')) localStorage.setItem('north-neighbor.customer.last-project', 'protected-project-sentinel');
  });
  await page.goto('customer/budget-preview');
  await expect(page.getByTestId('room-budget-preview-notice')).toBeVisible();
  const budget = page.getByTestId('select-room-budget'), estimate = page.getByTestId('room-budget-estimate');
  const chooseBudget = (range: string) => page.getByTestId(`budget-range-${range}`).click();
  await expect(budget.locator('button')).toHaveText(['Under $1,500', '$1,500–$3,000', '$3,000–$5,000', '$5,000–$8,000', '$8,000–$12,000', '$12,000+', 'Custom']);
  await chooseBudget('3000-5000');
  await page.getByTestId('button-product-sofa-splurge').click();
  await page.getByTestId('button-product-rug').click();
  await page.getByTestId('button-product-cabinet').click();
  await expect(estimate).toContainText('Room total: $3,850 of $5,000');
  await expect(page.getByTestId('budget-badge-sofa-splurge')).toContainText('Splurge');
  await page.getByTestId('room-budget-guides').getByText('How your room budget is shared', { exact: true }).click();
  await expect(page.getByTestId('room-budget-guides')).toContainText('Sofas and seating: $2,100');
  await expect(page.getByTestId('room-budget-guides')).toContainText('Rugs: $600 starting guide · $0 remaining guide');
  await page.getByTestId('room-budget-guides').getByText('How your room budget is shared', { exact: true }).click();
  await page.locator('.rbp-header').screenshot({ path: path.join(dir, '01-preview-introduction.png') });
  await budget.locator('xpath=ancestor::section[1]').screenshot({ path: path.join(dir, '02-room-budget-selector.png') });
  await estimate.screenshot({ path: path.join(dir, '03-running-room-total.png') });
  await page.getByTestId('card-product-sofa-splurge').screenshot({ path: path.join(dir, '04-splurge-product.png') });
  for (const preference of ['around', 'splurge', 'under']) {
    await page.getByTestId('select-budget-preference').selectOption(preference);
    await expect(estimate).toContainText('$3,850 of $5,000');
  }
  await chooseBudget('under1500');
  await expect(page.getByTestId('button-product-sofa-extra')).toBeEnabled(); // Above TOTAL budget; still selectable.
  await expect(page.getByTestId('button-product-sofa-splurge')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('catalog-selection-counter')).toContainText('3 of 12 selected');
  await chooseBudget('custom');
  await page.getByTestId('input-custom-budget').fill('3,400');
  await expect(estimate).toContainText('$3,850 of $3,400');
  await expect(page.getByTestId('room-budget-over-target')).toHaveText('$450 over your target — want us to rebalance a few pieces?');
  await estimate.screenshot({ path: path.join(dir, '05-gentle-over-target.png') });
  const alternatives = page.getByTestId('room-budget-alternatives');
  await alternatives.getByText('Lower-priced options to consider', { exact: true }).click();
  await expect(alternatives).toContainText('Everyday Linen Sofa');
  await expect(alternatives).toContainText('Nothing is switched or removed for you.');
  await alternatives.screenshot({ path: path.join(dir, '06-lower-priced-options.png') });
  await page.getByTestId('budget-compare-sofa-splurge').click();
  await expect(page.getByTestId('card-product-sofa-value')).toHaveClass(/rb-compare/);
  await expect(page.getByTestId('catalog-selection-counter')).toContainText('3 of 12 selected');
  await page.getByTestId('select-browse-room-type').selectOption('bedroom');
  await page.getByTestId('room-budget-guides').getByText('How your room budget is shared', { exact: true }).click();
  await expect(page.getByTestId('room-budget-guides')).toContainText('Beds: $1,224');
  await expect(page.getByTestId('catalog-selection-counter')).toContainText('3 of 12 selected');
  await page.getByTestId('room-budget-guides').screenshot({ path: path.join(dir, '07-bedroom-allocation.png') });
  await page.getByTestId('room-budget-guides').getByText('How your room budget is shared', { exact: true }).click();
  await page.getByTestId('select-browse-room-type').selectOption('living-room');
  await page.getByTestId('chip-category-rugs').click();
  await expect(page.getByTestId('card-product-sofa-splurge')).toHaveCount(0);
  await expect(estimate).toContainText('$3,850 of $3,400');
  await page.getByTestId('chip-category-all').click();
  await page.getByTestId('button-catalog-filters').click();
  await page.getByTestId('select-filter-color').selectOption('Ivory');
  await page.getByTestId('select-filter-style').selectOption('classic');
  await page.getByTestId('select-filter-brand').selectOption('Oak & Loom');
  await page.getByTestId('select-filter-material').selectOption('Linen');
  await page.getByTestId('input-filter-minWidthIn').fill('80');
  await page.getByTestId('input-filter-maxPrice').fill('1000');
  await page.getByTestId('button-close-filters').click();
  await expect(page.getByTestId('card-product-sofa-splurge')).toHaveCount(0);
  await expect(page.getByTestId('card-product-rug')).toBeVisible();
  await expect(estimate).toContainText('$3,850 of $3,400');
  await page.getByTestId('button-reset-filters').click();
  await page.getByTestId('input-custom-budget').fill('-1');
  await expect(page.getByRole('alert')).toContainText('Enter a positive dollar amount');
  await expect(page.getByTestId('catalog-selection-counter')).toContainText('3 of 12 selected');
  await page.getByTestId('input-custom-budget').fill('5000');
  await page.getByTestId('button-product-pending').click();
  await expect(estimate).toContainText('Room total: $3,850 of $5,000');
  await expect(estimate).toContainText('Price pending for 1 piece');
  await estimate.screenshot({ path: path.join(dir, '08-pending-price.png') });
  await page.evaluate(() => {
    if (localStorage.getItem('north-neighbor.customer.saved-projects') !== '["protected-project-sentinel"]') throw new Error('Live projects changed');
    if (localStorage.getItem('north-neighbor.customer.last-project') !== 'protected-project-sentinel') throw new Error('Live project pointer changed');
  });
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('north-neighbor.room-budget.preview-only')!));
  expect(stored.pickedIds).toEqual(['sofa-splurge', 'rug', 'cabinet', 'pending']);
  expect(stored.budget.customAmount).toBe('5000');
  await page.reload();
  await expect(page.getByTestId('catalog-selection-counter')).toContainText('4 of 12 selected');
  await expect(estimate).toContainText('Room total: $3,850 of $5,000');
  if (info.project.name.includes('mobile')) expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  expect(forbidden).toBe(0);
});