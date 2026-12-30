import { expect, test } from '@playwright/test';

const libraryToken = '11111111-1111-4111-8111-111111111111';
const completedId = '22222222-2222-4222-8222-222222222222';
const failedId = '33333333-3333-4333-8333-333333333333';

const savedDesigns = [
  {
    id: completedId,
    status: 'completed',
    progress: 'Redesign complete',
    error: null,
    roomType: 'living-room',
    roomDimensions: { widthFt: 14, lengthFt: 18, ceilingHeightFt: 9 },
    createdAt: '2026-09-03T20:00:00.000Z',
    sourceUrl: 'https://cdn.example/original.jpg',
    sourceStorageKey: '/objects/uploads/original',
    outputUrl: 'https://cdn.example/redesign.jpg',
    thumbnailUrl: 'https://cdn.example/redesign-thumb.webp',
    outputStorageKey: '/objects/uploads/redesign',
    products: [{
      id: '44444444-4444-4444-8444-444444444444',
      name: 'Oak Console',
      link: 'https://retailer.example/oak-console',
      widthIn: 60,
      depthIn: 18,
      heightIn: 30,
    }],
    catalogWarnings: [{
      productId: 'catalog-sofa-1',
      productName: 'Linen Slipcover Sofa',
      reason: 'Its product reference image could not be verified.',
      stage: 'planning',
    }],
  },
  {
    id: failedId,
    status: 'failed',
    progress: 'Couldn’t complete redesign',
    error: 'The image provider could not complete this redesign.',
    roomType: 'bedroom',
    roomDimensions: null,
    createdAt: '2026-09-03T19:00:00.000Z',
    sourceUrl: 'https://cdn.example/failed-source.jpg',
    sourceStorageKey: '/objects/uploads/failed-source',
    outputUrl: null,
    thumbnailUrl: null,
    outputStorageKey: null,
    products: [],
    catalogWarnings: [{
      productId: 'catalog-nightstand-2',
      productName: 'Walnut Nightstand',
      reason: 'The usable catalog image was unavailable during rendering.',
      stage: 'rendering',
    }],
  },
];

test('saved redesigns persist after refresh and completed or failed jobs reopen', async ({ page }) => {
  let listRequests = 0;
  let regenerationRequest: { libraryToken?: string; requestId?: string; pipelineVersion?: string } | null = null;
  await page.addInitScript((token) => {
    localStorage.setItem('atelier-saved-designs-token-v1', token);
  }, libraryToken);
  await page.route('**/api/image-gen/saved-designs', async (route) => {
    listRequests += 1;
    expect(JSON.parse(route.request().postData() ?? '{}')).toEqual({ libraryToken });
    await route.fulfill({ json: { designs: savedDesigns } });
  });
  await page.route('https://cdn.example/**', async (route) => {
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><rect width="900" height="1200" fill="#ddd"/></svg>',
    });
  });
  await page.route(`**/api/image-gen/saved-designs/${completedId}/regenerate`, async (route) => {
    regenerationRequest = JSON.parse(route.request().postData() ?? '{}');
    await route.fulfill({
      status: 202,
      json: {
        jobId: '55555555-5555-4555-8555-555555555555',
        jobToken: 'new-job-capability',
        status: 'queued',
        progress: 'Preparing your regenerated design',
      },
    });
  });
  await page.route('**/api/image-gen/restyle-status', async (route) => {
    await route.fulfill({
      json: {
        jobId: '55555555-5555-4555-8555-555555555555',
        status: 'running',
        progress: 'Checking catalog references',
        catalogWarnings: [{
          productId: 'catalog-runner-3',
          productName: 'Woven Wool Runner',
          reason: 'The reference image was not usable for matching.',
          stage: 'planning',
        }],
      },
    });
  });

  await page.goto('?atelier=1');
  await page.getByTitle('Open Saved Designs').click();
  await expect(page.getByRole('heading', { name: 'Saved Designs' })).toBeVisible();
  await expect(page.getByRole('button').filter({ hasText: 'Living Room' })).toBeVisible();
  await expect(page.getByRole('button').filter({ hasText: 'Bedroom' })).toContainText('failed');

  await page.reload();
  await page.getByTitle('Open Saved Designs').click();
  await expect(page.getByRole('button').filter({ hasText: 'Living Room' })).toBeVisible();
  expect(listRequests).toBeGreaterThanOrEqual(2);

  await page.getByRole('button').filter({ hasText: 'Living Room' }).click();
  await expect(page.getByRole('heading', { name: 'Saved Redesign' })).toBeVisible();
  await expect(page.getByText('14 ft wide × 18 ft long × 9 ft ceiling')).toBeVisible();
  await expect(page.getByText('Catalog items excluded from this design')).toBeVisible();
  await expect(page.getByText('Linen Slipcover Sofa')).toBeVisible();
  await expect(page.getByText('Its product reference image could not be verified.')).toBeVisible();
  await expect(page.getByText('Oak Console')).toBeVisible();
  await expect(page.getByRole('link', { name: 'View Product' })).toHaveAttribute('href', 'https://retailer.example/oak-console');
  const afterImage = page.getByRole('img', { name: 'After' });
  await expect(afterImage).toHaveCSS('object-fit', 'contain');
  const afterBox = await afterImage.boundingBox();
  expect(afterBox).not.toBeNull();
  expect(afterBox!.width / afterBox!.height).toBeCloseTo(0.75, 2);
  const viewport = page.viewportSize();
  if (viewport && viewport.width >= 900) {
    expect(afterBox!.height).toBeGreaterThan(900);
    expect(await page.evaluate(() => document.documentElement.scrollHeight > document.documentElement.clientHeight)).toBe(true);
  } else {
    expect(afterBox!.width).toBeLessThanOrEqual(viewport?.width ?? 390);
    expect(afterBox!.width).toBeGreaterThan(300);
    expect(afterBox!.height).toBeGreaterThan(afterBox!.width);
  }
  await page.getByRole('button', { name: 'Regenerate Design' }).click();
  await expect(page.getByText('Synthesizing Design')).toBeVisible();
  await expect(page.getByText('Woven Wool Runner')).toBeVisible();
  await expect(page.getByText('The reference image was not usable for matching.')).toBeVisible();
  expect(regenerationRequest?.libraryToken).toBe(libraryToken);
  expect(regenerationRequest?.requestId).toMatch(/^[0-9a-f-]{36}$/);
  expect(regenerationRequest?.pipelineVersion).toBe('v2-fresh');

  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15000 });
  await page.getByTitle('Open Saved Designs').click();
  await page.getByRole('button').filter({ hasText: 'Bedroom' }).click();
  await expect(page.getByText('This redesign failed')).toBeVisible();
  await expect(page.getByText('The image provider could not complete this redesign.')).toBeVisible();
  await expect(page.getByText('Walnut Nightstand')).toBeVisible();
  await expect(page.getByText('The usable catalog image was unavailable during rendering.')).toBeVisible();
});

