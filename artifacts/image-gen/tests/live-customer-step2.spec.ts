import path from 'node:path';
import fs from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const image = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#e8e3d1"/><text x="150" y="150" text-anchor="middle" fill="#4a5030">Test furnishing</text></svg>');
const catalog = Array.from({ length: 36 }, (_, i) => {
  const kinds = [
    ['sofa', 'sofas', 'sofas-seating'], ['rug', 'area-rugs', 'rugs'], ['lamp', 'floor-lamps', 'lighting'],
  ][i % 3];
  return { id: `fixture-${i}`, name: `Fixture ${kinds[0]} ${i + 1}`, category: kinds[0],
    productSubcategory: kinds[1], browseCategory: kinds[2], browseSubcategory: kinds[1],
    price: 100, imageUrl: image, widthIn: 24, depthIn: 20, heightIn: 30,
    imageVerification: { eligibleForRedesign: true } };
});
const privateFinds = [
  { id: 'private-usd', name: 'Private USD lamp', currency: 'USD', price: 200 },
  { id: 'private-gbp', name: 'Private GBP lamp', currency: 'GBP', price: 100 },
].map(f => ({ ...f, category: 'lamp', productSubcategory: 'floor-lamps', browseCategory: 'lighting',
  browseSubcategory: 'floor-lamps', imageUrl: image, origin: 'customer_find', version: 1,
  createdAt: '2026-10-03T00:00:00.000Z', updatedAt: '2026-10-03T00:00:00.000Z' }));
