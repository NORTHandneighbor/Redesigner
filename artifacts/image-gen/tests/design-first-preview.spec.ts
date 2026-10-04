import { expect, test } from '@playwright/test';

test('design-first mobile review stays local and preserves the existing product-first path', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', '390px review');
  const apiRequests: string[] = [];
  const failures: string[] = [];
  page.on('pageerror', e => failures.push(e.message));
  await page.route('**/api/**', async route => {
    apiRequests.push(`${route.request().method()} ${route.request().url()}`);
    await route.abort();
  });
  await page.addInitScript(() => {
    localStorage.setItem('image-gen.draft.ref', '{"id":"unchanged-review-marker","token":"fixture-only"}');
    sessionStorage.setItem('north-neighbor.customer.draft', '{"id":"unchanged-customer-marker"}');
  });
  const noOverflow = async () => expect(await page.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
  const imagesLoaded = async () => {
    await expect.poll(() => page.locator('main img').evaluateAll(images =>
      images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0))).toBe(true);
  };

  await page.goto('customer/design-preview');
  await expect(page.getByTestId('screen-design-start')).toBeVisible();
  await expect(page.getByTestId('button-design-my-room')).toHaveText('Design my room');
  await expect(page.getByTestId('link-have-pieces')).toHaveAttribute('href', '/image-gen/customer/start');
  await expect(page.locator('main')).toContainText('Share a photo of your space and we’ll create a shoppable design plan around your room, style and budget.');
  await expect(page.locator('main')).toContainText('Start with products from our catalog or add your own finds.');
  await imagesLoaded(); await noOverflow();
  await page.screenshot({ path: '../../screenshots/design-first-start-390.png', fullPage: true });

  await page.getByTestId('button-design-my-room').click();
  await expect(page).toHaveURL(/\/customer\/design-preview\/intake$/);
  await page.getByTestId('input-room-photo').setInputFiles('public/customer/design-preview/hero-room.jpg');
  await expect(page.getByTestId('img-intake-photo')).toHaveAttribute('src', /^blob:/);
  await page.getByTestId('input-room-width').fill('16');
  await page.getByTestId('input-room-length').fill('14');
  await page.getByTestId('input-room-height').fill('9');
  await page.getByTestId('input-keep-note').fill('Keep the existing walnut cabinet.');
  await expect(page.getByTestId('group-help').getByRole('button')).toHaveCount(11);
  await expect(page.getByTestId('group-keep').getByRole('radio')).toHaveCount(3);
  await expect(page.getByTestId('style-direction-options').getByRole('button')).toHaveCount(10);
  await expect(page.getByTestId('style-direction-result')).toHaveCount(0);
  for (const id of ['modern-farmhouse', 'warm-organic']) {
    await page.getByTestId(`style-card-${id}`).click();
  }
  await expect(page.getByTestId('style-direction-result')).toHaveCount(0);
  await page.getByTestId('style-card-transitional').click();
  await expect(page.getByTestId('style-direction-result')).toContainText('Your style direction');
  await expect(page.getByTestId('style-direction-result')).toContainText('Modern farmhouse');
  await expect(page.getByTestId('style-direction-result')).toContainText('Warm + organic');
  await expect(page.getByTestId('style-direction-result')).toContainText('Transitional');
  await page.getByTestId('style-card-modern').click();
  await page.getByTestId('style-card-traditional').click();
  await page.getByTestId('style-card-coastal').click({ force: true });
  await expect(page.getByTestId('style-direction-options').locator('[aria-pressed="true"]')).toHaveCount(5);
  await expect(page.getByTestId('style-card-coastal')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('style-card-traditional').click();
  await expect(page.getByTestId('style-direction-options').locator('[aria-pressed="true"]')).toHaveCount(4);
  const firstDirection = await page.getByTestId('style-interpretation-name').textContent();
  await page.getByTestId('button-different-style-direction').click();
  await expect(page.getByTestId('style-interpretation-name')).not.toHaveText(firstDirection!);
  await page.getByTestId('button-confirm-style-direction').click();
  await expect(page.getByTestId('style-direction-confirmation')).toBeVisible();
  await page.getByTestId('button-prefer-style-words').click();
  await expect(page.getByTestId('group-style').getByRole('radio')).toHaveCount(5);
  await expect(page.getByTestId('group-feel').getByRole('radio')).toHaveCount(5);
  await expect(page.getByTestId('group-style').getByRole('radio', { name: 'Warm + organic', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('group-style').getByRole('radio', { name: 'Modern', exact: true }).click();
  await page.getByTestId('group-feel').getByRole('radio', { name: 'Clean + calm', exact: true }).click();
  await expect(page.getByTestId('group-style').getByRole('radio', { name: 'Modern', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('room-budget-selector')).toBeVisible();
  await imagesLoaded(); await noOverflow();
  await page.screenshot({ path: '../../screenshots/design-first-intake-390.png', fullPage: true });

  await page.getByTestId('button-see-plan').click();
  await expect(page.getByRole('heading', { name: 'Your North + Neighbor plan', exact: true })).toBeVisible();
  await expect(page.getByTestId('img-plan-room')).toHaveAttribute('src', /^blob:/);
  await expect(page.getByTestId('text-plan-choices')).toContainText('Keep the existing walnut cabinet.');
  await expect(page.getByTestId('text-budget-total')).toHaveText('$3,840');
  await expect(page.getByTestId('text-budget-remaining')).toHaveText('$1,160');
  const direction = page.getByTestId('section-room-plan-direction');
  await expect(direction).toContainText('Your style direction');
  await expect(direction).toContainText('What we’d change');
  await expect(direction).toContainText('What we’re keeping');
  await expect(direction).not.toContainText(/mocked|sample|Review preview|fit not verified/i);
  await expect(page.getByTestId('text-mock-banner')).toHaveCount(0);
  await expect(page.getByTestId('text-image-not-connected')).toHaveCount(0);
  await expect(page.getByTestId('section-pieces').locator('li')).toHaveCount(5);
  for (const id of ['mock-sofa-a', 'mock-rug', 'mock-lamp']) {
    const card = page.getByTestId(`card-product-${id}`);
    await expect(card).toContainText('Why we chose it');
    await expect(card).not.toContainText(/mocked|sample price|review mode|unavailable/i);
    await expect(card.getByRole('button', { name: 'Keep this', exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Swap', exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'View product', exact: true })).toBeVisible();
  }
  await page.getByTestId('button-keep-mock-rug').click();
  await expect(page.getByTestId('button-keep-mock-rug')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('button-keep-mock-rug').click();
  await page.getByTestId('button-view-product-mock-rug').click();
  await expect(page.getByTestId('dialog-product-mock-rug')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dialog-product-mock-rug')).not.toBeVisible();
  await page.getByTestId('button-swap-mock-lamp').click();
  await page.getByTestId('select-swap-budget-mock-lamp').selectOption({ label: 'Lower cost' });
  await page.getByTestId('button-note-preference-mock-lamp').click();
  await expect(page.getByTestId('dialog-product-mock-lamp')).toContainText('Lower cost');
  await page.getByTestId('button-close-swap-mock-lamp').click();
  await expect(page.getByTestId('text-budget-total')).toHaveText('$3,840');
  await imagesLoaded(); await noOverflow();
  await page.screenshot({ path: '../../screenshots/design-first-plan-390.png', fullPage: true });

  await page.getByTestId('button-create-room-image').click();
  await expect(page.getByTestId('text-image-not-connected')).toContainText('not connected');
  await page.getByTestId('button-swap-product').click();
  await expect(page.getByTestId('text-budget-total')).toHaveText('$3,240');
  await expect(page.getByTestId('text-budget-remaining')).toHaveText('$1,760');
  await page.getByTestId('button-shop-room').click();
  await expect(page.getByTestId('section-pieces')).toBeFocused();
  await page.getByTestId('button-adjust-plan').click();
  await expect(page.getByTestId('input-room-width')).toHaveValue('16');
  await expect(page.getByTestId('input-keep-note')).toHaveValue('Keep the existing walnut cabinet.');
  await page.getByTestId('budget-range-custom').click();
  await page.getByTestId('input-custom-budget').fill('1000');
  await page.getByTestId('button-see-plan').click();
  await expect(page.getByTestId('text-budget-over')).toHaveText('$2,240');
  await noOverflow();
  expect(apiRequests).toEqual([]);
  expect(failures).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('image-gen.draft.ref')))
    .toBe('{"id":"unchanged-review-marker","token":"fixture-only"}');
  expect(await page.evaluate(() => sessionStorage.getItem('north-neighbor.customer.draft')))
    .toBe('{"id":"unchanged-customer-marker"}');
});