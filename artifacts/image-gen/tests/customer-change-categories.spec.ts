import { expect, test } from '@playwright/test';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG3sAAAAASUVORK5CYII=', 'base64');
const image = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#eee"/></svg>');
const catalog = [
  { id: '10000000-0000-4000-8000-000000000001', name: 'Linen sofa', category: 'sofa', productSubcategory: 'sofa', imageUrl: image,
    imageVerification: { eligibleForRedesign: true } },
  { id: '10000000-0000-4000-8000-000000000002', name: 'Woven rug', category: 'rug', productSubcategory: 'area-rug', imageUrl: image,
    imageVerification: { eligibleForRedesign: true } },
  { id: '10000000-0000-4000-8000-000000000003', name: 'Oak bed', category: 'bed', productSubcategory: 'bed', imageUrl: image,
    imageVerification: { eligibleForRedesign: true } },
];

test('customer keep picker starts empty and sends the inverse change categories', async ({ page }) => {
  let savedBody: Record<string, unknown> | undefined;
  const unexpected: string[] = [];
  await page.route('**/api/**', async route => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(body),
    });
    if (req.method() === 'GET' && pathname === '/api/catalog') return json(catalog);
    if (req.method() === 'POST' && pathname === '/api/image-gen/upload')
      return json({ storageKey: '/objects/uploads/offline', generateToken: 'offline-token', previewUrl: image });
    if (req.method() === 'POST' && pathname === '/api/image-gen/drafts') {
      savedBody = req.postDataJSON();
      return json({ id: 'offline-saved', token: 'offline-draft-token', status: 'analysis-required',
        roomType: savedBody.roomType, changeCategories: savedBody.changeCategories, products: [] }, 201);
    }
    if (req.method() === 'GET' && pathname === '/api/image-gen/drafts/offline-saved/finds') return json([]);
    if (req.method() === 'GET' && pathname === '/api/image-gen/drafts/offline-saved')
      return json({ id: 'offline-saved', status: 'analysis-required', roomType: 'living-room',
        changeCategories: savedBody?.changeCategories ?? [], products: [{ productId: catalog[0].id, name: 'Linen sofa' }] });
    if (req.method() === 'POST' && pathname === '/api/image-gen/drafts/offline-saved/analyze')
      return json({ id: 'offline-saved', token: 'offline-draft-token', status: 'analyzing' }, 202);
    unexpected.push(`${req.method()} ${pathname}`);
    return json({ error: 'This test blocks all unmocked requests.' }, 403);
  });

  await page.goto('customer/start');
  await expect(page.getByTestId('customer-catalog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Keep anything?' })).toBeVisible();
  const room = page.getByTestId('select-room-type');
  await expect(room).toHaveValue('living-room');
  await expect(page.getByTestId('keep-category-sofa-sectional')).not.toBeChecked();
  await expect(page.getByTestId('keep-category-rug')).not.toBeChecked();

  await room.selectOption('bedroom');
  await expect(page.getByTestId('keep-category-bed')).toBeVisible();
  await expect(page.getByTestId('keep-category-sofa-sectional')).toHaveCount(0);
  await room.selectOption('living-room');
  await page.getByTestId('keep-category-sofa-sectional').check();

  await page.getByTestId('input-room-photo').setInputFiles({
    name: 'room.png', mimeType: 'image/png', buffer: png,
  });
  await expect(page.getByTestId('button-generate-redesign')).toBeEnabled();
  await page.getByTestId('button-generate-redesign').click();
  await expect.poll(() => savedBody).toBeDefined();
  expect(savedBody?.changeCategories).not.toContain('sofa-sectional');
  expect(savedBody?.changeCategories).toContain('rug');
  expect(savedBody?.products).toEqual([{ productId: catalog[1].id }]);
  expect(unexpected.filter(item => !item.includes('/analyze'))).toEqual([]);
});
