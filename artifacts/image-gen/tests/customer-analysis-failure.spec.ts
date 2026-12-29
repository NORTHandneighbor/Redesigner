import { expect, test } from '@playwright/test';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG3sAAAAASUVORK5CYII=', 'base64');
const catalog = [{
  id: '10000000-0000-4000-8000-000000000001', name: 'Linen sofa', category: 'sofa',
  imageUrl: '/offline.png', imageVerification: { eligibleForRedesign: true },
}];

test('customer analysis failure hides the spinner and retries the same saved room once', async ({ page }) => {
  let analyzeCalls = 0;
  let status = 'analysis-required';
  await page.route('**/offline.png', route => route.fulfill({ contentType: 'image/png', body: png }));
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const json = (body: unknown, code = 200) => route.fulfill({ status: code, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/api/catalog') return json(catalog);
    if (path === '/api/image-gen/upload') return json({ storageKey: '/objects/uploads/offline', generateToken: 'offline', previewUrl: '/offline.png' });
    if (path === '/api/image-gen/drafts' && req.method() === 'POST')
      return json({ id: 'offline-room', token: 'offline-token', status: 'analysis-required', roomType: 'living-room',
        products: [{ productId: catalog[0].id, name: 'Linen sofa' }] }, 201);
    if (path.endsWith('/finds')) return json([]);
    if (path.endsWith('/analyze')) {
      analyzeCalls++;
      if (analyzeCalls === 1) {
        status = 'analysis-failed';
        return json({ id: 'offline-room', token: 'offline-token', status: 'analyzing',
          products: [{ productId: catalog[0].id, name: 'Linen sofa' }] }, 202);
      }
      return json({ error: 'Room analysis is already in progress or this selection is unavailable. Read its status; do not automatically resubmit.' }, 409);
    }
    if (path === '/api/image-gen/drafts/offline-room')
      return json({ id: 'offline-room', status, roomType: 'living-room',
        products: [{ productId: catalog[0].id, name: 'Linen sofa' }],
        analysisError: status === 'analysis-failed' ? 'Room analysis needs to be retried.' : undefined });
    return json({ error: 'Unexpected request' }, 403);
  });

  await page.goto('customer/start');
  await page.getByTestId('input-room-photo').setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: png });
  await page.getByTestId('button-generate-redesign').click();
  await expect(page.getByRole('alert')).toContainText("We couldn't finish this redesign");
  await expect(page.getByTestId('customer-generating')).toHaveCount(0);
  await expect(page.getByTestId('button-analyze-room')).toHaveText('Try again');
  expect(analyzeCalls).toBe(1);
  await page.getByTestId('button-analyze-room').click();
  await expect.poll(() => analyzeCalls).toBe(2);
  await expect(page.getByTestId('customer-generating')).toHaveCount(0);
});
