import { expect, test } from '@playwright/test';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG3sAAAAASUVORK5CYII=', 'base64');
const image = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#eee"/></svg>');
const catalog = [
  { id: 'living-sofa', name: 'Linen sofa', category: 'sofa', productSubcategory: 'sofa', imageUrl: image,
    imageVerification: { eligibleForRedesign: true } },
  { id: 'living-rug', name: 'Woven rug', category: 'rug', productSubcategory: 'area-rug', imageUrl: image,
    imageVerification: { eligibleForRedesign: true } },
  { id: 'bed-frame', name: 'Oak bed', category: 'bed', productSubcategory: 'bed', imageUrl: image,
    imageVerification: { eligibleForRedesign: true } },
];

test('customer selects room categories before products and sends them with the saved project', async ({ page }) => {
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
        changeCategories: savedBody?.changeCategories ?? [], products: [{ productId: 'living-sofa', name: 'Linen sofa' }] });
    unexpected.push(`${req.method()} ${pathname}`);
    return json({ error: 'This test blocks all unmocked requests.' }, 403);
  });

  await page.goto('customer/start');
  const room = page.getByTestId('select-room-type');
  await expect(room).toHaveValue('living-room');
  const expectedDefaults = ['sofa-sectional', 'accent-chairs', 'coffee-table', 'side-tables', 'rug', 'lighting', 'decor-plants'];
  for (const category of expectedDefaults)
    await expect(page.getByTestId(`change-category-${category}`)).toBeChecked();

  await room.selectOption('bedroom');
  await expect(page.getByTestId('change-category-bed')).toBeChecked();
  await expect(page.getByTestId('change-category-sofa-sectional')).toHaveCount(0);
  await room.selectOption('living-room');

  const bedCard = page.getByTestId('card-product-bed-frame');
  await expect(bedCard.getByTestId('button-product-bed-frame')).toBeDisabled();
  await expect(bedCard).toContainText('add its category');
  await page.getByTestId('input-room-photo').setInputFiles({
    name: 'room.png', mimeType: 'image/png', buffer: png,
  });
  await page.getByTestId('button-product-living-sofa').click();
  await page.getByTestId('button-prepare-draft').click();
  await expect.poll(() => savedBody).toBeDefined();
  expect(savedBody?.changeCategories).toEqual(expectedDefaults);
  expect(savedBody?.products).toEqual([{ productId: 'living-sofa' }]);
  expect(unexpected).toEqual([]);
});