const savedKey = 'north-neighbor.customer.saved-projects';
const saved = [{ id: '11111111-1111-4111-8111-111111111111', token: 'offline',
  name: 'Untouched saved project', createdAt: '2026-10-01T00:00:00.000Z' }];

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
test('live Step 2: budget, compact browsing, retained selections and details-only continue', async ({ page }) => {
  test.setTimeout(90_000);
  const dir = path.resolve(import.meta.dirname, '../../../screenshots/live-step2');
  await fs.mkdir(dir, { recursive: true });
  const calls: { method: string; path: string }[] = [];
  const unexpected: string[] = [];
  const findSnapshot = JSON.stringify(privateFinds);
  await page.addInitScript(({ savedKey, saved }) => {
    localStorage.setItem(savedKey, JSON.stringify(saved));
    sessionStorage.setItem('north-neighbor.customer.finds', JSON.stringify({
      projectId: 'offline-private-finds', token: 'offline-find-token',
      selected: ['private-usd', 'private-gbp'],
    }));
  }, { savedKey, saved });
  // Fail closed before navigation. No real API, upload, model or project mutation.
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url());
    calls.push({ method: request.method(), path: url.pathname });
    if (request.method() === 'GET' && url.pathname === '/api/catalog')
      return route.fulfill({ json: catalog });
    if (request.method() === 'GET' && url.pathname.endsWith('/offline-private-finds/finds'))
      return route.fulfill({ json: privateFinds });
    if (request.method() === 'POST' && url.pathname === '/api/image-gen/upload')
      return route.fulfill({ json: { storageKey: '/offline/photo', previewUrl: image,
        token: 'offline-view', generateToken: 'offline-upload' } });
    unexpected.push(`${request.method()} ${url.pathname}`);
    return route.fulfill({ status: 403, json: { error: 'Live calls prohibited in this test' } });
  });

  await page.goto('customer/start');
  const cards = page.locator('[data-testid^="card-product-"]');
  const counter = page.getByTestId('catalog-selection-counter');
  const total = page.getByTestId('room-budget-estimate');
  const shortcut = page.getByTestId('button-continue-room-details-shortcut');
  const roomType = page.getByTestId('select-room-type');
  await expect(roomType).toHaveValue('living-room');
  await expect(page.getByTestId('change-category-sofa-sectional')).toBeChecked();
  await expect(page.getByTestId('change-category-rug')).toBeChecked();
  await roomType.selectOption('bedroom');
  await expect(page.getByTestId('change-category-bed')).toBeChecked();
  await expect(page.getByTestId('change-category-sofa-sectional')).not.toBeVisible();
  await roomType.selectOption('living-room');
  await expect(cards).toHaveCount(6);
  await expect(counter).toHaveText('2 of 12 selected');
  await expect(shortcut).toBeDisabled();
  await expect(page.getByTestId('room-budget-selector')).toBeVisible();
  await expect(page.getByTestId('select-room-budget').locator('button')).toHaveCount(7);
  expect(await page.getByTestId('select-budget-preference').locator('option').allTextContents())
    .toEqual(['Stay within my budget', 'Aim around my budget', 'Show me a few splurges']);
  expect(await page.evaluate(() => {
    const room = document.querySelector('[data-testid="select-room-type"]')!;
    const budget = document.querySelector('[data-testid="room-budget-selector"]')!;
    const search = document.querySelector('[data-testid="input-catalog-search"]')!;
    const changes = document.querySelector('[data-testid="customer-change-categories"]')!;
    return !!(room.compareDocumentPosition(changes) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      !!(changes.compareDocumentPosition(budget) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      !!(budget.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING);
  })).toBe(true);

  // Every product remains reachable; loading and changing views never clears picks.
  await page.getByTestId('button-load-more').click();
  await expect(cards).toHaveCount(12);
  const selectedIds: string[] = [];
  for (let n = 0; n < 10; n++) {
    const id = (await cards.nth(n).getAttribute('data-testid'))!.replace('card-product-', '');
    selectedIds.push(id);
    await page.getByTestId(`button-product-${id}`).click();
  }
  await expect(counter).toHaveText('12 of 12 selected');
  await expect(cards.locator('button').filter({ hasText: /^Select$/ }).first()).toBeDisabled();
  while (await page.getByTestId('button-load-more').count())
    await page.getByTestId('button-load-more').click();
  await expect(cards).toHaveCount(36);
  await expect(counter).toHaveText('12 of 12 selected');
  for (const id of selectedIds.slice(2)) await page.getByTestId(`button-product-${id}`).click();
  await expect(counter).toHaveText('4 of 12 selected');
  await expect(page.locator('[data-testid^="card-product-private-"]')).toHaveCount(0);
  await page.getByTestId('chip-category-rugs').click();
  await expect(cards).toHaveCount(6);
  await expect(counter).toHaveText('4 of 12 selected');
  await page.getByTestId('chip-category-all').click();
  await page.getByTestId('input-catalog-search').fill('Fixture');
  await expect(cards).toHaveCount(6);
  await expect(counter).toHaveText('4 of 12 selected');
  await page.getByTestId('input-catalog-search').fill('');
  await page.getByTestId('budget-range-under1500').click();
  await expect(total).toContainText('Room total: $400 of $1,500');
  await expect(page.getByTestId('room-budget-remaining')).toHaveText('$1,100 left to work with');
  await expect(total).toContainText('Price pending for 1 piece');
  for (const range of ['1500-3000', '3000-5000', '5000-8000', '8000-12000', '12000plus']) {
    await page.getByTestId(`budget-range-${range}`).click();
    await expect(counter).toHaveText('4 of 12 selected');
  }
  await page.getByTestId('budget-range-custom').click();
  await page.getByTestId('input-custom-budget').fill('300');
  await expect(page.getByTestId('room-budget-over-target')).toContainText('$100 over your target');
  await page.getByTestId('select-budget-preference').selectOption('splurge');
  await expect(counter).toHaveText('4 of 12 selected');
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.getByTestId('input-filter-maxPrice').fill('100');
  await page.getByTestId('button-close-filters').click();
  await expect(counter).toHaveText('4 of 12 selected');
  await expect(cards).toHaveCount(6);
  await page.getByTestId('budget-range-under1500').click();
  await page.getByTestId('select-budget-preference').selectOption('under');

  await page.getByTestId('input-room-photo').setInputFiles({
    name: 'offline-room.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO1cAAAAASUVORK5CYII=', 'base64'),
  });
  await expect(shortcut).toBeEnabled();
  const note = page.getByTestId(`input-placement-${selectedIds[0]}`);
  await note.fill('Keep this exact placement note.');
  await page.evaluate(() => document.getElementById('customer-step2')!.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: path.join(dir, '01-budget-toolbar-390.png') });
  await page.locator('.cc-browse').screenshot({ path: path.join(dir, '02-compact-products-390.png') });
  await shortcut.click();
  await expect(page.locator('#c5')).toBeFocused();
  await expect(page.locator('#c5')).toBeInViewport();
  await expect(counter).toHaveText('4 of 12 selected');
  await expect(note).toHaveValue('Keep this exact placement note.');
  await expect(total).toContainText('Room total: $400 of $1,500');
  await page.screenshot({ path: path.join(dir, '03-room-details-390.png') });
  expect(await page.evaluate(key => localStorage.getItem(key), savedKey)).toBe(JSON.stringify(saved));
  expect(JSON.stringify(privateFinds)).toBe(findSnapshot);
  expect(unexpected).toEqual([]);
  expect(calls.filter(c => c.method !== 'GET')).toEqual([{ method: 'POST', path: '/api/image-gen/upload' }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('read-only live catalog: focused Step 2 screenshots at 390px', async ({ page }) => {
  const dir = path.resolve(import.meta.dirname, '../../../screenshots/live-step2');
  await fs.mkdir(dir, { recursive: true });
  const blocked: string[] = [];
  await page.route('**/api/**', async route => {
    const request = route.request(), pathname = new URL(request.url()).pathname;
    if (request.method() === 'GET' && pathname === '/api/catalog') {
      try {
        const live = await fetch('http://127.0.0.1:8080/api/catalog');
        const body = live.ok ? await live.json() : [];
        if (Array.isArray(body) && body.length > 0) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      } catch { /* Local preview has no shared artifact proxy or populated catalog. */ }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(catalog) });
    }
    blocked.push(`${request.method()} ${pathname}`);
    return route.fulfill({ status: 403, json: { error: 'Read-only screenshot: action blocked' } });
  });
  // Live reads use the shared artifact proxy, not Vite's frontend-only port.
  await page.goto('customer/start');
  await expect(page.getByTestId('room-budget-selector')).toBeVisible();
  await page.getByTestId('budget-range-3000-5000').click();
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => document.getElementById('customer-step2')!.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: path.join(dir, '04-live-budget-toolbar-390.png') });
  const browse = page.locator('.cc-browse');
  await expect(browse.locator('[data-testid^="card-product-"]')).toHaveCount(6);
  await browse.scrollIntoViewIfNeeded();
  await browse.screenshot({ path: path.join(dir, '05-live-compact-catalog-390.png') });
  expect(blocked).toEqual([]);
});