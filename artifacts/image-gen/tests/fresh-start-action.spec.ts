import { expect, test } from '@playwright/test';

const oldJobId = '6fb50d7b-e583-4499-ac89-8d4aaadf834f';
const newJobId = '77777777-7777-4777-8777-777777777777';
const libraryToken = '11111111-1111-4111-8111-111111111111';
const oldJob = {
  id: oldJobId,
  status: 'failed',
  progress: 'Design Director correction failed',
  error: 'V2_CORRECTION_FAILED',
  roomType: 'living-room',
  roomDimensions: { widthFt: 14, lengthFt: 18 },
  createdAt: '2026-10-01T00:00:00.000Z',
  sourceUrl: 'https://cdn.example/existing-upload.jpg',
  sourceStorageKey: '/objects/uploads/existing-upload',
  outputUrl: null,
  thumbnailUrl: null,
  outputStorageKey: null,
  products: [],
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => {
    localStorage.clear();
    localStorage.setItem('atelier-saved-designs-token-v1', token);
  }, libraryToken);
  // No unmocked API request may reach the server or start a real redesign.
  await page.route('**/api/**', route =>
    route.fulfill({ status: 400, json: { error: 'Unmocked API calls are blocked in this test' } }));
  await page.route('**/api/image-gen/saved-designs', route =>
    route.fulfill({ json: { designs: [oldJob] } }));
  await page.route('https://cdn.example/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#ddd"/></svg>',
  }));
});

for (const surface of ['sidebar', 'failure card'] as const) {
  test(`restored failed job starts a separate fresh job from the ${surface}`, async ({ page }) => {
    const oldSnapshot = JSON.stringify(oldJob);
    const submissions: Record<string, unknown>[] = [];
    const polledJobs: string[] = [];
    const unexpectedMutations: string[] = [];
    let acceptSubmission!: () => void;
    const submissionGate = new Promise<void>(resolve => { acceptSubmission = resolve; });
    page.on('request', request => {
      if (request.url().includes('/api/') && !['GET', 'HEAD'].includes(request.method()) &&
        !request.url().endsWith('/image-gen/saved-designs') &&
        !request.url().endsWith(`/saved-designs/${oldJobId}/regenerate`) &&
        !request.url().endsWith('/image-gen/restyle-status')) {
        unexpectedMutations.push(request.url());
      }
    });
    await page.route(`**/api/image-gen/saved-designs/${oldJobId}/regenerate`, async route => {
      submissions.push(route.request().postDataJSON());
      await submissionGate;
      await route.fulfill({ status: 202, json: {
        jobId: newJobId,
        jobToken: 'mock-new-job-capability',
        status: 'queued',
        progress: 'Preparing a new catalog-only redesign',
      } });
    });
    await page.route('**/api/image-gen/restyle-status', async route => {
      polledJobs.push(route.request().postDataJSON().jobId);
      await route.fulfill({ json: {
        jobId: newJobId, status: 'running', progress: 'Checking catalog references',
      } });
    });
    await page.goto(process.env.PW_PREVIEW_URL ?? '?atelier=1');
    await expect(page.getByRole('alert')).toContainText('V2_CORRECTION_FAILED');
    await expect(page.getByRole('img', { name: 'Uploaded photo' })).toBeVisible();
    const fitNotice = page.getByTestId('fit-concept-notice');
    await expect(fitNotice.getByRole('heading', { name: 'Estimated fit—concept only', exact: true })).toBeVisible();
    await expect(fitNotice).toContainText('Room and product clearances have not been physically verified');
    await expect(fitNotice).toContainText('before purchase or installation');
    await expect(page.getByText('This failed job will remain unchanged.', { exact: false })).toBeVisible();
    const buttons = page.getByRole('button', { name: 'Start New Catalog Redesign', exact: true });
    await expect(buttons).toHaveCount(2);
    await expect(buttons.first()).toBeEnabled();
    await expect(buttons.last()).toBeEnabled();
    await page.screenshot({
      path: `test-results/fresh-start-enabled-${surface.replace(' ', '-')}-${test.info().project.name}.png`,
      fullPage: true,
    });
    // No new room selection or upload-generation token is required.
    await (surface === 'sidebar' ? buttons.first() : buttons.last()).click();
    await expect(buttons.first()).toBeDisabled();
    await expect(buttons.last()).toBeDisabled();
    await buttons.last().evaluate(button => (button as HTMLButtonElement).click());
    expect(submissions).toHaveLength(1);
    acceptSubmission();
    await expect(page.getByText('Synthesizing Design')).toBeVisible();
    await expect.poll(() => polledJobs.length).toBeGreaterThan(0);
    expect(submissions).toHaveLength(1);
    expect(submissions[0]).toEqual({
      libraryToken,
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      pipelineVersion: 'v2-fresh',
    });
    expect(submissions[0]!.requestId).not.toBe(oldJobId);
    expect(polledJobs.every(id => id === newJobId)).toBe(true);
    expect(unexpectedMutations).toEqual([]);
    const persisted = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('atelier-active-restyle-job-v1') ?? '{}'));
    expect(persisted.jobId).toBe(newJobId);
    expect(persisted.input.pipelineVersion).toBe('v2-fresh');
    expect(persisted.sourceStorageKey).toBe(oldJob.sourceStorageKey);
    expect(persisted.input.roomType).toBe(oldJob.roomType);
    expect(persisted.input.dimensions).toEqual(oldJob.roomDimensions);
    expect(JSON.stringify(oldJob)).toBe(oldSnapshot);
    await page.screenshot({
      path: `test-results/fresh-start-${surface.replace(' ', '-')}-${test.info().project.name}.png`,
      fullPage: true,
    });
  });
}

test('new-job submission failure keeps the old failure and uploaded photo intact', async ({ page }) => {
  await page.route(`**/api/image-gen/saved-designs/${oldJobId}/regenerate`, route =>
    route.fulfill({ status: 503, json: { error: 'New redesign could not be started' } }));
  await page.goto(process.env.PW_PREVIEW_URL ?? '?atelier=1');
  const button = page.getByRole('button', { name: 'Start New Catalog Redesign', exact: true }).first();
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page.getByText('New redesign could not be started')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('V2_CORRECTION_FAILED');
  await expect(page.getByRole('img', { name: 'Uploaded photo' })).toBeVisible();
  await expect(button).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem('atelier-active-restyle-job-v1'))).toBeNull();
});