import { expect, test, type Page, type Route } from '@playwright/test';
import { offlinePhotoAnalysis } from '../../api-server/src/lib/roomAnalysisPhoto.fixture';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG3sAAAAASUVORK5CYII=', 'base64');
const products = [
  { id: 'guided-product-1', name: 'Macy’s Radley Sectional', category: 'sofa', imageUrl: '/offline.png' },
  { id: 'guided-product-2', name: 'Lucca Iron Chandelier', category: 'chandelier', imageUrl: '/offline.png' },
  { id: 'guided-product-3', name: 'Cameron Storage System', category: 'storage', imageUrl: '/offline.png' },
  { id: 'guided-product-4', name: 'Marlow accent chair', category: 'chair', imageUrl: '/offline.png' },
].map(p => ({ ...p, imageVerification: { eligibleForRedesign: true } }));
const ids = products.map(p => p.id);
const options = [
  [{ id: 'planner-sofa-main', role: 'seating', description: 'Existing sectional', existingObjectIds: ['existing-sofa'], zoneId: 'seating-zone', position: 'Current seating area' }],
  [{ id: 'planner-ceiling-fixture', role: 'ceiling', description: 'Existing pendant light', existingObjectIds: ['existing-fixture'], zoneId: 'ceiling-zone', position: 'Existing ceiling connection' }],
  [{ id: 'planner-storage-cabinet', role: 'storage', description: 'Existing cabinet', existingObjectIds: ['existing-cabinet'], zoneId: 'storage-zone', position: 'Current storage wall' }],
  [],
];

function makeItem(i: number, unresolved = true) {
  const p = products[i];
  return {
    productId: p.id, productName: p.name, preference: '', source: 'suggested',
    placementIntent: 'Keep the original photo context.',
    role: ['seating', 'ceiling', 'storage', 'supporting'][i],
    action: unresolved ? 'review' : 'add',
    fit: { status: unresolved ? 'conflict' : 'unverified', explanation: 'PRIVATE FIT EXPLANATION; must not appear to customer.' },
    guidance: [], warnings: [], zoneId: 'internal-zone', orientation: 'PRIVATE ORIENTATION',
    replacementOptions: options[i],
  };
}

function makeStatus() {
  const analysis = offlinePhotoAnalysis('a'.repeat(64));
  analysis.policy = 'replacement-aware-v1';
  analysis.observations.permanentFeatures = [];
  analysis.observations.existingFurniture = [
    { id: 'existing-sofa', productType: 'sofa', functionalRole: 'seating', description: 'Existing sectional', wallId: 'wall-a', position: 'Current seating area', zoneId: 'seating-zone', confidence: 'high', provenance: 'photo' },
    { id: 'existing-fixture', productType: 'ceiling-fixture', functionalRole: 'ceiling', description: 'Existing pendant light', position: 'Existing ceiling connection', confidence: 'high', provenance: 'photo' },
    { id: 'existing-cabinet', productType: 'cabinet', functionalRole: 'storage', description: 'Existing cabinet', wallId: 'wall-b', position: 'Current storage wall', zoneId: 'storage-zone', confidence: 'high', provenance: 'photo' },
  ] as any;
  const proposal = {
    version: 2, mode: 'photo-aware', label: 'Private planner output', verifiedFit: false, roomDimensions: null,
    notes: ['Private planner detail.'], replacementCandidates: options.flat(),
    conflicts: ids.map((productId, i) => ({ code: 'placement-review', productIds: [productId], blocking: true, message: `PRIVATE BLOCKER ${i + 1}` })),
    items: products.map((_, i) => makeItem(i)),
  };
  return {
    id: 'guided-fixture-draft', token: 'guided-fixture-token', status: 'analysis-required',
    roomType: 'living-room', approved: false, estimatedFit: true, createdAt: '2026-10-02T00:00:00.000Z',
    measurements: {}, products: products.map(p => ({ productId: p.id, name: p.name, referenceAvailable: true, placementIntent: '' })),
    correctionOptions: [{ observationId: 'existing-cabinet', description: 'Existing cabinet', wallId: 'wall-b', position: 'Current storage wall', confidence: 'high', provenance: 'photo' }],
    objectCorrections: [],
    referenceCapacity: { required: products.length, supported: 7, withinCapacity: true, missingProductIds: [], message: 'internal' },
    roomAnalysis: undefined, proposal: undefined, _analysis: analysis, _proposal: proposal,
    arrangementRevision: 0, omittedProductIds: [],
  } as any;
}

