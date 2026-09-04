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

  await page.goto('/');
  await page.locator('input[type="file"]').setInputFiles(tallRoomPhoto);

  const sourcePreview = page.getByRole('img', { name: 'Source' });
  const readyPreview = page.getByRole('img', { name: 'Ready' });
  await expect(sourcePreview).toBeVisible();
  await expect(readyPreview).toBeVisible();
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