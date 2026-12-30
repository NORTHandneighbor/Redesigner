import { test, expect } from '@playwright/test';

test('studio keep list shows a conflict note and still saves when nothing is kept', async ({ page }) => {
  const sofa = { id: '10000000-0000-4000-8000-000000000001', name: "Macy's Radley Couch", category: 'sofa' };
  const tinyPNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG3sAAAAASUVORK5CYII=', 'base64');
  const bodies: Array<Record<string, unknown>> = [];
  await page.route('**/api/**', async route => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (pathname === '/api/catalog') return json([{ ...sofa, imageUrl: '/offline.png', imageVerification: { eligibleForRedesign: true } }]);
    if (pathname === '/api/image-gen/upload') return json({ storageKey: '/objects/uploads/30000000-0000-4000-8000-000000000001', generateToken: 'offline', previewUrl: '/offline.png' });
    if (pathname === '/api/image-gen/drafts' && req.method() === 'POST') {
      bodies.push(req.postDataJSON());
      return json({ id: 'offline-studio', token: 'offline-token', status: 'analysis-required', roomType: 'living-room', keepCategories: bodies.at(-1)?.keepCategories ?? [], products: [{ name: sofa.name }] }, 201);
    }
    if (pathname === '/api/image-gen/drafts/offline-studio') return json({ id: 'offline-studio', status: 'analysis-required', roomType: 'living-room', keepCategories: bodies.at(-1)?.keepCategories ?? [], products: [{ name: sofa.name }] });
    return json({ error: 'blocked' }, 403);
  });
  await page.route('**/offline.png', route => route.fulfill({ contentType: 'image/png', body: tinyPNG }));
  await page.goto('?studio=1');
  await page.getByTestId('input-room-photo').setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: tinyPNG });
  await page.getByTestId(`button-product-${sofa.id}`).click();
  await expect(page.getByTestId('studio-keep-categories')).toBeVisible();
  await expect(page.getByTestId('keep-category-sofa-sectional')).not.toBeChecked();
  await page.getByTestId('keep-category-sofa-sectional').check();
  await expect(page.getByTestId(`studio-keep-conflict-${sofa.id}`)).toContainText('You kept Sofa / sectional and also picked');
  await expect(page.getByTestId('button-prepare-draft')).toBeEnabled();
  await page.getByTestId('keep-category-sofa-sectional').uncheck();
  await page.getByTestId('button-prepare-draft').click();
  await expect(page.getByTestId('panel-draft-status')).toBeVisible();
  expect(bodies).toHaveLength(1);
  expect(bodies[0].keepCategories).toEqual([]);
  expect(bodies[0].changeCategories).toBeUndefined();
  expect(bodies[0].products).toEqual([{ productId: sofa.id }]);
});