async function mockApi(page: Page) {
  const state = makeStatus();
  const calls: Array<{ method: string; path: string; body?: any }> = [];
  let arrangementCalls = 0, guidedCalls = 0, prepareCalls = 0, analyzeCalls = 0, executeCalls = 0;
  const json = (route: Route, value: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method(), path = url.pathname;
    if (path.startsWith('/api/')) {
      const body = method === 'POST' && request.headers()['content-type']?.includes('application/json')
        ? request.postDataJSON() : undefined;
      calls.push({ method, path, body });
      if (method === 'GET' && path === '/api/catalog') return json(route, products);
      if (method === 'POST' && path === '/api/image-gen/upload') return json(route, { storageKey: '/objects/guided-room', generateToken: 'fixture-upload', previewUrl: '/offline.png' });
      if (method === 'POST' && path === '/api/image-gen/drafts') return json(route, { ...state, token: 'guided-fixture-token' }, 201);
      if (method === 'GET' && path === '/api/image-gen/drafts/guided-fixture-draft') return json(route, state);
      if (method === 'GET' && path === '/api/image-gen/drafts/guided-fixture-draft/finds') return json(route, []);
      if (method === 'GET' && path.startsWith('/api/image-gen/drafts/guided-fixture-draft/assets/')) {
        const name = path.split('/').at(-1)!;
        if (name.endsWith('.json')) return json(route, { fixture: true });
        return route.fulfill({ status: 200, contentType: 'image/png', body: png });
      }
      if (method === 'POST' && path.endsWith('/analyze')) {
        analyzeCalls++; state.status = 'layout-review'; state.roomAnalysis = state._analysis; state.proposal = state._proposal;
        return json(route, state);
      }
      if (method === 'POST' && path.endsWith('/arrangement')) {
        arrangementCalls++;
        const applyNotes = () => {
          for (const p of body?.placements ?? [])
            state.products.find((item: any) => item.productId === p.productId).preference = p.placementIntent;
        };
        if (body?.objectCorrections) {
          applyNotes();
          state.arrangementRevision++;
          state.objectCorrections = body.objectCorrections.map((c: any) => ({ ...c,
            originalObservation: state._analysis.observations.existingFurniture.find((o: any) => o.id === c.observationId),
            provenance: 'user-supplied', updatedAt: '2026-10-03T00:00:00.000Z' }));
          state.proposal = {
            ...state._proposal,
            items: products.map((_, i) => i === 0
              ? { ...makeItem(i, false), action: 'replace', replacementOptions: options[i] }
              : makeItem(i)),
            conflicts: ids.slice(1).map(productId => ({ code: 'placement-review', productIds: [productId], blocking: true, message: 'PRIVATE CABINET REPLAN BLOCKER' })),
          };
          return json(route, state);
        }
        guidedCalls++;
        if (guidedCalls === 1) return json(route, { error: 'Fixture save failure' }, 409);
        applyNotes();
        const omitted = body?.omittedProductIds ?? state.omittedProductIds;
        state.omittedProductIds = [...omitted];
        state.arrangementRevision++;
        const restoreConflict = (guidedCalls === 2 || guidedCalls === 4) && !state.omittedProductIds.includes(ids[1]);
        state.proposal = {
          ...state._proposal,
          items: products.map((_, i) => ({ ...makeItem(i, restoreConflict && i === 1),
            preference: state.products[i].preference ?? '' })).filter(p => !state.omittedProductIds.includes(p.productId)),
          conflicts: restoreConflict ? [{ code: 'placement-review', productIds: [ids[1]], blocking: true, message: 'PRIVATE BLOCKER after restoration' }] : [],
        };
        return json(route, state);
      }
      if (method === 'POST' && path.endsWith('/prepare')) {
        prepareCalls++; state.status = 'prepared'; return json(route, state);
      }
      if (method === 'POST' && path.endsWith('/execute')) { executeCalls++; return json(route, { status: 'rendering' }, 202); }
      if (method === 'GET' && path.endsWith('/review')) return json(route, { requests: [], revisions: [] });
      throw new Error(`Blocked unexpected API request: ${method} ${path}`);
    }
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return route.abort();
    if (path === '/offline.png') return route.fulfill({ status: 200, contentType: 'image/png', body: png });
    return route.fallback();
  });
  return {
    state, calls, arrangementCalls: () => arrangementCalls, prepareCalls: () => prepareCalls,
    analyzeCalls: () => analyzeCalls, executeCalls: () => executeCalls,
    guidedCalls: () => guidedCalls,
  };
}