test('poll errors keep catalog exclusions visible during reconnects', async ({ page }) => {
  await page.addInitScript((token) => {
    localStorage.setItem('atelier-saved-designs-token-v1', token);
  }, libraryToken);
  await page.route('**/api/image-gen/saved-designs', async (route) => {
    await route.fulfill({ json: { designs: [savedDesigns[0]] } });
  });
  await page.route(`**/api/image-gen/saved-designs/${completedId}/regenerate`, async (route) => {
    await route.fulfill({
      status: 202,
      json: {
        jobId: '66666666-6666-4666-8666-666666666666',
        jobToken: 'poll-error-job-capability',
        status: 'queued',
        progress: 'Preparing your fresh redesign',
      },
    });
  });
  await page.route('**/api/image-gen/restyle-status', async (route) => {
    await route.fulfill({
      status: 503,
      json: {
        error: 'Status temporarily unavailable',
        catalogWarnings: [{
          productId: 'catalog-chair-9',
          productName: 'Oak Lounge Chair',
          reason: 'No usable catalog reference was available for verification.',
          stage: 'rendering',
        }],
      },
    });
  });

  await page.goto('?atelier=1');
  await page.getByTitle('Open Saved Designs').click();
  await page.getByRole('button').filter({ hasText: 'Living Room' }).click();
  await page.getByRole('button', { name: 'Regenerate Design' }).click();
  await expect(page.getByText('Synthesizing Design')).toBeVisible();
  await expect(page.getByText('Oak Lounge Chair')).toBeVisible();
  await expect(page.getByText('No usable catalog reference was available for verification.')).toBeVisible();
});

test('a completed saved job restored after reload shows the concept-only fit notice without starting a mutation', async ({ page }) => {
  const unexpectedMutations: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/') &&
      !['GET', 'HEAD'].includes(request.method()) &&
      !request.url().endsWith('/image-gen/saved-designs')) {
      unexpectedMutations.push(`${request.method()} ${request.url()}`);
    }
  });
  await page.addInitScript((token) => {
    localStorage.setItem('atelier-saved-designs-token-v1', token);
  }, libraryToken);
  await page.route('**/api/**', (route) =>
    route.fulfill({ status: 400, json: { error: 'Unmocked API calls are blocked in this test' } }));
  await page.route('**/api/image-gen/saved-designs', (route) =>
    route.fulfill({ json: { designs: [savedDesigns[0]] } }));
  await page.route('https://cdn.example/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#ddd"/></svg>',
    }));

  await page.goto('?atelier=1');
  for (let load = 0; load < 2; load += 1) {
    if (load > 0) await page.reload();
    await expect(page.getByRole('img', { name: 'After' })).toBeVisible();
    const fitNotice = page.getByTestId('fit-concept-notice').last();
    await expect(fitNotice.getByRole('heading', { name: 'Estimated fit—concept only', exact: true })).toBeVisible();
    await expect(fitNotice).toContainText('Room and product clearances have not been physically verified');
    await expect(fitNotice).toContainText('before purchase or installation');
    expect(unexpectedMutations).toEqual([]);
  }
});