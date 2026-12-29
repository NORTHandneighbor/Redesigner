import { expect, test, type Page } from '@playwright/test';
import { offlinePhotoAnalysis } from '../../api-server/src/lib/roomAnalysisPhoto.fixture';
import { applyCustomerMeasurements } from '../../api-server/src/lib/roomAnalysisPhoto';
import { proposePhotoAwareRoomLayout } from '../../api-server/src/lib/roomLayoutPlan';
import type { AppDraftState } from '@workspace/api-client-react';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG3sAAAAASUVORK5CYII=', 'base64');
async function mockCustomer(page: Page, count: number, blocking = false, failOnce = false, replacements = false, legacy = false, customerRoute = false) {
  const roles = ['sofa', 'rug', 'curtains', 'chandelier'];
  const products = Array.from({ length: count }, (_, i) => ({
    id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    name: replacements ? `Selected ${roles[i]}` : `Selected chair ${i + 1}`,
    category: replacements ? roles[i] : 'chair', imageUrl: '/offline.png',
    imageVerification: { eligibleForRedesign: true },
  }));
  const analysis = offlinePhotoAnalysis('a'.repeat(64));
  if (replacements) {
    const o = analysis.observations;
    o.permanentFeatures = [];
    o.existingFurniture[0].zoneId = 'main-zone';
    o.existingFurniture.push(
      { ...o.existingFurniture[0], id: 'old-rug', productType: 'rug', functionalRole: 'rug', description: 'Existing rug' },
      { ...o.existingFurniture[0], id: 'old-curtains', productType: 'curtains', functionalRole: 'window-treatment',
        wallId: 'back-wall', position: 'visible window', zoneId: null, description: 'Existing curtains' },
    );
    o.usableFurnitureZones[0].blockedBy = ['old-sofa', 'old-rug'];
    o.ceilingFixtures[0].description = 'Existing pendant light';
  }
  const proposal: NonNullable<AppDraftState['proposal']> = replacements
    ? proposePhotoAwareRoomLayout(analysis, applyCustomerMeasurements(analysis, {}),
      products.map(p => ({ ...p, widthIn: 30, depthIn: 20 })))
    : {
    version: 2 as const, mode: 'photo-aware' as const, label: 'Photo-informed arrangement', verifiedFit: false as const, roomDimensions: null,
    notes: ['Photo-informed placements; numeric dimensions remain unknown unless customer supplied.'],
    items: products.map(p => ({ productId: p.id, productName: p.name, preference: '', source: 'suggested' as const,
      placementIntent: 'Use the observed seating zone (main-zone). Face the back wall.', zoneId: 'main-zone', wallId: 'back-wall',
      orientation: 'Face the back focal wall; keep the exact catalog configuration.',
      fit: { status: 'unverified' as 'unverified' | 'footprint-verified' | 'conflict', explanation: 'No measured zone footprint supplied.' },
      guidance: [], warnings: ['Physical fit and overall circulation are unverified.'] })),
    conflicts: blocking ? [{ code: 'architecture', productIds: [products[0].id], blocking: true,
      message: 'This preference would change a window. Revise it before preparing.' }] : [],
  };
  const state: AppDraftState = {
    id: 'offline-customer', status: 'analysis-required', roomType: 'living-room', approved: false, estimatedFit: true,
    createdAt: '2026-10-02T00:00:00.000Z',
    compilerWordCount: 327, // deliberately present in response; must never appear in the main customer view
    products: products.map(p => ({ productId: p.id, name: p.name, preference: '',
      shopUrl: `https://shop.example/${p.id}`, price: 250, currency: 'USD',
      referenceAvailable: true, placementIntent: 'In a supporting seating position.' })),
    referenceCapacity: { required: count, supported: 7, withinCapacity: count <= 7, missingProductIds: [],
      message: count > 7 ? 'Your selection is saved. The image needs too many product photos; no selected item has been removed.' : 'All product photos fit the current request capacity; fidelity is not verified.' },
  };
  const saves: Array<{ customerFlow: boolean; products: Array<{ productId: string; placementIntent?: string }>; direction?: string }> = [];
  let prepareCalls = 0, executeCalls = 0, analysisCalls = 0;
  const measureSaves: unknown[] = [];
  let frozen: string | undefined;
  await page.route('**/offline.png', r => r.fulfill({ contentType: 'image/png', body: png }));
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const json = (x: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
    if (path === '/api/catalog') return json(products);
    if (path === '/api/image-gen/upload') return json({ storageKey: '/objects/uploads/offline', generateToken: 'offline', previewUrl: '/offline.png' });
    if (path === '/api/image-gen/drafts') {
      saves.push(req.postDataJSON()); state.measurements = req.postDataJSON().measurements ?? {};
      return json({ ...state, token: 'offline-token' }, 201);
    }
    expect(req.headers()['x-draft-token']).toBe(path.includes('offline-revised') ? 'revised-token' : 'offline-token');
    if (path.endsWith('/analyze')) {
      analysisCalls++;
      if (failOnce && analysisCalls === 1) {
        state.status = 'analysis-failed'; state.analysisError = 'Room analysis needs to be retried. Everything is saved.';
      } else {
        if (legacy && analysisCalls === 1) delete analysis.policy;
        else analysis.policy = 'replacement-aware-v1';
        state.status = 'layout-review'; state.roomAnalysis = analysis; state.proposal = proposal; delete state.analysisError;
        state.effectiveMeasurements = applyCustomerMeasurements(analysis, state.measurements ?? {});
      }
      return json({ ...state, status: 'analyzing', token: state.id === 'offline-revised' ? 'revised-token' : 'offline-token',
        roomAnalysis: undefined, proposal: undefined }, 202);
    }
    if (path.endsWith('/measurements')) {
      const measurements = req.postDataJSON(); measureSaves.push(measurements);
      if (state.status === 'prepared') state.id = 'offline-revised';
      state.measurements = measurements; state.effectiveMeasurements = applyCustomerMeasurements(analysis, measurements);
      state.status = 'layout-review';
      const zone = measurements.zoneDimensionsIn?.['main-zone'];
      for (const item of proposal.items) item.fit = {
        status: !zone ? 'unverified' : zone.widthIn >= 30 && zone.depthIn >= 20 ? 'footprint-verified' : 'conflict',
        explanation: !zone ? 'Zone size unknown.' : 'Measured-zone footprint only; combined fit and circulation remain unverified.',
      };
      return json({ ...state, token: state.id === 'offline-revised' ? 'revised-token' : 'offline-token' });
    }
    if (path.endsWith('/prepare')) {
      prepareCalls++; expect(state.products).toHaveLength(count);
      state.status = 'prepared'; frozen = JSON.stringify(state); return json(state);
    }
    if (path.endsWith('/execute')) {
      executeCalls++; expect(req.headers()['x-draft-intent']).toBe('single-attempt-no-grading');
      state.status = 'draft-review-required'; return json({ ...state, status: 'rendering' }, 202);
    }
    if (path === `/api/image-gen/drafts/${state.id}`) return json(state);
    if (path.endsWith('/review')) return json({ version: 0, requests: [], revisions: [{ id: 'draft-1', number: 1,
      status: 'rendered', approved: false, assetName: 'draft.png', productIds: products.map(p => p.id), createdAt: state.createdAt }] });
    if (req.method() === 'GET' && path.endsWith('/finds')) return json([]);
    if (req.method() === 'GET' && path === `/api/image-gen/drafts/${state.id}/resume`)
      return json({ state, token: 'offline-token', resumeToken: `1.${'a'.repeat(64)}` });
    if (path.endsWith('.json') && path.includes('/assets/')) return json({ offline: true });
    if (path.includes('/assets/')) return route.fulfill({ contentType: 'image/png', body: png });
    throw new Error(`Unexpected API call: ${req.method()} ${path}`);
  });
  await page.goto(customerRoute ? 'customer/start' : '?draft=1');
  await page.getByTestId('input-room-photo').setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: png });
  for (const p of products) await page.getByTestId(`button-product-${p.id}`).click();
  return { products, saves, measureSaves, frozen: () => frozen, backendStatus: () => state.status, analysisCalls: () => analysisCalls, prepareCalls: () => prepareCalls, executeCalls: () => executeCalls };
}
async function analyzeSaved(page: Page) {
  await page.getByTestId('button-analyze-room').click();
  await expect(page.getByTestId('panel-room-analysis')).toBeVisible();
}

