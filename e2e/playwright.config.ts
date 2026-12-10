import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

const PORT = process.env.E2E_PORT ?? '4173';
const BASE_URL = `http://127.0.0.1:${PORT}`;

// A fresh SQLite file per run, shared between the server (started below) and
// globalSetup (which seeds a test user into it once the server has migrated it).
const DATABASE_PATH = join(mkdtempSync(join(tmpdir(), 'tagpile-e2e-')), 'e2e.sqlite');
process.env.E2E_DATABASE_PATH = DATABASE_PATH;

// realpathSync: validateRootPath resolves links, and on macOS tmpdir() is behind a link.
// Workers load this file again, so reuse the directory that the first load made.
const LIBRARY_ROOT =
  process.env.E2E_LIBRARY_ROOT ?? realpathSync(mkdtempSync(join(tmpdir(), 'tagpile-e2e-lib-')));
if (!process.env.E2E_LIBRARY_ROOT) {
  writeFileSync(join(LIBRARY_ROOT, 'note.txt'), 'hello');
  writeFileSync(join(LIBRARY_ROOT, 'note.txt.json'), JSON.stringify({ tags: ['e2e-auto'] }));
  // A subfolder with 2 different 1x1 PNG files, for the folder view test.
  mkdirSync(join(LIBRARY_ROOT, 'photos'));
  const png = (rgb: string) =>
    Buffer.from(`iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42${rgb}`, 'base64');
  writeFileSync(
    join(LIBRARY_ROOT, 'photos', 'a.png'),
    png('mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='),
  );
  writeFileSync(
    join(LIBRARY_ROOT, 'photos', 'b.png'),
    png('NgYGD4DwABBAEAcCBlCgAAAABJRU5ErkJggg=='),
  );
  process.env.E2E_LIBRARY_ROOT = LIBRARY_ROOT;
}
process.env.E2E_BASE_URL = BASE_URL;

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  retries: 0,
  globalSetup: './global-setup.ts',
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
  },
  webServer: {
    command: 'npm run start -w server',
    cwd: '..',
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      PORT,
      HOST: '127.0.0.1',
      NODE_ENV: 'production',
      DATABASE_PATH,
      JWT_SECRET: 'e2e-test-secret',
      LIBRARY_ROOTS: LIBRARY_ROOT,
    },
  },
});
