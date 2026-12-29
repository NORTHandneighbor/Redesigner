import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

test('budget presentation has touch-friendly ranges, exact customer copy and sticky totals', async ({ page }, info) => {
  const origin = `http://127.0.0.1:${process.env.PW_PORT ?? 4174}`;
  const dir = path.resolve(import.meta.dirname, '../../../screenshots/room-budget-polish', info.project.name.includes('mobile') ? 'mobile' : 'desktop');
  await mkdir(dir, { recursive: true });
  const calls: string[] = [];
  const fixtures = [
    { id: 'sofa', name: 'Ivory Sofa', category: 'sofa', price: 2400 },
    { id: 'rug', name: 'Woven Rug', category: 'rug', price: 650 },
    { id: 'cabinet', name: 'Oak Cabinet', category: 'cabinet', price: 800 },
  ].map(p => ({ ...p, imageUrl: '/image-gen/budget-polish-fixture.svg', imageVerification: { eligibleForRedesign: true } }));
  await page.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  await page.route('**/api/**', r => {
    const req = r.request(), key = `${req.method()} ${new URL(req.url()).pathname}`;
    calls.push(key);
    return key === 'GET /api/catalog' ? r.fulfill({ json: fixtures }) : r.fulfill({ status: 500, json: { error: 'Forbidden during presentation checks' } });
  });
  await page.route('**/budget-polish-fixture.svg', r => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#eee6d7"/></svg>' }));
  await page.goto('customer/budget-preview');
  const section = page.getByTestId('room-budget-selector');
  const pills = page.getByTestId('select-room-budget');
  const estimate = page.getByTestId('room-budget-estimate');
  await expect(section.getByRole('heading')).toHaveText('What’s your room budget?');
  await expect(section).toContainText('This is your budget for the whole room. We’ll balance your selections across the space.');
  await expect(page.getByLabel('How flexible should we be?')).toHaveCount(1);
  await expect(page.getByTestId('select-budget-preference').locator('option')).toHaveText(['Stay within my budget', 'Aim around my budget', 'Show me a few splurges']);
  await expect(pills.locator('button')).toHaveCount(7);
  await expect(section.locator('select')).toHaveCount(1); // Only flexibility is a dropdown.
  for (const button of await pills.locator('button').all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(page.getByTestId('catalog-categories')).toBeVisible();
  expect(await section.evaluate(el => {
    const categories = document.querySelector('[data-testid="catalog-categories"]');
    return Boolean(categories && (el.compareDocumentPosition(categories) & Node.DOCUMENT_POSITION_FOLLOWING));
  })).toBe(true);
  for (const id of ['sofa', 'rug', 'cabinet']) await page.getByTestId(`button-product-${id}`).click();
  for (const range of ['under1500', '1500-3000', '3000-5000', '5000-8000', '8000-12000', '12000plus', 'custom']) {
    await page.getByTestId(`budget-range-${range}`).click();
    await expect(page.getByTestId(`budget-range-${range}`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('catalog-selection-counter')).toHaveText('3 of 12 selected');
  }
  await page.getByTestId('budget-range-3000-5000').click();
  await expect(estimate).toContainText('Room total: $3,850 of $5,000');
  await expect(page.getByTestId('room-budget-remaining')).toHaveText('$1,150 left to work with');
  await pills.evaluate(el => { el.scrollLeft = 0; });
  await section.screenshot({ path: path.join(dir, '01-budget-section.png') });
  await estimate.screenshot({ path: path.join(dir, '02-room-total.png') });
  if (info.project.name.includes('mobile')) {
    expect(await pills.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    await page.getByTestId('budget-range-custom').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('budget-range-custom')).toBeInViewport();
  }
  await page.getByTestId('budget-range-custom').click();
  await page.getByTestId('input-custom-budget').fill('3400');
  await expect(page.getByTestId('room-budget-over-target')).toHaveText('$450 over your target — want us to rebalance a few pieces?');
  await section.screenshot({ path: path.join(dir, '03-custom-budget-section.png') });
  await estimate.screenshot({ path: path.join(dir, '04-over-target.png') });
  await page.getByTestId('card-product-cabinet').scrollIntoViewIfNeeded();
  const bounds = await estimate.boundingBox();
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await page.getByTestId('button-clear-budget').click();
  await expect(pills.locator('[aria-pressed="true"]')).toHaveCount(0);
  await expect(page.getByTestId('catalog-selection-counter')).toHaveText('3 of 12 selected');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(calls.every(call => call === 'GET /api/catalog')).toBe(true);
});