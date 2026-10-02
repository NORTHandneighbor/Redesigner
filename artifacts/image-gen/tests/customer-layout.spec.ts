import { expect, test, type Page } from '@playwright/test';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG3sAAAAASUVORK5CYII=', 'base64');
async function mockCustomer(page: Page, count: number, blocking = false) {
  const products = Array.from({ length: count }, (_, i) => ({
    id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    name: `Selected chair ${i + 1}`, category: 'chair', imageUrl: '/offline.png',
    imageVerification: { eligibleForRedesign: true },
  }));
  const state = {
    id: 'offline-customer', status: 'layout-review', roomType: 'living-room', approved: false, estimatedFit: true,
    compilerWordCount: 327, // deliberately present in response; must never appear in the main customer view
    products: products.map(p => ({ productId: p.id, name: p.name, preference: '', referenceAvailable: true, placementIntent: 'In a supporting seating position.' })),
    proposal: {
      version: 1, mode: 'unmeasured-concept', label: 'Estimated arrangement', verifiedFit: false, roomDimensions: null,
      notes: ['No room dimensions have been inferred. These are role-based suggestions, not a photo-analyzed or measured floor plan.'],
      items: products.map(p => ({ productId: p.id, productName: p.name, preference: '', source: 'suggested',
        placementIntent: 'In a supporting seating position.', guidance: [], warnings: ['Physical fit is unverified.'] })),
      conflicts: blocking ? [{ code: 'architecture', productIds: [products[0].id], blocking: true,
        message: 'This preference would change a window. Revise it before preparing.' }] : [],
    },
    referenceCapacity: { required: count, supported: 7, withinCapacity: count <= 7, missingProductIds: [],
      message: count > 7 ? 'Your selection is saved. The image needs too many product photos; no selected item has been removed.' : 'All product photos fit the current request capacity; fidelity is not verified.' },
  };
  const saves: Array<{ customerFlow: boolean; products: Array<{ productId: string; placementIntent?: string }>; direction?: string }> = [];
  let prepareCalls = 0, executeCalls = 0;
  await page.route('**/offline.png', r => r.fulfill({ contentType: 'image/png', body: png }));
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const json = (x: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
    if (path === '/api/catalog') return json(products);
    if (path === '/api/image-gen/upload') return json({ storageKey: '/objects/uploads/offline', generateToken: 'offline', previewUrl: '/offline.png' });
    if (path === '/api/image-gen/drafts') { saves.push(req.postDataJSON()); return json({ ...state, token: 'offline-token' }, 201); }
    expect(req.headers()['x-draft-token']).toBe('offline-token');
    if (path.endsWith('/prepare')) {
      prepareCalls++; expect(state.products).toHaveLength(count);
      state.status = 'prepared'; return json(state);
    }
    if (path.endsWith('/execute')) {
      executeCalls++; expect(req.headers()['x-draft-intent']).toBe('single-attempt-no-grading');
      state.status = 'draft-review-required'; return json({ ...state, status: 'rendering' }, 202);
    }
    if (path === '/api/image-gen/drafts/offline-customer') return json(state);
    if (path.endsWith('.json') && path.includes('/assets/')) return json({ offline: true });
    if (path.includes('/assets/')) return route.fulfill({ contentType: 'image/png', body: png });
    throw new Error(`Unexpected API call: ${req.method()} ${path}`);
  });
  await page.goto('?draft=1');
  await page.getByTestId('input-room-photo').setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: png });
  for (const p of products) await page.getByTestId(`button-product-${p.id}`).click();
  return { products, saves, prepareCalls: () => prepareCalls, executeCalls: () => executeCalls };
}

test('eight blank-note selections save and survive reload; capacity blocks rendering without losing items', async ({ page }) => {
  const mock = await mockCustomer(page, 8);
  await expect(page.getByTestId('button-prepare-draft')).toBeEnabled();
  await page.getByTestId('button-prepare-draft').click();
  await expect(page.getByTestId('panel-proposed-layout')).toBeVisible();
  expect(mock.saves[0].customerFlow).toBe(true);
  expect(mock.saves[0].direction).toBeUndefined();
  expect(mock.saves[0].products.map(p => p.productId)).toEqual(mock.products.map(p => p.id));
  expect(mock.saves[0].products.every(p => p.placementIntent === undefined)).toBe(true);
  for (const p of mock.products) await expect(page.getByTestId(`item-proposal-${p.id}`)).toBeVisible();
  await expect(page.getByTestId('button-prepare-selection')).toBeDisabled();
  await expect(page.getByText('Estimated arrangement', { exact: true })).toBeVisible();
  await expect(page.locator('main')).not.toContainText('Radley');
  await expect(page.locator('main')).not.toContainText('327');
  await expect(page.locator('main')).not.toContainText('Compiled prompt');
  await page.reload();
  await expect(page.getByTestId('panel-proposed-layout')).toBeVisible();
  for (const p of mock.products) await expect(page.getByTestId(`item-proposal-${p.id}`)).toBeVisible();
  expect(mock.prepareCalls()).toBe(0);
  expect(mock.executeCalls()).toBe(0);
});

test('five selected products use separate review, prepare and explicitly mocked render; no automatic execution', async ({ page }) => {
  const mock = await mockCustomer(page, 5);
  await page.getByTestId('button-prepare-draft').click();
  await expect(page.getByTestId('panel-proposed-layout')).toBeVisible();
  expect(mock.executeCalls()).toBe(0);
  await page.getByTestId('button-prepare-selection').click();
  await expect(page.getByTestId('button-generate-draft')).toBeEnabled();
  expect(mock.prepareCalls()).toBe(1);
  expect(mock.executeCalls()).toBe(0);
  await expect(page.locator('main')).not.toContainText('Radley');
  await expect(page.locator('main')).not.toContainText('327');
  await page.getByTestId('button-generate-draft').click();
  await expect(page.getByTestId('link-download-draft')).toBeVisible();
  expect(mock.executeCalls()).toBe(1);
  await page.reload();
  await expect(page.getByTestId('link-download-draft')).toBeVisible();
  expect(mock.executeCalls()).toBe(1);
});

test('layout conflicts are visible and block preparation while preserving all items', async ({ page }) => {
  const mock = await mockCustomer(page, 4, true);
  await page.getByTestId('button-prepare-draft').click();
  await expect(page.getByText('This preference would change a window.', { exact: false })).toBeVisible();
  await expect(page.getByTestId('button-prepare-selection')).toBeDisabled();
  for (const p of mock.products) await expect(page.getByTestId(`item-proposal-${p.id}`)).toBeVisible();
  expect(mock.prepareCalls()).toBe(0);
  expect(mock.executeCalls()).toBe(0);
});