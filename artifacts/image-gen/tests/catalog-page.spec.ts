import { expect, test, type Page } from '@playwright/test';

const singleUrl = 'https://retailer.example/products/table-lamp';
const bulkGoodUrl = 'https://retailer.example/products/lounge-chair';
const bulkBrokenUrl = 'https://retailer.example/products/unavailable';

const catalogListItem = {
  id: 'mobile-test-lamp',
  name: 'Mobile Test Lamp',
  retailer: 'Example Home',
  brand: 'Northlight',
  shopUrl: 'https://retailer.example/products/mobile-lamp',
  category: 'lamp',
  designDirections: ['light-timeless'],
  roomTypes: ['living-room'],
  styles: ['modern'],
  imageStorageKey: null,
  externalImageUrl: 'https://cdn.example/mobile-lamp.jpg',
  externalImageUrls: [],
  extraImageStorageKeys: [],
  price: 189,
  widthIn: 12,
  depthIn: 12,
  heightIn: 24,
  diameterIn: null,
  dimensionsNote: null,
  availableVariants: ['Black', 'Brass'],
  notes: 'A seeded browser fixture.',
  createdAt: '2026-09-03T00:00:00.000Z',
  imageUrl: 'https://cdn.example/mobile-lamp.jpg',
};

const singleDraft = {
  reviewStatus: 'ready',
  reviewMessage: null,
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
  reviewStatus: 'ready',
  reviewMessage: null,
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

const blockedDraft = {
  reviewStatus: 'needs_review',
  reviewMessage: 'The retailer blocked automatic page access (HTTP 403). Confirm or paste the missing details before saving.',
  sourceUrl: bulkBrokenUrl,
  name: '',
  retailer: 'Retailer',
  brand: null,
  price: null,
  currency: null,
  category: 'decor',
  widthIn: null,
  depthIn: null,
  heightIn: null,
  diameterIn: null,
  dimensionsNote: null,
  availableVariants: [],
  imageUrls: [],
  description: null,
  notes: null,
};

async function stubCatalogApi(
  page: Page,
  createRequests: Array<Record<string, unknown>>,
  options: {
    catalogItems?: Array<Record<string, unknown>>;
    updateRequests?: Array<{ id: string; body: Record<string, unknown> }>;
    deleteRequests?: string[];
  } = {},
) {
  let catalogItems = [...(options.catalogItems ?? [])];

  await page.route('**/api/catalog', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: catalogItems });
      return;
    }

    if (route.request().method() === 'POST') {
      const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
      createRequests.push(body);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'saved-product', ...body }),
      });
      return;
    }

    await route.continue();
  });

  await page.route('**/api/catalog/*', async (route) => {
    const method = route.request().method();
    const id = new URL(route.request().url()).pathname.split('/').pop() ?? '';

    if (method === 'PUT') {
      const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
      options.updateRequests?.push({ id, body });
      catalogItems = catalogItems.map((item) => item.id === id ? { ...item, ...body } : item);
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(catalogItems.find((item) => item.id === id) ?? { id, ...body }),
      });
      return;
    }

    if (method === 'DELETE') {
      options.deleteRequests?.push(id);
      catalogItems = catalogItems.filter((item) => item.id !== id);
      await route.fulfill({ json: { ok: true } });
      return;
    }

    await route.continue();
  });

  await page.route('**/api/catalog/admin', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: catalogItems });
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
        { url: bulkBrokenUrl, draft: blockedDraft, error: null },
      ],
    });
  });
}