test('customer fresh-start route isolates old drafts and completes the clean explicit journey', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('image-gen.draft.ref')) localStorage.setItem('image-gen.draft.ref', JSON.stringify({ id: 'old-developer', token: 'dev-only' }));
    if (!sessionStorage.getItem('north-neighbor.customer.draft')) sessionStorage.setItem('north-neighbor.customer.draft', JSON.stringify({ id: 'old-customer', token: 'customer-only' }));
  });
  // Block every off-origin request; all API interactions below are mocked.
  await page.route('**/*', r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.fallback() : r.abort());
  const m = await mockCustomer(page, 2, false, false, false, false, true);
  const clean = async () => expect(await page.locator('main').innerText()).not.toMatch(/evidence|provider|diagnostic|regression|receipt|exact request|compiler|offline-customer|HTTP \d{3}/i);
  const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
  await expect(page.getByRole('heading', { name: 'Furnish your room', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Choose products \(2\/12\)/ })).toBeVisible();
  await noOverflow();
  if (testInfo.project.name === 'mobile-chromium') {
    for (const id of ['button-prepare-draft', `button-product-${m.products[0].id}`]) {
      expect(await page.getByTestId(id).evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }
  }
  if (testInfo.project.name === 'mobile-chromium') await page.screenshot({ path: '../../screenshots/customer-fresh-start-mobile.png', fullPage: true });
  await clean(); expect(m.analysisCalls()).toBe(0); expect(m.executeCalls()).toBe(0);
  const first = m.products[0].id;
  await page.getByTestId(`input-placement-${first}`).fill('Place by the window.');
  await page.getByTestId('input-room-width').fill('14');
  await page.getByText('Product size (inches, optional)').first().click();
  await page.getByTestId(`input-product-w-${first}`).fill('43');
  await page.getByTestId('button-prepare-draft').click();
  await expect(page.getByTestId('button-analyze-room')).toBeVisible();
  expect(m.analysisCalls()).toBe(0); expect(m.executeCalls()).toBe(0);
  expect(m.saves[0].products[0].placementIntent).toBe('Place by the window.');
  expect((m.saves[0] as any).measurements.productDimensionsIn[first].widthIn).toBe(43);
  expect((m.saves[0] as any).measurements.roomWidthFt).toBe(14);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('image-gen.draft.ref')!).id)).toBe('old-developer');
  await expect(page).toHaveURL(/\/image-gen\/customer$/);
  await page.reload(); await expect(page.getByTestId('button-analyze-room')).toBeVisible();
  expect(m.analysisCalls()).toBe(0); expect(m.executeCalls()).toBe(0);
  await clean(); await analyzeSaved(page); expect(m.analysisCalls()).toBe(1);
  await clean(); expect(m.executeCalls()).toBe(0);
  await expect(page.getByTestId('panel-proposed-layout')).toBeVisible();
  await noOverflow();
  if (testInfo.project.name === 'mobile-chromium') await page.screenshot({ path: '../../screenshots/customer-arrangement-mobile.png', fullPage: true });
  await page.getByTestId('button-prepare-selection').click();
  await expect(page.getByTestId('button-generate-draft')).toBeEnabled();
  await expect(page.getByText(/one paid render/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve arrangement and create image' })).toBeVisible();
  await noOverflow();
  if (testInfo.project.name === 'mobile-chromium') {
    expect(await page.getByTestId('button-generate-draft').evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  expect(m.prepareCalls()).toBe(1); expect(m.executeCalls()).toBe(0); await clean();
  if (testInfo.project.name === 'mobile-chromium') await page.screenshot({ path: '../../screenshots/customer-paid-confirmation-mobile.png', fullPage: true });
  await page.getByTestId('button-generate-draft').click();
  await expect(page.getByTestId('panel-draft-result')).toBeVisible();
  const shopLinks = page.locator('[data-testid^="link-shop-product-"]');
  await expect(shopLinks).toHaveCount(2);
  await expect(shopLinks.first()).toHaveAttribute('href', `https://shop.example/${m.products[0].id}`);
  await expect(shopLinks.first()).toHaveAttribute('target', '_blank');
  await expect(shopLinks.first()).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.getByTestId('panel-draft-review')).toBeVisible();
  await expect(page.getByTestId('revision-draft-1')).toBeVisible();
  await noOverflow();
  await clean(); expect(m.executeCalls()).toBe(1); expect(m.analysisCalls()).toBe(1);
  expect(m.backendStatus()).toBe('draft-review-required');
  await page.getByTestId('link-new-draft').click();
  await expect(page.getByTestId('input-room-photo')).toBeVisible();
  await expect(page.getByTestId('panel-draft-result')).toHaveCount(0);
  expect(m.executeCalls()).toBe(1); expect(m.analysisCalls()).toBe(1); await clean();
  expect(m.backendStatus()).toBe('draft-review-required');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('image-gen.draft.ref')!).id)).toBe('old-developer');
  await noOverflow();
});

