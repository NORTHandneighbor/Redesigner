import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { offlinePhotoAnalysis } from '../../api-server/src/lib/roomAnalysisPhoto.fixture';
import { applyCustomerMeasurements } from '../../api-server/src/lib/roomAnalysisPhoto';
import { proposePhotoAwareRoomLayout } from '../../api-server/src/lib/roomLayoutPlan';
import type { CustomerFind, CustomerFindInput } from '@workspace/api-client-react';

// All product pages, images, project records, analysis and renders below are
// intercepted. Unknown API routes abort rather than reaching the real server.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG3sAAAAASUVORK5CYII=', 'base64');
const projectId = '70000000-0000-4000-8000-000000000001';
const token = '7'.repeat(64);
const sourceUrl = 'https://outside.example/armchair?variant=customer&utm_source=original#keep';
const image = 'https://outside.example/offline-product.png';
const fitNotice = 'Fit not verified — add dimensions to check fit.';
const shotDir = '../../screenshots/my-finds';

async function setup(page: Page) {
  const catalog = Array.from({ length: 12 }, (_, i) => ({
    id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    name: `Catalog chair ${i + 1}`, category: 'chair', productSubcategory: 'chairs',
    browseCategory: 'furniture', browseSubcategory: 'chairs', imageUrl: image,
    imageVerification: { eligibleForRedesign: true }, retailer: 'Catalog retailer',
  }));
  const finds: CustomerFind[] = [];
  const requests: Array<{ method: string; path: string; body?: unknown }> = [];
  let state: any = null;
  let initialSnapshot: string | null = null;
  let findLoads = 0;
  await page.route('**/*', async route => {
    const r = route.request(), url = new URL(r.url()), method = r.method();
    if (url.hostname === 'outside.example') { await route.fulfill({ contentType: 'image/png', body: png }); return; }
    if (!url.pathname.includes('/api/')) { await route.continue(); return; }
    const path = url.pathname.slice(url.pathname.indexOf('/api/') + 4);
    requests.push({ method, path });
    const reply = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/catalog' && method === 'GET') { await reply(catalog); return; }
    if (path === '/customer-projects' && method === 'POST') { await reply({ id: projectId, token }, 201); return; }
    if (path.startsWith('/customer-projects/')) {
      expect(r.headers()['x-customer-project-token']).toBe(token);
      if (method === 'GET' && path.endsWith('/finds')) { findLoads++; await reply(finds); return; }
      if (path.endsWith('/import')) {
        expect(r.postDataJSON().url).toBe(sourceUrl);
        await reply({ reviewStatus: 'ready', reviewMessage: null, sourceUrl, name: 'Imported accent chair',
          category: 'chair', browseCategory: 'furniture', browseSubcategory: 'chairs',
          brand: 'Outside brand', retailer: 'Outside store', price: null, currency: null,
          widthIn: null, depthIn: null, heightIn: null, color: null, material: null,
          imageUrls: [image], availableVariants: ['Oak legs', 'Black legs'] });
        return;
      }
      if (path.endsWith('/image')) {
        expect(r.headers()['content-type']).toContain('multipart/form-data');
        expect(r.postData()).toContain('name="image"');
        const id = path.split('/').at(-2);
        const old = finds.find(f => f.id === id)!;
        old.imageUrl = image; old.version++;
        await reply(old); return;
      }
      if ((method === 'POST' || method === 'PUT') && path.includes('/finds')) {
        const body = r.postDataJSON() as CustomerFindInput;
        const old = method === 'PUT' ? finds.find(f => path.endsWith(f.id)) : null;
        const f: CustomerFind = {
          ...body, id: old?.id ?? `70000000-0000-4000-8000-${String(finds.length + 10).padStart(12, '0')}`,
          origin: 'customer_find', version: (old?.version ?? 0) + 1, imageUrl: body.importImageUrl ? image : old?.imageUrl ?? null,
          createdAt: old?.createdAt ?? '2026-10-03T12:00:00.000Z', updatedAt: '2026-10-03T12:00:00.000Z',
        };
        if (old) finds.splice(finds.indexOf(old), 1, f); else finds.push(f);
        await reply(f, old ? 200 : 201); return;
      }
    }
    if (path === '/image-gen/upload') {
      await reply({ storageKey: '/objects/uploads/10000000-0000-4000-8000-000000000099', generateToken: '9999999999.offline', previewUrl: image }); return;
    }
    if (method === 'GET' && /^\/image-gen\/drafts\/[^/]+\/finds$/.test(path)) { findLoads++; await reply(finds); return; }
    if (path === '/image-gen/drafts' && method === 'POST') {
      const body = r.postDataJSON();
      expect(body.customerProjectId).toBe(projectId);
      expect(r.headers()['x-customer-project-token']).toBe(token);
      expect(body.products.length).toBeLessThanOrEqual(12);
      const products = body.products.map((p: any) => {
        const found = finds.find(f => f.id === p.productId);
        if (found) expect(p.productSource).toBe('customer_find');
        return { productId: p.productId, name: found?.name ?? catalog.find(c => c.id === p.productId)!.name,
          productSource: p.productSource, preference: p.placementIntent ?? '', referenceAvailable: found ? !!found.imageUrl : true };
      });
      state = { id: '80000000-0000-4000-8000-000000000001', status: 'analysis-required', token: 'offline-draft',
        customerProjectId: projectId, products, roomType: body.roomType, direction: body.direction ?? '', approved: false,
        estimatedFit: true, createdAt: '2026-10-03T12:00:00.000Z', measurements: body.measurements ?? {} };
      initialSnapshot = JSON.stringify(state.products);
      await reply(state, 201); return;
    }
    if (path.includes('/image-gen/drafts/') && path.includes('/assets/')) {
      await route.fulfill({ contentType: 'image/png', body: png }); return;
    }
    if (path.includes('/image-gen/drafts/') && path.endsWith('/analyze')) {
      const analysis = offlinePhotoAnalysis('a'.repeat(64));
      const effective = applyCustomerMeasurements(analysis, state.measurements);
      const products = state.products.map((p: any) => ({
        id: p.productId, name: p.name, category: finds.find(f => f.id === p.productId)?.category ?? 'chair', placementPreference: p.preference,
      }));
      const proposal = proposePhotoAwareRoomLayout(analysis, effective, products, '');
      proposal.items.forEach((item: any) => {
        if (!state.products.find((p: any) => p.productId === item.productId)!.referenceAvailable)
          item.warnings.push('Customer Find needs a usable product image before rendering. The item remains selected.');
      });
      state = { ...state, status: 'layout-review', proposal, roomAnalysis: analysis, effectiveMeasurements: effective, arrangementRevision: 0 };
      await reply(state, 202); return;
    }
    if (path.includes('/image-gen/drafts/') && path.endsWith('/prepare')) {
      await reply({ error: 'Customer Find needs a usable product image before rendering. Every selected item remains saved.' }, 422); return;
    }
    if (path === `/image-gen/drafts/${state?.id}` && method === 'GET') { await reply(state); return; }
    if (path === `/image-gen/drafts/${state?.id}/resume` && method === 'GET') {
      await reply({ state, token: 'offline-draft', resumeToken: `1.${'a'.repeat(64)}` }); return;
    }
    throw new Error(`Unexpected API request must stay offline: ${method} ${path}`);
  });
  await page.goto('customer/start');
  return { catalog, finds, requests, state: () => state, snapshot: () => initialSnapshot, findLoads: () => findLoads };
}
async function fill(page: Page, name: string, category = 'chair', sub = 'chairs') {
  await page.getByTestId('input-find-name').fill(name);
  await page.getByTestId('input-find-category').fill(category);
  await page.getByTestId('select-find-sub').selectOption(sub);
}
async function shot(page: Page, name: string, width: number) {
  await mkdir(shotDir, { recursive: true });
  await page.screenshot({ path: `${shotDir}/${width}-${name}.jpg`, type: 'jpeg', quality: 80, fullPage: true });
}