test('reviews single and bulk imports before creating a catalog product', async ({ page }) => {
  // This deliberately covers several review drafts and a complete save/edit
  // cycle in one journey; it needs more than the short single-dialog budget.
  test.setTimeout(60_000);
  const createRequests: Array<Record<string, unknown>> = [];
  await stubCatalogApi(page, createRequests);
  await page.addInitScript(() => {
    localStorage.setItem('atelier_admin_token_v1', 'browser-test-token');
    localStorage.setItem('atelier_admin_email_v1', 'northandneighbor@gmail.com');
  });

  await page.goto('/image-gen/admin/catalog');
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
  await expect(page.getByText('Needs Review')).toBeVisible();
  await expect(page.getByText(/retailer blocked automatic page access/i)).toBeVisible();
  await expect(page.locator('article')).toHaveCount(3);
  expect(createRequests).toHaveLength(0);

  const brokenImport = page.locator('article').filter({ hasText: bulkBrokenUrl });
  await brokenImport.locator('textarea').fill([
    'Product Name: Blocked Oak Console',
    `Product Link: ${bulkBrokenUrl}`,
    'Retailer: Replacement Retailer',
    'Brand / Manufacturer: Northwood',
    'Category: Table',
    'Product Subcategory: Console Table',
    'Rooms: Living Room, Dining Room',
    'Supported Styles: Organic Natural',
    'Style Tags: slim-profile, warm-wood',
    'Preferred AI Reference: front',
    'Width: varies by configuration',
    'Depth: 18"',
    'Height: 30 in',
    'Diameter:',
    'Price: $1,249.00',
    'Available Sizes / Variants: 48-inch',
    '60-inch',
    'Product Image URL: https://cdn.example/console.jpg',
    'Additional Image URLs: https://cdn.example/console-side.jpg, https://cdn.example/console-detail.jpg',
    'Unknown Field: ignored safely',
    'Notes: Confirmed from retailer product copy.',
  ].join('\n'));
  await brokenImport.getByRole('button', { name: 'Fill Empty Fields' }).click();
  await expect(page.locator('input[placeholder="https://..."]')).toHaveValue(bulkBrokenUrl);
  await expect(page.locator('input[placeholder="Boucle Accent Sofa"]')).toHaveValue('Blocked Oak Console');
  // Fill Empty Fields preserves the retailer value already supplied by the URL importer.
  await expect(page.locator('input[placeholder="Retailer name"]')).toHaveValue('Retailer');
  await expect(page.locator('input[placeholder="Brand name"]')).toHaveValue('Northwood');
  await expect(page.getByRole('combobox', { name: 'Category', exact: true })).toHaveValue('table');
  await expect(page.locator('input[placeholder="swivel-accent-chair"]')).toHaveValue('Console Table');
  await expect(page.getByRole('button', { name: 'Organic Natural' })).toHaveClass(/bg-primary/);
  await expect(page.locator('input[placeholder*="low-profile"]')).toHaveValue('slim-profile, warm-wood');
  await expect(page.getByRole('combobox', { name: 'AI Reference Preference' })).toHaveValue('front');
  await expect(page.locator('input[placeholder="84"]')).toHaveValue('');
  await expect(page.locator('input[placeholder="36"]')).toHaveValue('18');
  await expect(page.locator('input[placeholder="32"]')).toHaveValue('30');
  await expect(page.locator('input[placeholder="1299"]')).toHaveValue('1249.00');
  await expect(page.locator('input[placeholder="varies by size/configuration"]')).toHaveValue('Width: varies by configuration');
  await expect(page.locator('input[placeholder*="images/product.jpg"]')).toHaveValue('https://cdn.example/console.jpg');
  await page.getByTitle('Make this the preferred AI reference').first().click();
  await expect(page.locator('input[placeholder*="images/product.jpg"]')).toHaveValue('https://cdn.example/console-side.jpg');
  await expect(page.getByRole('combobox', { name: 'AI Reference Preference' })).toHaveValue('primary');
  await expect(page.getByRole('button', { name: 'Living Room' })).toHaveClass(/bg-primary/);
  await expect(page.getByRole('button', { name: 'Dining Room' })).toHaveClass(/bg-primary/);
  expect(createRequests).toHaveLength(0);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('article')).toHaveCount(2);

  await page.getByRole('button', { name: 'Add Product' }).click();
  const manualName = page.locator('input[placeholder="Boucle Accent Sofa"]');
  await manualName.fill('Keep This Manual Name');
  const mainDetailsBox = page.locator('textarea[placeholder*="Product Name:"]').last();
  await mainDetailsBox.fill([
    'Product Name: Parsed Replacement Name',
    'Category: Lamp',
    'Price: approximately 200',
    'Unknown Label: ignored',
  ].join('\n'));
  await page.getByRole('button', { name: 'Fill Empty Fields' }).last().click();
  await expect(manualName).toHaveValue('Keep This Manual Name');
  await expect(page.getByRole('status')).toContainText('Price');
  await page.getByRole('button', { name: 'Replace Existing Values' }).last().click();
  await expect(manualName).toHaveValue('Parsed Replacement Name');
  expect(createRequests).toHaveLength(0);
  await page.getByRole('button', { name: 'Close' }).click();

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

test.describe('catalog list on a phone viewport', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('keeps edit and delete actions visible and usable without horizontal clipping', async ({ page }) => {
    const createRequests: Array<Record<string, unknown>> = [];
    const updateRequests: Array<{ id: string; body: Record<string, unknown> }> = [];
    const deleteRequests: string[] = [];
    await stubCatalogApi(page, createRequests, {
      catalogItems: [catalogListItem],
      updateRequests,
      deleteRequests,
    });
    await page.addInitScript(() => {
      localStorage.setItem('atelier_admin_token_v1', 'browser-test-token');
      localStorage.setItem('atelier_admin_email_v1', 'northandneighbor@gmail.com');
    });

    await page.goto('/image-gen/admin/catalog');
    await expect(page.getByRole('heading', { name: 'Product Catalog' })).toBeVisible();

    const card = page.locator('.nn-catalog-card').filter({ has: page.getByRole('heading', { name: catalogListItem.name }) });
    await expect(card).toBeVisible();

    const editButton = card.getByRole('button', { name: 'Edit' });
    const deleteButton = card.getByRole('button', { name: 'Delete' });
    await expect(editButton).toBeVisible();
    await expect(deleteButton).toBeVisible();
    await expect(editButton).toHaveCSS('opacity', '1');
    await expect(deleteButton).toHaveCSS('opacity', '1');

    const viewportWidth = 390;
    for (const button of [editButton, deleteButton]) {
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewportWidth);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewportWidth);

    await editButton.click();
    await expect(page.locator('input').first()).toHaveValue(catalogListItem.name);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(editButton).toBeVisible();

    await deleteButton.click();
    const deleteDialog = page.getByRole('alertdialog');
    await expect(deleteDialog).toBeVisible();
    await expect(deleteDialog).toContainText(`Are you sure you want to delete ${catalogListItem.name}?`);
    await deleteDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(deleteDialog).toBeHidden();
    await expect(card).toBeVisible();
    expect(deleteRequests).toHaveLength(0);

    await deleteButton.click();
    await deleteDialog.getByRole('button', { name: 'Delete product' }).click();
    await expect.poll(() => deleteRequests).toEqual([catalogListItem.id]);
    await expect(page.getByRole('heading', { name: catalogListItem.name })).toHaveCount(0);
    expect(updateRequests).toHaveLength(0);
    expect(createRequests).toHaveLength(0);
  });
});