test('eight blank-note selections save and survive reload; capacity blocks rendering without losing items', async ({ page }) => {
  const mock = await mockCustomer(page, 8);
  await expect(page.getByTestId('button-prepare-draft')).toBeEnabled();
  await page.getByTestId('button-prepare-draft').click();
  expect(mock.analysisCalls()).toBe(0);
  await expect(page.getByTestId('button-analyze-room')).toBeVisible();
  await expect(page.getByTestId('panel-proposed-layout')).not.toBeVisible();
  await analyzeSaved(page);
  await expect(page.getByTestId('panel-proposed-layout')).toBeVisible();
  expect(mock.saves[0].customerFlow).toBe(true);
  expect(mock.saves[0].direction).toBeUndefined();
  expect(mock.saves[0].products.map(p => p.productId)).toEqual(mock.products.map(p => p.id));
  expect(mock.saves[0].products.every(p => p.placementIntent === undefined)).toBe(true);
  for (const p of mock.products) await expect(page.getByTestId(`item-proposal-${p.id}`)).toBeVisible();
  await expect(page.getByTestId('button-prepare-selection')).toBeDisabled();
  await expect(page.getByText('Photo-informed arrangement', { exact: true })).toBeVisible();
  await expect(page.locator('main')).not.toContainText('Radley');
  await expect(page.locator('main')).not.toContainText('327');
  await expect(page.locator('main')).not.toContainText('Compiled prompt');
  await page.reload();
  await expect(page.getByTestId('panel-proposed-layout')).toBeVisible();
  for (const p of mock.products) await expect(page.getByTestId(`item-proposal-${p.id}`)).toBeVisible();
  expect(mock.prepareCalls()).toBe(0);
  expect(mock.executeCalls()).toBe(0);
});