// One complete offline customer journey at each required viewport.
for (const width of [1280, 375, 390, 430]) {
  test(`Customer Finds: import, screenshot, manual, mixed cap and frozen arrangement at ${width}px`, async ({ page }) => {
    test.setTimeout(100_000);
    await page.setViewportSize({ width, height: 900 });
    const h = await setup(page);
    await expect(page.getByTestId('my-finds')).toBeVisible();
    expect(h.requests.filter(r => r.path.startsWith('/customer-projects'))).toEqual([]);
    await page.getByTestId('button-add-find').click();
    await expect(page.getByTestId('my-finds-dialog')).toBeVisible();
    await shot(page, 'add-customer-find', width);
    await page.getByTestId('input-find-import-url').fill(sourceUrl);
    await page.getByTestId('button-find-import').click();
    await expect(page.getByTestId('input-find-name')).toHaveValue('Imported accent chair');
    await expect(page.getByTestId('input-find-store')).toHaveValue('Outside store');
    await expect(page.getByTestId('input-find-w')).toHaveValue('');
    await expect(page.getByTestId('input-find-price')).toHaveValue('');
    await expect(page.getByTestId('select-find-import-variant')).toHaveValue('');
    await expect(page.getByTestId('input-find-sourceUrl')).toHaveValue(sourceUrl);
    await page.getByTestId('input-find-name').fill('My imported accent chair');
    await page.getByTestId('select-find-sub').selectOption('chairs');
    await page.getByTestId('select-find-import-variant').selectOption('Oak legs');
    await page.getByTestId('select-find-import-image-0').check();
    await shot(page, 'url-import-review', width);
    await page.getByTestId('button-save-find').click();
    await expect(page.getByTestId('my-finds-dialog')).not.toBeVisible();
    const imported = h.finds[0];
    await expect(page.getByTestId(`card-find-${imported.id}`)).toContainText(fitNotice);
    await expect(page.getByTestId(`card-find-${imported.id}`).getByRole('link')).toHaveAttribute('href', sourceUrl);
    await page.getByTestId('button-add-find').click();
    await page.getByTestId('button-find-method-upload').click();
    await page.getByTestId('input-find-image').setInputFiles({ name: 'offline-product-screenshot.png', mimeType: 'image/png', buffer: png });
    await fill(page, 'My screenshot sofa', 'sofa', 'sofas-sectionals');
    await page.getByTestId('input-find-w').fill('86');
    await page.getByTestId('input-find-d').fill('38');
    await page.getByTestId('input-find-h').fill('34');
    await shot(page, 'screenshot-review', width);
    await page.getByTestId('button-save-find').click();
    await expect(page.getByTestId('my-finds-dialog')).not.toBeVisible();
    expect(h.finds[1].dimensionProvenance).toBe('customer-supplied');
    expect(h.finds[1].category).toBe('sofa');
    expect(h.finds[1].imageUrl).not.toBeNull();
    await page.getByTestId('button-add-find').click();
    await page.getByTestId('button-find-method-manual').click();
    await fill(page, 'My manual chair without photo');
    await shot(page, 'manual-review', width);
    await page.getByTestId('button-save-find').click();
    await expect(page.getByTestId('my-finds-dialog')).not.toBeVisible();
    expect(h.finds[2].imageUrl).toBeNull();
    expect(h.finds[2].widthIn).toBeNull();
    for (const f of h.finds) await page.getByTestId(`button-find-${f.id}`).click();
    await expect(page.getByTestId(`card-find-${h.finds[2].id}`)).toContainText('Add a product image before rendering.');
    // Select nine catalog items in addition to the three Finds.
    if (await page.getByTestId('button-load-more').isVisible()) await page.getByTestId('button-load-more').click();
    for (const c of h.catalog.slice(0, 9)) await page.getByTestId(`button-product-${c.id}`).click();
    await expect(page.getByTestId('catalog-selection-counter')).toContainText('12');
    await expect(page.getByTestId(`button-product-${h.catalog[9].id}`)).toBeDisabled();
    // The shared cap does not disable removing a selected Find.
    await page.getByTestId(`button-find-${imported.id}`).click();
    await expect(page.getByTestId(`card-find-${imported.id}`)).toBeVisible();
    await page.getByTestId(`button-find-${imported.id}`).click();
    await shot(page, 'mixed-selection', width);
    await expect(page.getByTestId(`input-placement-${h.finds[2].id}`)).toBeVisible();
    await page.getByTestId('input-room-photo').setInputFiles({ name: 'offline-room.png', mimeType: 'image/png', buffer: png });
    await page.getByTestId('button-prepare-draft').click();
    await expect(page.getByTestId('button-analyze-room')).toBeVisible();
    expect(h.state().products).toHaveLength(12);
    expect(h.state().products.filter((p: any) => p.productSource === 'customer_find')).toHaveLength(3);
    await page.getByTestId('button-analyze-room').click();
    await expect(page.getByTestId('panel-proposed-layout')).toBeVisible();
    for (const f of h.finds) await expect(page.getByTestId('panel-proposed-layout')).toContainText(f.name);
    await expect(page.getByTestId(`card-find-${h.finds[2].id}`)).toContainText('Add a product image before rendering.');
    expect(JSON.stringify(h.state().products)).toBe(h.snapshot());
    await shot(page, 'arrangement-review', width);
    // Editing the current Find cannot change the frozen review's product name.
    await page.getByTestId(`button-edit-find-${imported.id}`).click();
    await expect(page.getByTestId('text-find-edit-notice')).toBeVisible();
    await page.getByTestId('input-find-name').fill('My edited find for future rooms');
    await page.getByTestId('button-save-find').click();
    await expect(page.getByTestId('my-finds-dialog')).not.toBeVisible();
    await expect(page.getByTestId('panel-proposed-layout')).toContainText('My imported accent chair');
    expect(JSON.stringify(h.state().products)).toBe(h.snapshot());
    expect(h.requests.some(r => /execute|revise|restyle|generate/.test(r.path))).toBe(false);
    expect(h.requests.filter(r => r.path === '/catalog').every(r => r.method === 'GET')).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.reload();
    await expect(page.getByTestId('panel-proposed-layout')).toBeVisible();
    await expect(page.getByTestId('my-finds')).toContainText('My edited find for future rooms');
  });
}