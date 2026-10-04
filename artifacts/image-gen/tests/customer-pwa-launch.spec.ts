import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const id = '11111111-1111-4111-8111-111111111111';
const ref = { id, token: 'offline-test-token', resumeToken: `12345.${'a'.repeat(64)}` };
const project = { ...ref, name: 'Existing saved room', createdAt: '2026-10-01T00:00:00.000Z' };
const state = { id, status: 'prepared', roomType: 'living-room',
  products: [{ name: 'Existing selected chair', productId: 'saved-chair', referenceAvailable: false,
    placementIntent: 'Keep the existing placement note.' }] };
const savedKey = 'north-neighbor.customer.saved-projects';

test('PWA launch stays home; saved projects and intentional private links still reopen', async ({ page }) => {
  const screenshots = path.resolve(import.meta.dirname, '../../../screenshots/customer-saved-nav-2026-10-03');
  await mkdir(screenshots, { recursive: true });
  const apiCalls: { path: string; method: string }[] = [];
  await page.addInitScript(({ ref, project, savedKey }) => {
    localStorage.setItem(savedKey, JSON.stringify([project]));
    localStorage.setItem('north-neighbor.customer.last-project', ref.id);
    sessionStorage.setItem('north-neighbor.customer.draft', JSON.stringify(ref));
  }, { ref, project, savedKey });
  // Nothing can reach a live API, storage upload, analysis or render endpoint.
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    apiCalls.push({ path, method: request.method() });
    if (request.method() !== 'GET') return route.fulfill({ status: 403, json: { error: 'Writes prohibited' } });
    if (path === `/api/image-gen/drafts/${id}/resume`)
      return route.fulfill({ json: { state, token: ref.token, resumeToken: ref.resumeToken } });
    if (path === `/api/image-gen/drafts/${id}`) return route.fulfill({ json: state });
    if (path.includes('/assets/')) return route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#fbf8ef"/></svg>' });
    if (path === '/api/catalog') return route.fulfill({ json: { products: [] } });
    return route.fulfill({ status: 404, json: { error: 'Offline fixture only' } });
  });

  const response = await page.request.get('customer/manifest.webmanifest');
  const manifest = await response.json();
  const launch = new URL(manifest.start_url, response.url());
  expect(launch.pathname).toBe('/image-gen/customer/start');
  expect(manifest.id).toBe('.'); // Keep the existing installed app identity.
  expect(manifest.display).toBe('standalone');
  const savedBefore = JSON.stringify([project]);

  await page.goto(launch.href);
  await expect(page.getByRole('heading', { name: 'Furnish your room' })).toBeVisible();
  await expect(page.getByTestId('saved-project-picker')).toBeHidden();
  await expect(page.getByTestId('button-saved-projects')).toBeVisible();
  await expect(page.getByTestId(`project-open-${id}`)).toHaveText('Open project');
  await expect(page.getByTestId('input-room-photo')).toBeVisible();
  expect(apiCalls.some(call => call.path.includes('/drafts/'))).toBe(false);
  expect(await page.evaluate(key => localStorage.getItem(key), savedKey)).toBe(savedBefore);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('north-neighbor.customer.draft')!).id)).toBe(id);

  // Saved Projects remains an explicit way to open the same existing selection.
  await page.getByTestId('button-saved-projects').click();
  await expect(page.getByTestId('saved-projects-panel')).toBeVisible();
  await expect(page.getByTestId('project-link-input')).toBeVisible();
  await page.screenshot({ path: path.join(screenshots, 'saved-projects-panel-390.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('saved-projects-panel')).toBeHidden();
  await expect(page.getByTestId('button-saved-projects')).toBeFocused();
  await page.getByTestId('button-saved-projects').click();
  await page.getByTestId(`project-open-${id}`).click();
  await expect(page.getByTestId(`project-open-${id}`)).toHaveText('Open now');
  await expect(page.getByText('Keep the existing placement note.', { exact: false }).first()).toBeVisible();
  const privateLink = new URL('customer', response.url().replace('customer/manifest.webmanifest', ''));
  privateLink.hash = `project=${encodeURIComponent(JSON.stringify({ id, resumeToken: ref.resumeToken }))}`;
  await page.goto(privateLink.href);
  await expect(page.getByTestId(`project-open-${id}`)).toHaveText('Open now');
  await expect(page).toHaveURL(new RegExp(`customer\\?project=${id}$`));
  expect(await page.evaluate(key => localStorage.getItem(key), savedKey)).toBe(savedBefore);
  expect(apiCalls.some(call => call.method !== 'GET')).toBe(false);

  // A subsequent icon/start launch must not use the saved last-project pointer.
  await page.goto(launch.href);
  await expect(page.getByTestId(`project-open-${id}`)).toHaveText('Open project');
  await expect(page.getByTestId('input-room-photo')).toBeVisible();
  await expect(page.getByTestId('saved-project-picker')).toBeHidden();
  await page.getByTestId('button-saved-projects').click();
  await page.getByTestId('project-link-input').fill(privateLink.href);
  await page.getByTestId('project-link-open').click();
  await expect(page).toHaveURL(new RegExp(`customer\\?project=${id}$`));
  await expect(page.getByText('Keep the existing placement note.', { exact: false }).first()).toBeVisible();
  expect(await page.evaluate(key => localStorage.getItem(key), savedKey)).toBe(savedBefore);
  expect(apiCalls.some(call => call.method !== 'GET')).toBe(false);
});