test('furnished room shows replacement intent for sofa, rug, curtains and light without generating an image', async ({ page }) => {
  const mock = await mockCustomer(page, 4, false, false, true);
  await page.getByTestId('button-prepare-draft').click();
  await analyzeSaved(page);
  for (const p of mock.products)
     await expect(page.getByTestId(`text-action-${p.id}`)).toContainText('Replace existing same-role item');
  await expect(page.getByTestId('panel-proposed-layout')).not.toContainText('no reliable usable zone');
  await expect(page.getByTestId('panel-proposed-layout')).toContainText('Intent:');
  await expect(page.getByTestId('panel-proposed-layout')).not.toContainText('Footprint verified');
  await expect(page.getByTestId('button-prepare-selection')).toBeEnabled();
  await expect(page.getByTestId('input-zone-width-old-rug')).not.toBeVisible(); // Shared seating footprint, not an invented duplicate.
  await page.getByTestId('button-prepare-selection').click();
  await expect(page.getByTestId('button-generate-draft')).toBeEnabled();
  expect(mock.executeCalls()).toBe(0);
});

test('older successful analysis can explicitly re-analyze the saved photo without another upload or selection', async ({ page }) => {
  const mock = await mockCustomer(page, 4, false, false, false, true);
  await page.getByTestId('button-prepare-draft').click();
  await analyzeSaved(page);
  expect(mock.analysisCalls()).toBe(1);
  await expect(page.getByTestId('button-reanalyze-saved-room')).toBeVisible();
  await page.getByTestId('button-read-status').click();
  expect(mock.analysisCalls()).toBe(1);
  await page.getByTestId('button-reanalyze-saved-room').click();
  await expect(page.getByTestId('button-reanalyze-saved-room')).not.toBeVisible();
  await expect(page.getByTestId('panel-proposed-layout')).toBeVisible();
  expect(mock.analysisCalls()).toBe(2);
  expect(mock.saves).toHaveLength(1);
  expect(mock.executeCalls()).toBe(0);
});