test('reaches catalog edit and delete controls by keyboard with accessible names and focus states', async ({ page }) => {
  const createRequests: Array<Record<string, unknown>> = [];
  const deleteRequests: string[] = [];
  await stubCatalogApi(page, createRequests, {
    catalogItems: [catalogListItem],
    deleteRequests,
  });
  await page.addInitScript(() => {
    localStorage.setItem('atelier_admin_token_v1', 'browser-test-token');
    localStorage.setItem('atelier_admin_email_v1', 'northandneighbor@gmail.com');
  });

  await page.goto('/image-gen/admin/catalog');
  await expect(page.getByRole('heading', { name: 'Product Catalog' })).toBeVisible();

  const card = page.locator('.nn-catalog-card').filter({ has: page.getByRole('heading', { name: catalogListItem.name }) });
  const editButton = card.getByRole('button', { name: `Edit ${catalogListItem.name}` });
  const deleteButton = card.getByRole('button', { name: `Delete ${catalogListItem.name}` });
  await expect(editButton).toHaveAttribute('aria-label', `Edit ${catalogListItem.name}`);
  await expect(deleteButton).toHaveAttribute('aria-label', `Delete ${catalogListItem.name}`);

  const tabTo = async (target: typeof editButton) => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let i = 0; i < 50; i += 1) {
      await page.keyboard.press('Tab');
      if (await target.evaluate((element) => element === document.activeElement)) return;
    }
    throw new Error(`Could not reach ${await target.getAttribute('aria-label')} with Tab`);
  };

  const expectKeyboardFocusRing = async (target: typeof editButton) => {
    await expect(target).toBeFocused();
    await expect(target).toBeVisible();
    const focusStyles = await target.evaluate((element) => {
      const styles = getComputedStyle(element);
      return { opacity: styles.opacity, boxShadow: styles.boxShadow };
    });
    expect(focusStyles.opacity).toBe('1');
    expect(focusStyles.boxShadow).not.toBe('none');
  };

  await tabTo(editButton);
  await expectKeyboardFocusRing(editButton);
  await page.keyboard.press('Enter');
  await expect(page.locator('input').first()).toHaveValue(catalogListItem.name);

  const cancelButton = page.getByRole('button', { name: 'Cancel' });
  await cancelButton.focus();
  await page.keyboard.press('Enter');
  await expect(editButton).toBeVisible();

  await tabTo(deleteButton);
  await expectKeyboardFocusRing(deleteButton);
  await page.keyboard.press('Enter');
  const deleteDialog = page.getByRole('alertdialog');
  await expect(deleteDialog).toBeVisible();
  await expect(deleteDialog).toContainText(`Are you sure you want to delete ${catalogListItem.name}?`);
  await deleteDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(deleteDialog).toBeHidden();
  await deleteButton.focus();
  await page.keyboard.press('Enter');
  await expect(deleteDialog).toBeVisible();
  await deleteDialog.getByRole('button', { name: 'Delete product' }).click();
  await expect.poll(() => deleteRequests).toEqual([catalogListItem.id]);
  await expect(page.getByRole('heading', { name: catalogListItem.name })).toHaveCount(0);
  expect(createRequests).toHaveLength(0);
});

