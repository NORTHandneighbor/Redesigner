import { expect, test } from '@playwright/test';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG3sAAAAASUVORK5CYII=', 'base64');
const image = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#eee"/></svg>');
const catalog = [
  { id: '10000000-0000-4000-8000-000000000001', name: 'Linen sofa', category: 'sofa', productSubcategory: 'sofa', imageUrl: image,
    imageVerification: { eligibleForRedesign: true } },
  { id: '10000000-0000-4000-8000-000000000002', name: 'Everett Long Wood Foyer Table', category: 'console', productSubcategory: 'console',
    imageUrl: image, roomTypes: ['entryway'], imageVerification: { eligibleForRedesign: true } },
  { id: '10000000-0000-4000-8000-000000000003', name: 'Brass lamp', category: 'lamp', productSubcategory: 'floor-lamp', imageUrl: image,
    imageVerification: { eligibleForRedesign: true } },
];

test('customer upload, keep list, and generate reach render without a layout conflict', async ({ page }) => {
  let status = 'analysis-required';
  let savedBody: Record<string, unknown> | undefined;
  let prepareCalls = 0;
  let executeCalls = 0;
  const unexpected: string[] = [];
  await page.route('**/api/**', async route => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    const json = (body: unknown, code = 200) => route.fulfill({ status: code, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'GET' && pathname === '/api/catalog') return json(catalog);
    if (req.method() === 'POST' && pathname === '/api/image-gen/upload')
      return json({ storageKey: '/objects/uploads/offline', generateToken: 'offline-token', previewUrl: image });
    if (req.method() === 'POST' && pathname === '/api/image-gen/drafts') {
      savedBody = req.postDataJSON();
      return json({ id: 'offline-room', token: 'offline-token', status: 'analysis-required', roomType: 'living-room',
        changeCategories: savedBody.changeCategories, customerAutoFlow: true,
        products: [{ productId: catalog[0].id, name: 'Linen sofa' }, { productId: catalog[2].id, name: 'Brass lamp' }] }, 201);
    }
    if (pathname.endsWith('/finds')) return json([]);
    if (req.method() === 'POST' && pathname.endsWith('/analyze')) {
      status = 'layout-review';
      return json({ id: 'offline-room', token: 'offline-token', status: 'analyzing' }, 202);
    }
    if (req.method() === 'POST' && pathname.endsWith('/prepare')) {
      prepareCalls++;
      expect(req.headers()['x-customer-auto-flow']).toBe('1');
      status = 'prepared';
      return json({ id: 'offline-room', status: 'prepared', roomType: 'living-room', roomAnalysis: { version: 2 },
        products: [
          { productId: catalog[0].id, name: 'Linen sofa', shopUrl: 'https://example.com/sofa', price: 1200, currency: 'USD' },
          { productId: catalog[2].id, name: 'Brass lamp', shopUrl: 'https://example.com/lamp', price: 180, currency: 'USD' },
        ] });
    }
    if (req.method() === 'POST' && pathname.endsWith('/execute')) {
      executeCalls++;
      status = 'draft-review-required';
      return json({ id: 'offline-room', status: 'rendering' }, 202);
    }
    if (req.method() === 'GET' && pathname.endsWith('/review'))
      return json({ version: 0, requests: [], revisions: [{ id: 'draft-1', number: 1, status: 'rendered', assetName: 'draft.png', productIds: [] }] });
    if (req.method() === 'GET' && pathname === '/api/image-gen/drafts/offline-room')
      return json({ id: 'offline-room', status, roomType: 'living-room', roomAnalysis: status === 'analysis-required' ? undefined : { version: 2 },
        products: [
          { productId: catalog[0].id, name: 'Linen sofa', shopUrl: 'https://example.com/sofa', price: 1200, currency: 'USD' },
          { productId: catalog[2].id, name: 'Brass lamp', shopUrl: 'https://example.com/lamp', price: 180, currency: 'USD' },
        ] });
    if (req.method() === 'GET' && pathname.includes('/assets/'))
      return route.fulfill({ status: 200, contentType: 'image/png', body: png });
    unexpected.push(`${req.method()} ${pathname}`);
    return json({ error: 'Unexpected request' }, 403);
  });

  await page.goto('customer/start');
  await page.getByTestId('select-room-type').selectOption('living-room');
  await page.getByTestId('keep-category-rug').check();
  await page.getByTestId('input-room-photo').setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: png });
  await page.getByTestId('button-generate-redesign').click();
  await expect.poll(() => savedBody).toBeDefined();
  expect(savedBody?.changeCategories).not.toContain('rug');
  expect(savedBody?.products).toEqual([{ productId: catalog[0].id }, { productId: catalog[2].id }]);
  await expect(page.getByText('Your image is ready.')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId(`link-shop-product-${catalog[0].id}`)).toBeVisible();
  await expect(page.getByText("We couldn't finish this redesign.")).toHaveCount(0);
  expect(prepareCalls).toBe(1);
  expect(executeCalls).toBe(1);
  expect(unexpected).toEqual([]);
});
