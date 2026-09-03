import { expect, test, type Page } from '@playwright/test';

const singleUrl = 'https://retailer.example/products/table-lamp';
const bulkGoodUrl = 'https://retailer.example/products/lounge-chair';
const bulkBrokenUrl = 'https://retailer.example/products/unavailable';

const singleDraft = {
  sourceUrl: singleUrl,
  name: 'Previewed Table Lamp',
  retailer: 'Example Home',
  brand: 'Northlight',
  price: 189,
  currency: 'USD',
  category: 'lamp',
  widthIn: 12,
  depthIn: 12,
  heightIn: 24,
  diameterIn: null,
  dimensionsNote: null,
  availableVariants: ['Black', 'Brass'],
  imageUrls: ['https://cdn.example/lamp.jpg'],
  description: 'A warm table lamp.',
  notes: 'Imported notes',
};

const bulkDraft = {
  sourceUrl: bulkGoodUrl,
  name: 'Imported Lounge Chair',
  retailer: 'Example Home',
  brand: 'Northlight',
  price: 799,
  currency: 'USD',
  category: 'chair',
  widthIn: 30,
  depthIn: 32,
  heightIn: 31,
  diameterIn: null,
  dimensionsNote: 'Seat height 18 inches',
  availableVariants: ['Natural linen', 'Olive'],
  imageUrls: ['https://cdn.example/chair.jpg', 'https://cdn.example/chair-side.jpg'],
  description: 'A low profile lounge chair.',
  notes: 'Review the upholstery before saving.',
};

async function stubCatalogApi(page: Page, createRequests: Array<Record<string, unknown>>) {
  await page.route('**/api/catalog', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: [] });
      return;
    }

    if (route.request().method() === 'POST') {
      createRequests.push(JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'saved-product', ...createRequests.at(-1) }),
      });
      return;
    }

    await route.continue();
  });

  // These are the generated preview hooks' network responses. Keeping the
  // response fixtures here makes the import-review journey independent of
  // retailer pages and the live importer.
  await page.route('**/api/catalog/import-preview', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as { url?: string };
    if (body.url === singleUrl) {
      await route.fulfill({ json: singleDraft });
      return;
    }
    await route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unknown test product' }),
    });
  });

  await page.route('**/api/catalog/import-preview-bulk', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as { urls?: string[] };
    expect(body.urls).toEqual([bulkGoodUrl, bulkBrokenUrl]);
    await route.fulfill({
      json: [
        { url: bulkGoodUrl, draft: bulkDraft, error: null },
        { url: bulkBrokenUrl, draft: null, error: 'Product page could not be read.' },
      ],
    });
  });
}

test('reviews single and bulk imports before creating a catalog product', async ({ page }) => {
  const createRequests: Array<Record<string, unknown>> = [];
  await stubCatalogApi(page, createRequests);
  await page.addInitScript(() => {
    localStorage.setItem('atelier_admin_token_v1', 'browser-test-token');
    localStorage.setItem('atelier_admin_email_v1', 'northandneighbor@gmail.com');
  });

  await page.goto('/');
  await page.getByTitle('Manage the product catalog').click();
  await expect(page.getByRole('heading', { name: 'Product Catalog' })).toBeVisible();
  await page.getByRole('button', { name: 'Add Product' }).click();

  await page.locator('input[placeholder="https://retailer.com/product/..."]').fill(singleUrl);
  await page.getByRole('button', { name: 'Preview Product' }).click();
  await expect(page.getByRole('heading', { name: 'Review before saving' })).toBeVisible();
  await expect(page.getByText('Previewed Table Lamp')).toBeVisible();
  await expect(page.getByText('Nothing below has been added to the catalog.')).toBeVisible();

  await page.getByRole('button', { name: 'Bulk Import' }).click();
  await page
    .locator('textarea[placeholder*="product-one"]')
    .fill(`${bulkGoodUrl}\n${bulkBrokenUrl}`);
  await page.getByRole('button', { name: 'Queue for Review' }).click();

  await expect(page.getByText('Imported Lounge Chair')).toBeVisible();
  await expect(page.getByText('Product page could not be read.')).toBeVisible();
  await expect(page.locator('article')).toHaveCount(3);
  expect(createRequests).toHaveLength(0);

  const brokenImport = page.locator('article').filter({ hasText: bulkBrokenUrl });
  await brokenImport.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByText('Product page could not be read.')).toHaveCount(0);
  await expect(page.locator('article')).toHaveCount(2);

  const goodImport = page.locator('article').filter({ hasText: bulkGoodUrl });
  await goodImport.getByRole('button', { name: 'Review & Edit' }).click();
  const nameInput = page.locator('input[placeholder="Boucle Accent Sofa"]');
  const shopUrlInput = page.locator('input[placeholder="https://..."]');
  const notesInput = page.locator('textarea[placeholder="cream boucle fabric, low profile, rounded arms"]');
  await expect(nameInput).toHaveValue('Imported Lounge Chair');
  await expect(shopUrlInput).toHaveValue(bulkGoodUrl);
  expect(createRequests).toHaveLength(0);

  await nameInput.fill('Edited Lounge Chair');
  await notesInput.fill('Approved after review.');
  await expect(page.getByRole('button', { name: 'Save Product' })).toBeVisible();
  expect(createRequests).toHaveLength(0);

  await page.getByRole('button', { name: 'Save Product' }).click();
  await expect.poll(() => createRequests).toHaveLength(1);
  expect(createRequests[0]).toMatchObject({
    name: 'Edited Lounge Chair',
    shopUrl: bulkGoodUrl,
    category: 'chair',
    price: 799,
    notes: 'Approved after review.',
    availableVariants: ['Natural linen', 'Olive'],
  });
});