async function openCatalogForImageTests(
  page: Page,
  options: { catalogItems?: Array<Record<string, unknown>>; openAdd?: boolean } = {},
) {
  await page.route('**/api/**', async (route) => {
    await route.fulfill({ status: 501, json: { error: 'Unexpected API request in catalog image test' } });
  });
  await page.route('**/api/catalog/admin', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: options.catalogItems ?? [] });
      return;
    }
    await route.fulfill({ status: 405 });
  });
  await page.route('**/api/catalog', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: options.catalogItems ?? [] });
      return;
    }
    if (route.request().method() === 'POST') {
      const body = JSON.parse(route.request().postData() ?? '{}');
      await route.fulfill({ status: 201, json: { id: 'saved-product', ...body } });
      return;
    }
    await route.fulfill({ status: 405 });
  });
  await page.route('**/api/catalog/images/upload', async (route) => {
    await route.fulfill({
      status: 500,
      json: { error: 'The test must configure an upload response.' },
    });
  });
  await page.route('https://preview.example/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/png', body: '' });
  });
  await page.route('https://cdn.example/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/png', body: '' });
  });
  await page.addInitScript(() => {
    localStorage.setItem('atelier_admin_token_v1', 'browser-test-token');
    localStorage.setItem('atelier_admin_email_v1', 'northandneighbor@gmail.com');
  });
  await page.goto('/image-gen/admin/catalog');
  await expect(page.getByRole('heading', { name: 'Product Catalog' })).toBeVisible();
  if (options.openAdd !== false) await page.getByRole('button', { name: 'Add Product' }).click();
}

test('verified primary and extra uploads are linked to the same draft product and save their storage keys', async ({ page }) => {
  const uploads: Array<{ productId?: string; authorization?: string; body: string }> = [];
  let uploadIndex = 0;
  let savedBody: Record<string, unknown> | null = null;
  await openCatalogForImageTests(page);
  await page.route('**/api/catalog/images/upload', async (route) => {
    const body = route.request().postData() ?? '';
    uploads.push({
      productId: body.match(/name="productId"\r\n\r\n([^\r\n]+)/)?.[1],
      authorization: route.request().headers().authorization,
      body,
    });
    uploadIndex += 1;
    await route.fulfill({
      json: {
        storageKey: `/objects/catalog/draft-product/${uploadIndex === 1 ? 'primary' : 'extra'}`,
        previewUrl: `https://preview.example/signed-${uploadIndex}.png`,
        productId: 'draft-product',
        verified: true,
      },
    });
  });
  await page.route('**/api/catalog', async (route) => {
    if (route.request().method() === 'POST') {
      savedBody = JSON.parse(route.request().postData() ?? '{}');
      await route.fulfill({ status: 201, json: { id: 'draft-product', ...savedBody } });
      return;
    }
    await route.fulfill({ json: [] });
  });
  await page.locator('input[placeholder="Boucle Accent Sofa"]').fill('Test Chair');
  await page.locator('input[placeholder="https://..."]').fill('https://retailer.example/test-chair');
  const image = { name: 'product.png', mimeType: 'image/png', buffer: Buffer.from('test image bytes') };
  const fileInputs = page.locator('input[type="file"]');
  await fileInputs.nth(0).setInputFiles(image);
  await expect.poll(() => uploads).toHaveLength(1);
  await expect(page.locator('img[src="https://preview.example/signed-1.png"]')).toBeVisible();
  await fileInputs.nth(1).setInputFiles(image);
  await expect.poll(() => uploads).toHaveLength(2);

  expect(uploads[0].productId).toBeUndefined();
  expect(uploads[1].productId).toBe('draft-product');
  expect(uploads[0].authorization).toBe('Bearer browser-test-token');
  expect(uploads[1].authorization).toBe('Bearer browser-test-token');
  expect(uploads[0].body).toContain('name="file"');
  expect(uploads[1].body).toContain('name="file"');

  await page.getByRole('button', { name: 'Save Product' }).click();
  await expect.poll(() => savedBody).not.toBeNull();
  expect(savedBody).toMatchObject({
    imageStorageKey: '/objects/catalog/draft-product/primary',
    extraImageStorageKeys: ['/objects/catalog/draft-product/extra'],
  });
});

