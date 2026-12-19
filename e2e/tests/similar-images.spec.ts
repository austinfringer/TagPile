import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { TEST_USER } from '../global-setup.ts';

/** A synthetic 400x300 picture: a gradient with a few shapes. `seed` makes a different one. */
async function picture(seed: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${seed === 0 ? '#e03131' : '#1971c2'}"/>
      <stop offset="1" stop-color="${seed === 0 ? '#ffd43b' : '#2f9e44'}"/>
    </linearGradient></defs>
    <rect width="400" height="300" fill="url(#g)"/>
    <circle cx="${seed === 0 ? 110 : 290}" cy="${seed === 0 ? 90 : 200}" r="60" fill="#111"/>
    <rect x="${seed === 0 ? 220 : 40}" y="${seed === 0 ? 170 : 40}" width="140" height="90" fill="#fff"/>
  </svg>`;
  return sharp(Buffer.from(svg));
}

test('a re-encoded image merges into one group that shares its tags until it is detached', async ({
  page,
}) => {
  const root = process.env.E2E_LIBRARY_ROOT!;
  const dir = join(root, 'similar');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'sim-a.png'), await (await picture(0)).png().toBuffer());
  writeFileSync(join(dir, 'sim-a.jpg'), await (await picture(0)).jpeg({ quality: 85 }).toBuffer());
  writeFileSync(join(dir, 'sim-b.png'), await (await picture(1)).png().toBuffer());

  await page.goto('/login');
  await page.getByLabel('Username').fill(TEST_USER.username);
  await page.getByLabel('Password').fill(TEST_USER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');

  // Another spec can own a library on this root already (roots may not overlap): reuse it.
  const created = await page.request.post('/api/libraries', {
    data: { name: 'E2E similar', rootPath: root },
  });
  let library: { library_id: number } | undefined;
  if (created.status() === 201) {
    const body = await created.json();
    library = body.library ?? body;
  } else {
    expect(created.status(), await created.text()).toBe(409);
    const listed = await (await page.request.get('/api/libraries')).json();
    library = (listed.libraries ?? listed).find((l: { root_path: string }) => l.root_path === root);
  }
  expect(library).toBeDefined();
  const libraryId = library!.library_id;
  const base = `/api/libraries/${libraryId}`;

  const waitForJob = async (id: string) =>
    expect
      .poll(async () => (await (await page.request.get(`/api/jobs/${id}`)).json()).job.status)
      .toBe('complete');

  const scan = await page.request.post('/api/jobs', {
    data: { jobType: 'library-scan', options: { libraryId } },
  });
  expect(scan.ok()).toBe(true);
  await waitForJob((await scan.json()).id);

  // The file ids, from before the merge (a merged member leaves the search results).
  const listed = await (await page.request.get(`${base}/files?q=&limit=500`)).json();
  const jpeg = listed.files.find((f: { path: string }) => /sim-a\.jpg$/.test(f.path));
  expect(jpeg).toBeDefined();
  const jpegId: number = jpeg.fileId;

  const alias = `e2e-similar-${Date.now()}`;
  const tagResponse = await page.request.post(`${base}/tags`, { data: { alias } });
  expect(tagResponse.status(), await tagResponse.text()).toBe(201);

  // Run the job with default options.
  const job = await page.request.post('/api/jobs', {
    data: { jobType: 'similar-images', options: { libraryId } },
  });
  expect(job.ok(), await job.text()).toBe(true);
  await waitForJob((await job.json()).id);

  // Browse: of the 3 sim files, 2 tiles remain and one has the ×2 badge.
  const simTiles = () => page.getByRole('button', { name: /sim-/ });
  await page.goto('/');
  await expect(simTiles()).toHaveCount(2);
  await expect(simTiles().filter({ hasText: '×2' })).toHaveCount(1);

  // Tag the group tile on the Tag page with Quick apply.
  await page.goto('/tag');
  const group = simTiles().filter({ hasText: '×2' });
  await expect(group).toHaveCount(1);
  await group.click();
  await page.keyboard.press('`');
  await page.getByLabel('Tags to apply').fill(alias);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Applied to')).toBeVisible();

  // Both members show the tag: the folder view lists the locations, the file pages show tags.
  await page.goto('/?path=similar');
  await page.getByRole('button', { name: 'Folders', exact: true }).click();
  await expect(simTiles()).toHaveCount(3);
  await page.goto(`/files/${jpegId}`);
  const tagRegion = page.getByRole('region', { name: 'Tags' });
  await expect(tagRegion.locator(`[data-tag-name="${alias}"]`)).toBeVisible();

  // Similar files (2): detach the JPEG.
  await expect(page.getByRole('heading', { name: 'Similar files (2)' })).toBeVisible();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Detach' }).click();
  await expect(page.getByText('The file is detached')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Similar files' })).toBeHidden();

  // The JPEG keeps a copy of the tag, and Browse shows 3 tiles.
  await expect(tagRegion.locator(`[data-tag-name="${alias}"]`)).toBeVisible();
  await page.goto('/');
  await expect(simTiles()).toHaveCount(3);
});
