import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const tallRoomPhoto = path.resolve(
  process.cwd(),
  '../../attached_assets/f78139b4-523b-4015-9364-7ce53ce7a5d9_1787496327626.png',
);

test('primary source-room previews preserve the complete uploaded photo', async ({ page }) => {
  const tallRoomBytes = await readFile(tallRoomPhoto);
  await page.route('https://cdn.example/source-room.png', async (route) => {
    await route.fulfill({ contentType: 'image/png', body: tallRoomBytes });
  });
  await page.route('**/api/image-gen/upload', async (route) => {
    await route.fulfill({
      json: {
        storageKey: '/objects/uploads/source-room',
        previewUrl: 'https://cdn.example/source-room.png',
        token: 'source-view-capability',
        generateToken: 'source-generate-capability',
      },
    });
  });

  await page.goto('?atelier=1');
  await page.locator('input[type="file"]').setInputFiles(tallRoomPhoto);

  const sourcePreview = page.getByRole('img', { name: 'Source' });
  const readyPreview = page.getByRole('img', { name: 'Ready' });
  await expect(sourcePreview).toBeVisible();
  await expect(readyPreview).toBeVisible();
  const fitNotice = page.getByTestId('fit-concept-notice').first();
  await expect(fitNotice.getByRole('heading', { name: 'Estimated fit—concept only', exact: true })).toBeVisible();
  await expect(fitNotice).toContainText('Room and product clearances have not been physically verified');
  await expect(fitNotice).toContainText('before purchase or installation');
  await expect(sourcePreview).toHaveCSS('object-fit', 'contain');
  await expect(readyPreview).toHaveCSS('object-fit', 'contain');

  for (const preview of [sourcePreview, readyPreview]) {
    const dimensions = await preview.evaluate((image: HTMLImageElement) => ({
      naturalWidth: image.naturalWidth,
      naturalHeight: image.naturalHeight,
      renderedWidth: image.getBoundingClientRect().width,
      renderedHeight: image.getBoundingClientRect().height,
    }));
    expect(dimensions.naturalWidth).toBe(1086);
    expect(dimensions.naturalHeight).toBe(1448);
    expect(dimensions.renderedWidth / dimensions.renderedHeight).toBeCloseTo(1086 / 1448, 2);
  }

  const viewport = page.viewportSize();
  const readyBox = await readyPreview.boundingBox();
  expect(readyBox).not.toBeNull();
  if (viewport && viewport.width < 900) {
    expect(readyBox!.width).toBeLessThanOrEqual(viewport.width);
  } else {
    expect(readyBox!.height).toBeGreaterThan(700);
  }
});

test('new room redesigns use the fresh pipeline and keep exclusion warnings visible while active', async ({ page }) => {
  const tallRoomBytes = await readFile(tallRoomPhoto);
  let redesignInput: Record<string, unknown> | null = null;
  await page.route('https://cdn.example/source-room.png', async (route) => {
    await route.fulfill({ contentType: 'image/png', body: tallRoomBytes });
  });
  await page.route('**/api/image-gen/upload', async (route) => {
    await route.fulfill({
      json: {
        storageKey: '/objects/uploads/source-room',
        previewUrl: 'https://cdn.example/source-room.png',
        token: 'source-view-capability',
        generateToken: 'source-generate-capability',
      },
    });
  });
  await page.route('**/api/image-gen/restyle', async (route) => {
    redesignInput = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
    await route.fulfill({
      status: 202,
      json: {
        jobId: '77777777-7777-4777-8777-777777777777',
        jobToken: 'fresh-pipeline-job-capability',
        status: 'queued',
        progress: 'Preparing your fresh redesign',
      },
    });
  });
  await page.route('**/api/image-gen/restyle-status', async (route) => {
    await route.fulfill({
      json: {
        jobId: '77777777-7777-4777-8777-777777777777',
        status: 'running',
        progress: 'Checking catalog references',
        catalogWarnings: [{
          productId: 'catalog-floor-lamp-7',
          productName: 'Travertine Floor Lamp',
          reason: 'Its reference image could not be verified as a usable catalog product photo.',
          stage: 'planning',
        }],
      },
    });
  });

  await page.goto('?atelier=1');
  await page.locator('input[type="file"]').setInputFiles(tallRoomPhoto);
  await expect(page.getByText(/architecture and camera view/)).toBeVisible();
  await expect(page.getByText(/catalog products that have usable references/)).toBeVisible();
  await page.getByRole('button', { name: 'Living Room' }).click();
  await page.getByRole('button', { name: 'Redesign My Room' }).click();

  await expect(page.getByText('Travertine Floor Lamp')).toBeVisible();
  await expect(page.getByText('Its reference image could not be verified as a usable catalog product photo.')).toBeVisible();
  expect(redesignInput?.pipelineVersion).toBe('v2-fresh');
});