test('customer guided placement resolves conflicts only after backend validation and preserves excluded product ordering', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Focused 390×844 customer journey');
  const mock = await mockApi(page);
  await page.goto('customer/start');
  await page.getByTestId('input-room-photo').setInputFiles({ name: 'living-room.png', mimeType: 'image/png', buffer: png });
  await page.getByTestId('change-category-storage-bookcase').check();
  for (const p of products) await page.getByTestId(`button-product-${p.id}`).click();
  await page.getByTestId('button-prepare-draft').click();
  await expect(page.getByTestId('button-analyze-room')).toBeVisible();
  expect(mock.analyzeCalls()).toBe(0);
  await page.getByTestId('button-analyze-room').click();

  const layout = page.getByTestId('panel-proposed-layout');
  const guided = page.getByTestId('panel-guided-placement');
  await expect(layout).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
  await expect(layout.getByRole('heading', { name: 'Suggested arrangement', exact: true })).toBeVisible();
  await expect(layout).toContainText('We used your room photo, measurements, and selected pieces to plan the space. Review anything that needs your input below.');
  await expect(layout).toContainText('Some fit details may still need confirmation.');
  await expect(guided.getByRole('heading', { name: 'We need your help placing a few items.', exact: true })).toBeVisible();
  await expect(guided).toContainText('We found more than one possible spot for these pieces. Tell us where you’d like them before we create your room.');
  for (const p of products) await expect(page.getByTestId(`card-placement-${p.id}`)).toBeVisible();
  for (let i = 0; i < 3; i++) {
    const card = page.getByTestId(`card-placement-${ids[i]}`);
    await expect(card).toContainText(products[i].name);
    await expect(card.locator('input[type=radio][data-testid^="choice-replace-"]')).toHaveCount(options[i].length);
    for (const option of options[i]) await expect(page.getByTestId(`choice-replace-${ids[i]}-${option.id}`)).toBeVisible();
  }
  await expect(page.getByTestId(`card-placement-${ids[3]}`).locator('input[type=radio][data-testid^="choice-replace-"]')).toHaveCount(0);
  await expect(page.getByTestId('button-save-placement-choices')).toBeDisabled();
  for (const forbidden of ['PRIVATE BLOCKER', 'PRIVATE FIT EXPLANATION', 'PRIVATE ORIENTATION', 'internal-zone', 'Customer review required', 'Intent:', 'Fit:'])
    await expect(page.locator('main')).not.toContainText(forbidden);

  // Capture a readable viewport of the customer source/photo and first guided card.
  await layout.evaluate(el => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 10));
  await page.screenshot({ path: '../../screenshots/customer-placement-review-390.png' });
  await page.getByTestId(`choice-replace-${ids[0]}-${options[0][0].id}`).check();
  await page.getByTestId(`choice-replace-${ids[1]}-${options[1][0].id}`).check();
  await page.getByTestId(`choice-replace-${ids[2]}-${options[2][0].id}`).check();
  await page.getByTestId(`choice-other-${ids[3]}`).check();
  const note = page.getByTestId(`input-placement-${ids[3]}`);
  await expect(note).toBeVisible();
  const beforeOther = mock.calls.filter(c => c.method === 'POST' && c.path.endsWith('/arrangement')).length;
  const oversized = 'x'.repeat(501);
  await note.fill(oversized);
  await expect(note).toHaveValue(oversized);
  await expect(guided).toContainText('501/500');
  await expect(page.getByTestId('button-save-placement-choices')).toBeDisabled();
  expect(mock.calls.filter(c => c.method === 'POST' && c.path.endsWith('/arrangement')).length).toBe(beforeOther);
  await page.getByTestId(`card-placement-${ids[1]}`).scrollIntoViewIfNeeded();
  await page.screenshot({ path: '../../screenshots/customer-placement-choices-390.png' });
  await page.getByTestId(`choice-omit-${ids[3]}`).check();
  await expect(page.getByTestId('button-save-placement-choices')).toBeEnabled();
  await page.getByTestId(`choice-other-${ids[3]}`).check();
  await expect(note).toHaveValue(oversized);
  await expect(page.getByTestId('button-save-placement-choices')).toBeDisabled();
  const fullNote = 'y'.repeat(500);
  await note.fill(fullNote);
  await expect(guided).toContainText('500/500');
  await expect(page.getByTestId('button-save-placement-choices')).toBeEnabled();
  await page.getByTestId(`choice-replace-${ids[0]}-${options[0][0].id}`).check();
  await expect(page.getByTestId('button-save-placement-choices')).toBeEnabled();

  // A native cabinet confirmation may replan/resolve a guided item without locking or erasing pending guidance.
  const nativeNote = page.getByTestId(`placement-note-${ids[0]}`);
  await page.getByTestId('button-toggle-arrangement-editor').click();
  await nativeNote.fill('Keep this cabinet confirmation separate from the guided note.');
  await page.getByTestId('correction-existing-cabinet-removable').check();
  await expect(page.getByTestId('button-save-arrangement-notes')).toBeEnabled();
  await page.getByTestId('button-save-arrangement-notes').click();
  await expect(page.getByTestId('text-arrangement-saved')).toBeVisible();
  await expect(page.getByTestId(`card-placement-${ids[0]}`)).toBeVisible();
  await expect(page.getByTestId(`choice-replace-${ids[0]}-${options[0][0].id}`)).toBeChecked();
  await expect(note).toHaveValue(fullNote);
  expect(mock.state.arrangementRevision).toBe(1);
  expect(mock.state.proposal.items[0].action).toBe('replace');
  await expect(page.getByTestId('button-save-placement-choices')).toBeEnabled();

  // Fixture failure must preserve all selected choices and text, with no optimistic success.
  await page.getByTestId('button-save-placement-choices').click();
  await expect(page.getByTestId('text-placement-error')).toBeVisible();
  await expect(note).toHaveValue(fullNote);
  await expect(page.getByTestId(`choice-replace-${ids[0]}-${options[0][0].id}`)).toBeChecked();
  await expect(page.getByTestId(`choice-replace-${ids[1]}-${options[1][0].id}`)).toBeChecked();
  await expect(page.getByTestId(`choice-replace-${ids[2]}-${options[2][0].id}`)).toBeChecked();
  await expect(page.getByTestId(`choice-other-${ids[3]}`)).toBeChecked();
  await expect(page.getByTestId('button-prepare-selection')).toBeDisabled();
  await page.getByTestId('button-read-status').click();
   await expect(page.getByTestId('text-placement-error')).toBeVisible();
  await expect(note).toHaveValue(fullNote);
  await expect(page.getByTestId(`choice-replace-${ids[0]}-${options[0][0].id}`)).toBeChecked();
  await expect(page.getByTestId('button-prepare-selection')).toBeDisabled();

  // Server-authoritative success carries the complete exclusion list and full product records.
  await page.getByTestId('button-save-placement-choices').click();
  await expect(page.getByTestId('button-prepare-selection')).toBeDisabled();
  await expect(page.getByTestId('text-still-needs-input')).toBeVisible();
  await expect(page.getByTestId(`card-placement-${ids[0]}`)).toHaveCount(0);
  expect(mock.state.products.map((p: any) => p.productId)).toEqual(ids);
  expect(mock.state.omittedProductIds).toEqual([]);
  const guidedBodies = () => mock.calls.filter(c => c.method === 'POST' && c.path.endsWith('/arrangement') && !c.body?.objectCorrections);
  expect(guidedBodies()[1].body.expectedRevision).toBe(1);
  expect(guidedBodies()[1].body.placements.map((p: any) => p.productId)).toEqual(ids);
  expect(guidedBodies()[1].body.placements.find((p: any) => p.productId === ids[3]).placementIntent).toBe(fullNote);
  expect(guidedBodies()[1].body.placements.find((p: any) => p.productId === ids[0]).placementIntent).toContain('existing-sofa');
  expect(mock.analyzeCalls()).toBe(1);
  expect(mock.prepareCalls()).toBe(0);
  expect(mock.executeCalls()).toBe(0);

  // Omit the middle product, preserve records/order, then restore it and verify a new revision re-blocks it.
  await page.getByTestId(`choice-omit-${ids[1]}`).check();
  await page.getByTestId('button-save-placement-choices').click();
  await expect(page.getByTestId('button-prepare-selection')).toBeEnabled();
  expect(mock.state.omittedProductIds).toEqual([ids[1]]);
  expect(mock.state.products.map((p: any) => p.productId)).toEqual(ids);
  const firstSuccess = guidedBodies()[2].body;
  expect(firstSuccess).toMatchObject({ expectedRevision: 2, omittedProductIds: [ids[1]] });
  expect(firstSuccess.placements).toBeUndefined();
  await page.getByTestId(`button-use-again-${ids[1]}`).click();
  await expect(page.getByTestId(`card-placement-${ids[1]}`)).toBeVisible();
  expect(mock.state.arrangementRevision).toBe(4);
  expect(guidedBodies()[3].body).toEqual({ expectedRevision: 3, omittedProductIds: [] });
  await expect(page.getByTestId('button-prepare-selection')).toBeDisabled();
  await page.getByTestId(`choice-omit-${ids[1]}`).check();
  await expect(page.getByTestId('button-save-placement-choices')).toBeEnabled();
  await page.getByTestId('button-save-placement-choices').click();
  await expect(page.getByTestId('button-prepare-selection')).toBeEnabled();
  expect(mock.state.omittedProductIds).toEqual([ids[1]]);
  expect(mock.state.products.map((p: any) => p.productId)).toEqual(ids);

  // Preparing is an explicit review action; it must not be triggered by resolution/save.
  expect(mock.prepareCalls()).toBe(0);
  expect(mock.executeCalls()).toBe(0);
  await page.getByTestId('button-prepare-selection').click();
  await expect(page.getByTestId('panel-frozen-review')).toBeVisible();
  await expect(page.getByTestId('panel-frozen-review').getByAltText('Marlow accent chair')).toBeVisible();
  await expect(page.getByTestId('panel-frozen-review')).not.toContainText('Lucca Iron chandelier');
  const assetReads = mock.calls.filter(c => c.method === 'GET' && c.path.includes('/assets/product-')).map(c => c.path.split('/').at(-1));
  expect(assetReads).toContain('product-5.png'); // original fourth selection after excluding original second selection
  expect(assetReads.slice(-3)).toEqual(['product-2.png', 'product-4.png', 'product-5.png']);
  expect(mock.prepareCalls()).toBe(1);
  expect(mock.executeCalls()).toBe(0);
  expect(mock.analyzeCalls()).toBe(1);
  const unexpectedMutations = mock.calls.filter(c => c.method !== 'GET' && ![
    '/api/image-gen/upload', '/api/image-gen/drafts',
  ].includes(c.path) && !['/analyze', '/arrangement', '/prepare'].some(s => c.path.endsWith(s)));
  expect(unexpectedMutations).toEqual([]);
});