import { test, expect } from '@playwright/test';

test('draft preparation sends current complete inputs, clears obsolete errors and never clips notes', async ({ page }) => {
  const products = [
    { id: '78195134-5e0b-415c-bd1e-162e22838420', name: "Macy's Radley Couch", category: 'sofa' },
    { id: 'd7629033-3501-4209-8935-01aea122b8f0', name: 'Everett Long Wood Foyer Table', category: 'console' },
    { id: '10000000-0000-4000-8000-000000000002', name: 'Selected vintage-pattern washable rug', category: 'rug' },
  ];
  const tinyPNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG3sAAAAASUVORK5CYII=', 'base64');
  const requests: Array<{ direction: string; products: Array<{ productId: string; placementIntent: string }> }> = [];
  let releaseLateError: (() => void) | undefined;
  let executeCalls = 0;
  const state = { id: 'offline-draft', status: 'prepared', roomType: 'living-room', direction: '', products: products.map(p => ({ name: p.name })), compilerWordCount: 328 };
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/api/catalog') return json(products.map(p => ({ ...p, imageUrl: '/offline.png', imageVerification: { eligibleForRedesign: true } })));
    if (path === '/api/image-gen/upload') return json({ storageKey: '/objects/uploads/offline', generateToken: 'offline', previewUrl: '/offline.png' });
    if (path.endsWith('/execute')) { executeCalls++; return route.abort(); }
    if (path === '/api/image-gen/drafts') {
      const body = req.postDataJSON(); requests.push(body);
      if (requests.length === 1) return json({ error: 'compiler produced 330 against maximum 325' }, 422);
      if (requests.length === 2) {
        await new Promise<void>(resolve => { releaseLateError = resolve; });
        return json({ error: 'obsolete response for previous Direction' }, 422);
      }
      state.direction = body.direction;
      return json({ ...state, token: 'offline-only' }, 201);
    }
    if (path.endsWith('/assets/outbound-request-body.json')) return json({ offline: true });
    if (path.includes('/assets/')) return route.fulfill({ contentType: 'image/png', body: tinyPNG });
    if (path === '/api/image-gen/drafts/offline-draft') return json(state);
    throw new Error(`Unexpected API call ${req.method()} ${path}`);
  });
  await page.route('**/offline.png', route => route.fulfill({ contentType: 'image/png', body: tinyPNG }));
  await page.goto('?draft=1');
  await page.getByTestId('input-room-photo').setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: tinyPNG });
  for (const p of products) await page.getByTestId(`button-product-${p.id}`).click();
  const couch = page.getByTestId(`input-placement-${products[0].id}`);
  const couchNote = 'Rotate the entire Radley toward the focal wall. Preserve left chaise, two middle seats, corner and backed right return; do not mirror or rearrange modules. From behind, the catalog-left chaise belongs image-right near the window. Never turn the backed return into another chaise.';
  await couch.fill('a'.repeat(501));
  await expect(couch).toHaveValue('a'.repeat(501));
  await expect(page.getByText('Over 500 characters.', { exact: false })).toBeVisible();
  await expect(page.getByTestId('button-prepare-draft')).toBeDisabled();
  await couch.fill(couchNote);
  await expect(couch).toHaveValue(couchNote);
  await page.getByTestId(`input-placement-${products[1].id}`).fill('Place Everett against the back wall opposite the couch.');
  await page.getByTestId(`input-placement-${products[2].id}`).fill('Place the rug beneath the seating zone.');
  const direction = page.getByTestId('input-direction');
  await direction.fill('a'.repeat(278));
  await page.getByTestId('button-prepare-draft').click();
  await expect(page.getByRole('alert')).toContainText('compiler produced 330');
  await direction.fill('b'.repeat(206));
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByTestId('button-prepare-draft').click();
  await expect.poll(() => requests.length).toBe(2);
  await direction.fill('c'.repeat(206));
  releaseLateError!();
  await expect(page.getByTestId('button-prepare-draft')).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await direction.fill('b'.repeat(206));
  await page.getByTestId('button-prepare-draft').click();
  await expect(page.getByTestId('text-compiled-word-count')).toHaveCount(0);
  await expect(page.getByTestId('panel-draft-status')).toBeVisible();
  expect(requests.map(r => r.direction)).toEqual(['a'.repeat(278), 'b'.repeat(206), 'b'.repeat(206)]);
  for (const r of requests) {
    expect(r.products.map(p => p.productId)).toEqual(products.map(p => p.id));
    expect(r.products[0].placementIntent).toBe(couchNote);
    expect(r.products[1].placementIntent).toBe('Place Everett against the back wall opposite the couch.');
  }
  expect(executeCalls).toBe(0);
});