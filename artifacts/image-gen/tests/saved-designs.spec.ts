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
    outputUrl: 'https://cdn.example/redesign.jpg',
    outputStorageKey: '/objects/uploads/redesign',
    products: [{
      id: '44444444-4444-4444-8444-444444444444',
      name: 'Oak Console',
      link: 'https://retailer.example/oak-console',
      widthIn: 60,
      depthIn: 18,
      heightIn: 30,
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
    outputUrl: null,
    outputStorageKey: null,
    products: [],
  },
];

test('saved redesigns persist after refresh and completed or failed jobs reopen', async ({ page }) => {
  let listRequests = 0;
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
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="75"><rect width="100" height="75" fill="#ddd"/></svg>',
    });
  });

  await page.goto('/');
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
  await expect(page.getByText('Oak Console')).toBeVisible();
  await expect(page.getByRole('link', { name: 'View Product' })).toHaveAttribute('href', 'https://retailer.example/oak-console');

  await page.getByRole('button', { name: 'Saved Designs' }).click();
  await page.getByRole('button').filter({ hasText: 'Bedroom' }).click();
  await expect(page.getByText('This redesign failed')).toBeVisible();
  await expect(page.getByText('The image provider could not complete this redesign.')).toBeVisible();
});