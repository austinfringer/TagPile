import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { TEST_USER } from '../global-setup.ts';

/** A synthetic 400x300 picture: a gradient with a few shapes. `seed` makes a different one. */
async function picture(seed: number) {
  if (seed >= 3) {
    // Other pictures that are all different from each other: a dark block and a disc.
    const hue = (seed * 67) % 360;
    return sharp(
      Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
        <rect width="400" height="300" fill="hsl(${hue} 70% 85%)"/>
        <rect x="${(seed * 53) % 200}" y="${(seed * 31) % 120}" width="180" height="150" fill="hsl(${(hue + 120) % 360} 70% 30%)"/>
        <circle cx="${100 + ((seed * 71) % 200)}" cy="${80 + ((seed * 37) % 140)}" r="50" fill="hsl(${(hue + 240) % 360} 80% 50%)"/></svg>`),
    );
  }
  if (seed === 2) {
    return sharp(
      Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
        <rect width="400" height="300" fill="#fff"/>
        <rect x="0" y="0" width="260" height="170" fill="#862e9c"/>
        <rect x="260" y="170" width="140" height="130" fill="#0b7285"/>
        <circle cx="90" cy="230" r="55" fill="#f08c00"/>
        <circle cx="330" cy="70" r="40" fill="#111"/></svg>`),
    );
  }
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

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(TEST_USER.username);
  await page.getByLabel('Password').fill(TEST_USER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');
}

/** Another spec can own a library on this root already (roots may not overlap): reuse it. */
async function libraryOnRoot(page: Page, root: string) {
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
  return library!.library_id;
}

async function runJob(page: Page, jobType: string, options: Record<string, unknown>) {
  const response = await page.request.post('/api/jobs', { data: { jobType, options } });
  expect(response.ok(), await response.text()).toBe(true);
  const { id } = await response.json();
  await expect
    .poll(async () => (await (await page.request.get(`/api/jobs/${id}`)).json()).job.status)
    .toBe('complete');
  return id as string;
}

/** Tags the tile named `name` on the Tag page with Quick apply. */
async function tagTile(page: Page, name: string, alias: string) {
  await page.goto('/tag');
  await page.getByRole('button', { name: new RegExp(name.replace('.', '\\.')) }).click();
  await page.keyboard.press('`');
  await page.getByLabel('Tags to apply').fill(alias);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Applied to')).toBeVisible();
}

async function filesWithTag(page: Page, libraryId: number, alias: string) {
  const response = await page.request.get(
    `/api/libraries/${libraryId}/files?q=${encodeURIComponent(alias)}&limit=100`,
  );
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).files as { path: string; name: string }[];
}

async function createTag(page: Page, libraryId: number, alias: string) {
  const response = await page.request.post(`/api/libraries/${libraryId}/tags`, { data: { alias } });
  expect(response.status(), await response.text()).toBe(201);
}

