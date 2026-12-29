import { expect, test } from '@playwright/test';

test('customer path skips arrangement review and guided placement screens', async ({ page }) => {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'GET' && path === '/api/catalog')
      return route.fulfill({ json: [{ id: '10000000-0000-4000-8000-000000000001', name: 'Catalog sofa', category: 'sofa',
        imageUrl: '/offline.png', imageVerification: { eligibleForRedesign: true } }] });
    return route.fulfill({ status: 403, json: { error: 'Unexpected request' } });
  });
  await page.goto('customer/start');
  await expect(page.getByTestId('panel-guided-placement')).toHaveCount(0);
  await expect(page.getByTestId('panel-proposed-layout')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve arrangement and create image' })).toHaveCount(0);
  await expect(page.getByTestId('button-generate-redesign')).toBeVisible();
});
