import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { TEST_USER } from '../global-setup.ts';

test('files selected in a folder window go to a set in another window', async ({
  page: folders,
  context,
}) => {
  await folders.goto('/login');
  await folders.getByLabel('Username').fill(TEST_USER.username);
  await folders.getByLabel('Password').fill(TEST_USER.password);
  await folders.getByRole('button', { name: 'Sign in' }).click();
  await expect(folders).toHaveURL('/');

  // Another spec can own a library on this root already (roots may not overlap): reuse it.
  const rootPath = process.env.E2E_LIBRARY_ROOT!;
  // Its own files, because the specs run in parallel on one library and a set hides its files.
  for (const [dir, names] of Object.entries({
    'sync-set': ['one.txt', 'two.txt'],
    'sync-picks': ['pick-a.txt', 'pick-b.txt'],
  })) {
    mkdirSync(join(rootPath, dir), { recursive: true });
    for (const name of names) writeFileSync(join(rootPath, dir, name), `sync ${name}`);
  }
  await folders.request.post('/api/libraries', { data: { name: 'E2E sync', rootPath } });
  const { libraries } = await (await folders.request.get('/api/libraries')).json();
  // The Browse page shows the first library.
  const libraryId = libraries[0].library_id;
  const scan = await folders.request.post('/api/jobs', {
    data: { jobType: 'library-scan', options: { libraryId } },
  });
  const { id: scanId } = await scan.json();
  await expect
    .poll(async () => (await (await folders.request.get(`/api/jobs/${scanId}`)).json()).job.status)
    .toBe('complete');
  const { files } = await (
    await folders.request.get(`/api/libraries/${libraryId}/files?limit=500`)
  ).json();
  const idOf = (name: string) =>
    files.find((f: { name: string; fileId: number }) => f.name === name).fileId;
  const made = await folders.request.post(`/api/libraries/${libraryId}/sets`, {
    data: { fileIds: [idOf('one.txt'), idOf('two.txt')] },
  });
  expect(made.ok(), await made.text()).toBe(true);

  await folders.goto('/?path=sync-picks');
  await folders.getByRole('button', { name: /pick-a\.txt/ }).click();
  await folders.getByRole('button', { name: /pick-b\.txt/ }).click({ modifiers: ['Control'] });

  // A window that opens later takes the selection, and its page load does not clear it.
  const sets = await context.newPage();
  await sets.goto('/');
  await sets.getByRole('button', { name: 'Grid', exact: true }).click();
  await sets.getByLabel('Search files').fill('dir:sync-set');
  const count = (page: typeof sets, n: number) =>
    expect(page.getByRole('button', { name: `Show selection (${n})` })).toBeVisible();
  await count(sets, 2);
  await expect(
    sets.getByRole('button', { name: 'Show selection (2), 2 not in this view' }),
  ).toHaveText('2 (2)');

  // The selection view shows files that this window did not load.
  await sets.getByRole('button', { name: 'Show selection (2)' }).click();
  await expect(sets.getByRole('button', { name: /pick-a\.txt/ })).toBeVisible();
  await expect(sets.getByRole('button', { name: /pick-b\.txt/ })).toBeVisible();
  await sets.getByRole('button', { name: 'Back', exact: true }).click();

  // A double-click opens the set and keeps the selection of the other window.
  const tile = sets.getByTitle('Set of 2 files');
  await tile.dblclick();
  await expect(sets.getByText('2 files', { exact: true })).toBeVisible();
  await count(sets, 2);
  await count(folders, 2);
  await sets.getByRole('button', { name: 'Back', exact: true }).click();

  await tile.click({ button: 'right' });
  await sets.getByRole('menuitem', { name: 'Add 2 files to this set' }).click();
  await expect(sets.getByText('Added 2 files to the set')).toBeVisible();
  await tile.click({ button: 'right' });
  await sets.getByRole('menuitem', { name: 'Open set' }).click();
  await expect(sets.getByText('4 files', { exact: true })).toBeVisible();

  // The next folder starts with no selection, in both windows.
  await folders
    .getByRole('navigation', { name: 'Folder path' })
    .getByRole('button')
    .first()
    .click();
  await count(folders, 0);
  await count(sets, 0);
});