test('a re-encoded image merges into one file with two locations; the cover sets the tile name', async ({
  page,
}) => {
  const root = process.env.E2E_LIBRARY_ROOT!;
  const dir = join(root, 'similar');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'sim-a.png'), await (await picture(0)).png().toBuffer());
  writeFileSync(join(dir, 'sim-a.jpg'), await (await picture(0)).jpeg({ quality: 85 }).toBuffer());
  writeFileSync(join(dir, 'sim-b.png'), await (await picture(1)).png().toBuffer());

  await login(page);
  const libraryId = await libraryOnRoot(page, root);
  await runJob(page, 'library-scan', { libraryId });

  const alias = `e2e-similar-${Date.now()}`;
  await createTag(page, libraryId, alias);
  await runJob(page, 'similar-images', { libraryId });

  // Grid: of the 3 sim locations, 2 tiles remain and one has the x2 badge.
  const simTiles = () => page.getByRole('button', { name: /sim-/ });
  await page.goto('/');
  await expect(simTiles()).toHaveCount(2);
  const group = simTiles().filter({ hasText: '×2' });
  await expect(group).toHaveCount(1);
  // The cover is the first location by path: the JPEG.
  await expect(group).toContainText('sim-a.jpg');

  // Tag the file on the Tag page with Quick apply.
  await page.goto('/tag');
  await group.click();
  await page.keyboard.press('`');
  await page.getByLabel('Tags to apply').fill(alias);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Applied to')).toBeVisible();

  // Folder view: both locations of the file show the near-match badge; the other does not.
  await page.goto('/?path=similar');
  await page.getByRole('button', { name: 'Folders', exact: true }).click();
  await expect(simTiles()).toHaveCount(3);
  await expect(simTiles().filter({ hasText: '≈' })).toHaveCount(2);
  await expect(simTiles().filter({ hasText: 'sim-b.png' })).not.toContainText('≈');

  // File page: 2 location rows, the tag, Make cover.
  await page.goto('/?path=similar');
  await page.getByRole('button', { name: 'Folders', exact: true }).click();
  const files = await (
    await page.request.get(`/api/libraries/${libraryId}/files?q=${alias}`)
  ).json();
  expect(files.files).toHaveLength(1);
  await page.goto(`/files/${files.files[0].fileId}`);
  const tagRegion = page.getByRole('region', { name: 'Tags' });
  await expect(tagRegion.locator(`[data-tag-name="${alias}"]`)).toBeVisible();
  const locations = page.getByRole('region', { name: 'Locations' });
  await expect(locations.getByLabel('Cluster')).toHaveCount(2);
  await locations
    .getByLabel('Cluster')
    .filter({ hasText: 'sim-a.png' })
    .getByRole('button', { name: 'Make cover' })
    .click();
  await expect(
    locations.getByLabel('Cluster').filter({ hasText: 'sim-a.png' }).getByText('Cover'),
  ).toBeVisible();

  // The grid tile now has the name of the new cover. Browse keeps the folder view: go back to the grid.
  await page.goto('/');
  await page.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(simTiles()).toHaveCount(2);
  await expect(simTiles().filter({ hasText: '×2' })).toContainText('sim-a.png');

  // Viewer strip: the file shows its versions.
  await simTiles().filter({ hasText: '×2' }).dblclick();
  await expect(page.getByRole('navigation', { name: 'Versions of this file' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Detach the JPEG on the file page.
  await page.goto(`/files/${files.files[0].fileId}`);
  page.once('dialog', (dialog) => void dialog.accept());
  await locations
    .getByLabel('Cluster')
    .filter({ hasText: 'sim-a.jpg' })
    .getByRole('button', { name: 'Detach' })
    .click();
  await expect(locations.getByLabel('Cluster')).toHaveCount(1);

  // Both files keep the tag, and Browse shows 3 tiles.
  await expect(tagRegion.locator(`[data-tag-name="${alias}"]`)).toBeVisible();
  await page.goto('/');
  await expect(simTiles()).toHaveCount(3);
  expect((await filesWithTag(page, libraryId, alias)).map((f) => f.name).sort()).toEqual([
    'sim-a.jpg',
    'sim-a.png',
  ]);
});

test('save over keeps tags', async ({ page }) => {
  const root = process.env.E2E_LIBRARY_ROOT!;
  const dir = join(root, 'saveover');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'so-a.png');
  writeFileSync(file, await (await picture(3)).png().toBuffer());

  await login(page);
  const libraryId = await libraryOnRoot(page, root);
  await runJob(page, 'library-scan', { libraryId });
  const alias = `e2e-saveover-${Date.now()}`;
  await createTag(page, libraryId, alias);
  await tagTile(page, 'so-a.png', alias);
  expect((await filesWithTag(page, libraryId, alias)).map((f) => f.name)).toEqual(['so-a.png']);

  // Another picture, same path.
  writeFileSync(file, await (await picture(4)).png().toBuffer());
  await runJob(page, 'library-scan', { libraryId });

  const tagged = await filesWithTag(page, libraryId, alias);
  expect(tagged.map((f) => f.name)).toEqual(['so-a.png']);
  await page.goto(`/?q=${encodeURIComponent(alias)}`);
  await expect(page.getByRole('button', { name: /so-a\.png/ })).toHaveCount(1);
});

test('move keeps tags', async ({ page }) => {
  const root = process.env.E2E_LIBRARY_ROOT!;
  mkdirSync(join(root, 'move-from'), { recursive: true });
  mkdirSync(join(root, 'move-to'), { recursive: true });
  writeFileSync(join(root, 'move-from', 'mv-a.png'), await (await picture(5)).png().toBuffer());

  await login(page);
  const libraryId = await libraryOnRoot(page, root);
  await runJob(page, 'library-scan', { libraryId });
  const alias = `e2e-move-${Date.now()}`;
  await createTag(page, libraryId, alias);
  await tagTile(page, 'mv-a.png', alias);

  renameSync(join(root, 'move-from', 'mv-a.png'), join(root, 'move-to', 'mv-a.png'));
  await runJob(page, 'library-scan', { libraryId });

  const tagged = await filesWithTag(page, libraryId, alias);
  expect(tagged).toHaveLength(1);
  expect(tagged[0]!.path).toContain('move-to');
});

test('rapid review: ArrowRight merges and keeps the right-hand cover', async ({ page }) => {
  const root = process.env.E2E_LIBRARY_ROOT!;
  const dir = join(root, 'rapid');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'rr-a.png'), await (await picture(2)).png().toBuffer());
  writeFileSync(join(dir, 'rr-b.jpg'), await (await picture(2)).jpeg({ quality: 85 }).toBuffer());

  await login(page);
  const libraryId = await libraryOnRoot(page, root);
  await runJob(page, 'library-scan', { libraryId });
  const jobId = await runJob(page, 'similar-images', { libraryId, autoMerge: false });

  const rrTiles = () => page.getByRole('button', { name: /rr-/ });
  await page.goto('/');
  await expect(rrTiles()).toHaveCount(2);

  await page.goto(`/jobs/${jobId}`);
  await page.getByRole('button', { name: /Rapid review/ }).click();
  const review = page.getByRole('dialog', { name: 'Rapid review' });
  await expect(review).toBeVisible();
  const right = review.locator('figure').nth(1);
  const rightName = (await right.locator('.name').textContent())!.trim();
  expect(rightName).toMatch(/^rr-/);
  await page.keyboard.press('ArrowRight');
  await expect(review.getByText('No pairs to review.')).toBeVisible();
  await review.getByRole('button', { name: 'Close', exact: true }).click();

  await page.goto('/');
  await expect(rrTiles()).toHaveCount(1);
  await expect(rrTiles()).toContainText(rightName);
  await expect(rrTiles()).toContainText('×2');
});