test('five selected products use separate review, prepare and explicitly mocked render; no automatic execution', async ({ page }) => {
  const mock = await mockCustomer(page, 5);
  await page.getByTestId('button-prepare-draft').click();
  await analyzeSaved(page);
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
  await analyzeSaved(page);
  await expect(page.getByText('This preference would change a window.', { exact: false })).toBeVisible();
  await expect(page.getByTestId('button-prepare-selection')).toBeDisabled();
  for (const p of mock.products) await expect(page.getByTestId(`item-proposal-${p.id}`)).toBeVisible();
  expect(mock.prepareCalls()).toBe(0);
  expect(mock.executeCalls()).toBe(0);
});
test('analysis failure retains source, products and preferences; explicit retry works without automatic preparation', async ({ page }) => {
  const mock = await mockCustomer(page, 4, false, true);
  await page.getByTestId(`input-placement-${mock.products[0].id}`).fill('My full optional preference');
  await page.getByTestId('input-room-width').fill('12');
  await page.getByTestId('button-prepare-draft').click();
  await page.getByTestId('button-analyze-room').click();
  await expect(page.getByTestId('text-analysis-error')).toContainText('needs to be retried');
  await expect(page.getByTestId('panel-proposed-layout')).not.toBeVisible();
  await expect(page.getByAltText('Uploaded room, unchanged and uncropped')).toBeVisible();
  expect(mock.saves[0].products[0].placementIntent).toBe('My full optional preference');
  expect(mock.saves[0].products).toHaveLength(4);
  await page.reload();
  await expect(page.getByTestId('text-analysis-error')).toBeVisible();
  expect(mock.analysisCalls()).toBe(1);
  await analyzeSaved(page);
  expect(mock.analysisCalls()).toBe(2);
  expect(mock.prepareCalls()).toBe(0); expect(mock.executeCalls()).toBe(0);
});
test('measurement overrides replan without vision and show footprint-only verification', async ({ page }, testInfo) => {
  const mock = await mockCustomer(page, 4);
  await page.getByTestId('button-prepare-draft').click(); await analyzeSaved(page);
  await page.getByTestId('input-room-width').fill('5');
  await page.getByTestId('input-zone-width-main-zone').fill('40');
  await page.getByTestId('input-zone-depth-main-zone').fill('30');
  await page.getByTestId('button-save-measurements').click();
   await expect(page.getByTestId(`text-fit-${mock.products[0].id}`)).toContainText('Footprint verified (measured zone only');
  expect(mock.measureSaves).toHaveLength(1);
  expect(mock.measureSaves[0]).toMatchObject({ roomWidthFt: 5, zoneDimensionsIn: { 'main-zone': { widthIn: 40, depthIn: 30 } } });
  expect(mock.analysisCalls()).toBe(1);
  await expect(page.getByTestId('panel-room-analysis')).toContainText('customer supplied');
  await expect(page.getByTestId('panel-room-analysis')).not.toContainText('offline-mock');
  await page.getByTestId('panel-room-analysis').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `../../screenshots/room-analysis-review-${testInfo.project.name}.jpg` });
  expect(mock.executeCalls()).toBe(0);
});
test('measurement edit after prepare adopts a new draft capability while frozen preparation stays unchanged', async ({ page }) => {
  const mock = await mockCustomer(page, 4);
  await page.getByTestId('button-prepare-draft').click(); await analyzeSaved(page);
  await page.getByTestId('button-prepare-selection').click();
  await expect(page.getByTestId('button-generate-draft')).toBeEnabled();
  const frozen = mock.frozen();
  await page.getByTestId('input-room-width').fill('9');
  await page.getByTestId('button-save-measurements').click();
  await expect(page.getByTestId('text-draft-status')).toContainText('layout-review');
  const capability = await page.evaluate(() => JSON.parse(localStorage.getItem('image-gen.draft.ref') || '{}'));
  expect(capability.id).toBe('offline-revised'); expect(capability.token).toBe('revised-token');
  expect(mock.frozen()).toBe(frozen);
  expect(mock.analysisCalls()).toBe(1); expect(mock.executeCalls()).toBe(0);
});
test('invalid measurements block saving and unsaved fields survive read-only status refresh', async ({ page }) => {
  const mock = await mockCustomer(page, 4);
  await page.getByTestId('button-prepare-draft').click(); await analyzeSaved(page);
  await page.getByTestId('input-room-width').fill('-1');
  await expect(page.getByTestId('button-save-measurements')).toBeDisabled();
  await page.getByTestId('input-room-width').fill('7.5');
  await page.getByTestId('input-zone-width-main-zone').fill('40');
  await expect(page.getByTestId('button-save-measurements')).toBeDisabled();
  await page.getByTestId('button-read-status').click();
  await expect(page.getByTestId('input-room-width')).toHaveValue('7.5');
  expect(mock.analysisCalls()).toBe(1); expect(mock.measureSaves).toHaveLength(0);
});