test('failed image verification is shown inline and prevents saving unresolved uploads', async ({ page }) => {
  let createRequests = 0;
  await openCatalogForImageTests(page);
  await page.route('**/api/catalog/images/upload', async (route) => {
    await route.fulfill({
      status: 422,
      json: { error: 'Image verification failed', imageErrors: ['The uploaded bytes are not a decodable image.'] },
    });
  });
  await page.route('**/api/catalog', async (route) => {
    if (route.request().method() === 'POST') createRequests += 1;
    await route.fulfill({ json: [] });
  });
  await page.locator('input[placeholder="Boucle Accent Sofa"]').fill('Invalid Image Chair');
  await page.locator('input[placeholder="https://..."]').fill('https://retailer.example/invalid-chair');
  await page.locator('input[type="file"]').nth(0).setInputFiles({
    name: 'not-an-image.png',
    mimeType: 'image/png',
    buffer: Buffer.from('not actually an image'),
  });
  await expect(page.getByRole('alert')).toContainText('The uploaded bytes are not a decodable image.');
  await expect(page.getByRole('button', { name: 'Save Product' })).toBeDisabled();
  await page.getByRole('button', { name: 'Save Product' }).click({ force: true });
  await expect.poll(() => createRequests).toBe(0);
});

test('catalog cards explain image eligibility and save validation errors remain inline when replacing a failed image', async ({ page }) => {
  const legacyProduct = {
    ...catalogListItem,
    id: 'invalid-image-product',
    imageStorageKey: '/objects/catalog/invalid-image',
    imageUrl: 'https://preview.example/old-image.png',
    extraImageStorageKeys: ['/objects/catalog/bad-extra'],
    extraImageUrls: [null],
    imageVerification: {
      status: 'failed',
      eligibleForRedesign: false,
      errors: ['The stored primary image could not be decoded.', 'Additional image preview is unavailable.'],
    },
  };
  let updateBody: Record<string, unknown> | null = null;
  let uploadProductId: string | undefined;
  await openCatalogForImageTests(page, { catalogItems: [legacyProduct], openAdd: false });
  const card = page.locator('.nn-catalog-card').filter({ has: page.getByRole('heading', { name: legacyProduct.name }) });
  await expect(card).toContainText('Failed');
  await expect(card).toContainText('Not eligible for redesign');
  await expect(card).toContainText('The stored primary image could not be decoded.');
  await card.getByRole('button', { name: `Edit ${legacyProduct.name}` }).click();

  await page.route('**/api/catalog/images/upload', async (route) => {
    const body = route.request().postData() ?? '';
    uploadProductId = body.match(/name="productId"\r\n\r\n([^\r\n]+)/)?.[1];
    await route.fulfill({
      json: {
        storageKey: '/objects/catalog/invalid-image/replacement',
        previewUrl: 'https://preview.example/replacement.png',
        productId: legacyProduct.id,
        verified: true,
      },
    });
  });
  await page.route('**/api/catalog/*', async (route) => {
    if (route.request().method() === 'PUT') {
      updateBody = JSON.parse(route.request().postData() ?? '{}');
      await route.fulfill({
        status: 422,
        json: {
          error: 'One image reference is still invalid.',
          imageErrors: ['The additional image could not be verified. Remove or replace it before saving.'],
        },
      });
      return;
    }
    await route.fulfill({ status: 404, json: { error: 'Not found' } });
  });
  await page.locator('input[type="file"]').nth(0).setInputFiles({
    name: 'replacement.png',
    mimeType: 'image/png',
    buffer: Buffer.from('replacement image bytes'),
  });
  await expect(page.locator('img[src="https://preview.example/replacement.png"]')).toBeVisible();
  expect(uploadProductId).toBe(legacyProduct.id);
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByRole('alert')).toContainText('The additional image could not be verified.');
  expect(updateBody).toMatchObject({
    imageStorageKey: '/objects/catalog/invalid-image/replacement',
    extraImageStorageKeys: ['/objects/catalog/bad-extra'],
  });
});

