import { expect, test } from '@playwright/test';

test('customer start does not offer manual product or Customer Find picking', async ({ page }) => {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'GET' && path === '/api/catalog')
      return route.fulfill({ json: [{ id: '10000000-0000-4000-8000-000000000001', name: 'Catalog chair', category: 'chair',
        imageUrl: '/offline.png', imageVerification: { eligibleForRedesign: true } }] });
    return route.fulfill({ status: 403, json: { error: 'Unexpected request' } });
  });
  await page.goto('customer/start');
  await expect(page.getByTestId('my-finds')).toHaveCount(0);
  await expect(page.getByTestId('button-add-find')).toHaveCount(0);
  await expect(page.getByTestId('customer-catalog')).toHaveCount(0);
  await expect(page.getByTestId('button-generate-redesign')).toBeVisible();
});
