import { expect, test } from '@playwright/test';
import { TEST_USER } from '../global-setup.ts';

test('a user pins an exemplar from a tag chip and sees it on the tag wiki', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill(TEST_USER.username);
  await page.getByLabel('Password').fill(TEST_USER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');

  // Another spec can own a library on this root already (roots may not overlap): reuse it.
  const rootPath = process.env.E2E_LIBRARY_ROOT;
  const created = await page.request.post('/api/libraries', {
    data: { name: 'E2E exemplars', rootPath },
  });
  let library: { library_id: number } | undefined;
  if (created.status() === 201) {
    const body = await created.json();
    library = body.library ?? body;
  } else {
    expect(created.status(), await created.text()).toBe(409);
    const listed = await (await page.request.get('/api/libraries')).json();
    library = (listed.libraries ?? listed).find(
      (l: { root_path: string }) => l.root_path === rootPath,
    );
  }
  expect(library).toBeDefined();
  const libraryId = library!.library_id;

  const scan = await page.request.post('/api/jobs', {
    data: { jobType: 'library-scan', options: { libraryId } },
  });
  expect(scan.ok()).toBe(true);
  const { id: scanId } = await scan.json();
  await expect
    .poll(async () => (await (await page.request.get(`/api/jobs/${scanId}`)).json()).job.status)
    .toBe('complete');

  const base = `/api/libraries/${libraryId}`;
  const alias = `e2e-exemplar-${Date.now()}`;
  const tagResponse = await page.request.post(`${base}/tags`, { data: { alias } });
  expect(tagResponse.status(), await tagResponse.text()).toBe(201);
  const tagId: number = (await tagResponse.json()).tag.tag.tag_id;

  const listed = await (await page.request.get(`${base}/files?q=&limit=500`)).json();
  const file = listed.files.find((f: { path: string }) => /[\\/]a\.png$/.test(f.path));
  expect(file).toBeDefined();
  const fileId: number = file.fileId;
  const applied = await page.request.put(`${base}/files/${fileId}/tags/${tagId}`);
  expect(applied.status(), await applied.text()).toBe(204);

  // Pin the file from the chip menu on the file page.
  await page.goto(`/files/${fileId}`);
  const chip = page.getByRole('region', { name: 'Tags' }).locator(`[data-tag-id="${tagId}"]`);
  await chip.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Make exemplar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Make exemplar' });
  await dialog.getByLabel('Description').fill(`A clear example for [[${alias}]]`);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(chip).toHaveAttribute('data-exemplar', 'positive');

  // The wiki footer of the tag shows the preview; the Exemplars tab shows the description.
  await page.goto(`/tags/${tagId}`);
  await expect(
    page.getByLabel('Exemplar files').getByRole('button', { name: 'a.png' }),
  ).toBeVisible();
  await page.getByRole('tab', { name: 'Exemplars' }).click();
  const examples = page
    .getByRole('region', { name: 'Exemplars' })
    .getByRole('region', { name: 'Examples', exact: true });
  const tile = examples.getByRole('article', { name: 'a.png' });
  await expect(tile).toBeVisible();
  await expect(tile).toContainText('A clear example for');
  await expect(tile.locator(`[data-tag-name="${alias}"]`)).toBeVisible();

  // The menu on the chip now offers "Remove exemplar".
  await page.goto(`/files/${fileId}`);
  const chipAgain = page.getByRole('region', { name: 'Tags' }).locator(`[data-tag-id="${tagId}"]`);
  await expect(chipAgain).toHaveAttribute('data-exemplar', 'positive');
  await chipAgain.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Remove exemplar' })).toBeVisible();
  await page.keyboard.press('Escape');
});
