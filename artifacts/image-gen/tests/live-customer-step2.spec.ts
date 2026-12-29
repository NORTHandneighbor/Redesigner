import path from 'node:path';
import fs from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const image = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#e8e3d1"/></svg>');
const catalog = [
  { id: 'fixture-sofa', name: 'Fixture sofa', category: 'sofa', imageUrl: image, imageVerification: { eligibleForRedesign: true } },
  { id: 'fixture-rug', name: 'Fixture rug', category: 'rug', imageUrl: image, imageVerification: { eligibleForRedesign: true } },
];

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
test('mobile customer start is photo, room type, keep picker, and one generate button', async ({ page }) => {
  const dir = path.resolve(import.meta.dirname, '../../../screenshots/live-step2');
  await fs.mkdir(dir, { recursive: true });
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() === 'GET' && url.pathname === '/api/catalog')
      return route.fulfill({ json: catalog });
    if (request.method() === 'POST' && url.pathname === '/api/image-gen/upload')
      return route.fulfill({ json: { storageKey: '/objects/uploads/offline', generateToken: 'offline', previewUrl: image } });
    return route.fulfill({ status: 403, json: { error: 'Live calls prohibited in this test' } });
  });

  await page.goto('customer/start');
  await expect(page.getByTestId('select-room-type')).toHaveValue('living-room');
  await expect(page.getByTestId('keep-category-sofa-sectional')).not.toBeChecked();
  await expect(page.getByTestId('customer-catalog')).toHaveCount(0);
  await expect(page.getByTestId('room-budget-selector')).toHaveCount(0);
  await expect(page.getByTestId('button-generate-redesign')).toBeDisabled();
  await page.screenshot({ path: path.join(dir, '01-budget-toolbar-390.png'), fullPage: true });
  await page.getByTestId('input-room-photo').setInputFiles({
    name: 'offline-room.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO1cAAAAASUVORK5CYII=', 'base64'),
  });
  await expect(page.getByTestId('button-generate-redesign')).toBeEnabled();
  await page.screenshot({ path: path.join(dir, '02-compact-products-390.png'), fullPage: true });
  await page.getByTestId('customer-keep-categories').screenshot({ path: path.join(dir, '03-room-details-390.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
