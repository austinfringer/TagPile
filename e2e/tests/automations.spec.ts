import { expect, test } from '@playwright/test';
import { TEST_USER } from '../global-setup.ts';

test('an admin saves an automation and runs it from the file context menu', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill(TEST_USER.username);
  await page.getByLabel('Password').fill(TEST_USER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');

  const created = await page.request.post('/api/libraries', {
    data: { name: 'E2E', rootPath: process.env.E2E_LIBRARY_ROOT },
  });
  expect(created.status(), await created.text()).toBe(201);
  const libraryBody = await created.json();
  const libraryId =
    (libraryBody.library ?? libraryBody).library_id ??
    (libraryBody.library ?? libraryBody).libraryId;

  const scan = await page.request.post('/api/jobs', {
    data: { jobType: 'library-scan', options: { libraryId } },
  });
  expect(scan.ok()).toBe(true);
  const { id: scanId } = await scan.json();
  await expect
    .poll(async () => (await (await page.request.get(`/api/jobs/${scanId}`)).json()).job.status)
    .toBe('complete');

  await page.goto('/jobs');
  await page.getByRole('button', { name: 'New automation' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Import sidecars');
  await page.getByLabel('Job type').selectOption({ label: 'JSON import' });
  await page.getByRole('combobox', { name: /^Library/ }).selectOption({ label: 'E2E' });
  await page.getByLabel('No default').check();
  await page.getByLabel('JSON path 1', { exact: true }).fill('tags');
  await page.getByLabel('Direct mode for JSON path 1').check();
  await page.getByLabel('Create if missing').check();
  await page.getByLabel('Visible to').selectOption({ label: 'Admins' });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/automations\//);

  await page.goto('/tag');
  const tile = page.getByRole('button', { name: /note\.txt/ }).first();
  await tile.click();
  await tile.click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Automations/ }).hover();
  await page.getByRole('menuitem', { name: 'Import sidecars' }).click();
  await expect(page.getByText('Queued Import sidecars on 1 file')).toBeVisible();

  await expect
    .poll(async () => {
      const body = await (await page.request.get('/api/jobs')).json();
      const jobs = body.jobs as {
        automationName: string | null;
        status: string;
        statusData: { tagsCreated?: number } | null;
      }[];
      const job = jobs.find((j) => j.automationName === 'Import sidecars');
      return job ? [job.status, job.statusData?.tagsCreated] : null;
    })
    .toEqual(['complete', 1]);

  await page.goto('/jobs');
  await expect(page.getByText('Automation: Import sidecars')).toBeVisible();
});