test('a late upload response cannot populate a newly opened draft after leaving the catalog', async ({ page }) => {
  let releaseUpload: (() => void) | undefined;
  let markUploadStarted: (() => void) | undefined;
  let markUploadCompleted: (() => void) | undefined;
  const uploadStarted = new Promise<void>((resolve) => { markUploadStarted = resolve; });
  const uploadCompleted = new Promise<void>((resolve) => { markUploadCompleted = resolve; });
  const responseGate = new Promise<void>((resolve) => { releaseUpload = resolve; });
  await openCatalogForImageTests(page);
  await page.route('**/api/catalog/images/upload', async (route) => {
    markUploadStarted?.();
    await responseGate;
    await route.fulfill({
      json: {
        storageKey: '/objects/catalog/old-draft/late-image',
        previewUrl: 'https://preview.example/late-image.png',
        productId: 'old-draft',
        verified: true,
      },
    });
    markUploadCompleted?.();
  });
  await page.locator('input[type="file"]').nth(0).setInputFiles({
    name: 'late.png',
    mimeType: 'image/png',
    buffer: Buffer.from('late image bytes'),
  });
  await uploadStarted;
  await page.getByRole('button', { name: 'Back to Studio' }).click();
  await expect(page.getByTitle('Manage the product catalog')).toBeVisible();
  releaseUpload?.();
  await uploadCompleted;

  await page.getByTitle('Manage the product catalog').click();
  await expect(page.getByRole('heading', { name: 'Product Catalog' })).toBeVisible();
  await page.getByRole('button', { name: 'Add Product' }).click();
  await expect(page.locator('img[src="https://preview.example/late-image.png"]')).toHaveCount(0);
});

test('a delayed save locks editor switching and keeps the current form on an image-reference conflict', async ({ page }) => {
  let releaseSave: (() => void) | undefined;
  let markSaveStarted: (() => void) | undefined;
  let markSaveCompleted: (() => void) | undefined;
  const saveStarted = new Promise<void>((resolve) => { markSaveStarted = resolve; });
  const saveCompleted = new Promise<void>((resolve) => { markSaveCompleted = resolve; });
  const responseGate = new Promise<void>((resolve) => { releaseSave = resolve; });
  const first = {
    ...catalogListItem,
    id: 'delayed-save-product',
    imageStorageKey: '/objects/catalog/delayed-save-product/main',
    extraImageStorageKeys: ['/objects/catalog/delayed-save-product/unavailable-extra'],
    extraImageUrls: [null],
    imageVerification: {
      status: 'failed',
      eligibleForRedesign: false,
      errors: ['An additional reference is unavailable.'],
    },
  };
  const second = { ...catalogListItem, id: 'other-product', name: 'Other Product' };
  await openCatalogForImageTests(page, { catalogItems: [first, second], openAdd: false });
  await page.route('**/api/catalog/*', async (route) => {
    if (route.request().method() === 'PUT') {
      markSaveStarted?.();
      await responseGate;
      await route.fulfill({
        status: 409,
        json: { error: 'Product image references changed on the server.' },
      });
      markSaveCompleted?.();
      return;
    }
    await route.fulfill({ status: 404, json: { error: 'Not found' } });
  });

  const firstCard = page.locator('.nn-catalog-card').filter({ has: page.getByRole('heading', { name: first.name }) });
  const secondCard = page.locator('.nn-catalog-card').filter({ has: page.getByRole('heading', { name: second.name }) });
  await firstCard.getByRole('button', { name: `Edit ${first.name}` }).click();
  const nameField = page.locator('input[placeholder="Boucle Accent Sofa"]');
  await nameField.fill('Keep this edit after the conflict');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await saveStarted;

  await expect(page.getByRole('button', { name: 'Back to Studio' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Sign Out' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Close' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await expect(page.locator('input[type="file"]').nth(0)).toBeDisabled();
  await expect(page.getByTitle('Remove').first()).toBeDisabled();
  await expect(secondCard.getByRole('button', { name: `Edit ${second.name}` })).toBeDisabled();

  releaseSave?.();
  await saveCompleted;
  await expect(page.getByRole('alert')).toContainText('image references changed on the server');
  await expect(nameField).toHaveValue('Keep this edit after the conflict');
  await expect(page.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
});
