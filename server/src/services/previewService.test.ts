import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { MAX_BATCH_PREVIEWS } from '../routes/previews.ts';
import { PreviewService, STACK_SIZE, type PreviewGenerator } from './previewService.ts';

type FakeFile = { buffer: Buffer; extension: string };
type StoredRow = {
  hash: string;
  kind: string | null;
  mime: string | null;
  thumbnail: Buffer | null;
};

let dir: string;
let fileCount = 0;

/** Builds a `getSource` callback over the given files (written to a temp directory) and
 *  tracks how often each hash is fetched. */
function fakeFileSource(files: Record<string, FakeFile>) {
  const fetchCounts: Record<string, number> = {};
  const paths: Record<string, string> = {};
  const getOriginal = async (hash: string) => {
    const file = files[hash];
    if (!file) throw new Error(`No fake file for hash ${hash}`);
    fetchCounts[hash] = (fetchCounts[hash] ?? 0) + 1;
    if (!paths[hash]) {
      paths[hash] = join(dir, `f${fileCount++}`);
      writeFileSync(paths[hash], file.buffer);
    }
    return { path: paths[hash], extension: file.extension, size: file.buffer.length };
  };
  return { getOriginal, fetchCounts };
}

function readRows(db: InstanceType<typeof Database>): StoredRow[] {
  return db.prepare('SELECT hash, kind, mime, thumbnail FROM previews').all() as StoredRow[];
}

function readRow(db: InstanceType<typeof Database>, hash: string): StoredRow {
  return db
    .prepare('SELECT hash, kind, mime, thumbnail FROM previews WHERE hash = ?')
    .get(hash) as StoredRow;
}

afterAll(() => rmSync(dir, { recursive: true, force: true }));

let largePng: Buffer; // 800x600 -> needs a resized preview
let smallPng: Buffer; // 100x100 -> small enough to serve as the original
let smallPngB: Buffer; // 64x64, second "original" file so collections can mix
const txtFile: FakeFile = { buffer: Buffer.from('plain text, not an image'), extension: 'TXT' };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tagpile-preview-service-'));
  largePng = await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 200, g: 40, b: 40 } },
  })
    .png()
    .toBuffer();
  smallPng = await sharp({
    create: { width: 100, height: 100, channels: 3, background: { r: 40, g: 200, b: 40 } },
  })
    .png()
    .toBuffer();
  smallPngB = await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 40, g: 40, b: 200 } },
  })
    .png()
    .toBuffer();
});

function fakeFilesA(): Record<string, FakeFile> {
  return {
    'a-large': { buffer: largePng, extension: 'PNG' },
    'a-small': { buffer: smallPng, extension: 'PNG' },
    'a-text': txtFile,
  };
}

function fakeFilesB(filesA: Record<string, FakeFile>): Record<string, FakeFile> {
  return {
    ...filesA,
    'b-large': { buffer: largePng, extension: 'PNG' },
    'b-small': { buffer: smallPngB, extension: 'PNG' },
    'b-text': { buffer: Buffer.from('another non-image document'), extension: 'TXT' },
  };
}

describe('PreviewService construction', () => {
  it('constructs against an in-memory database and creates the previews table', () => {
    const db = new Database(':memory:');
    new PreviewService(db);
    const table = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'previews'")
      .get();
    expect(table).toBeTruthy();
  });

  it('accepts a custom maxSize setting', () => {
    const db = new Database(':memory:');
    expect(() => new PreviewService(db, { maxSize: 4 })).not.toThrow();
  });
});

it('serves cached hashes from the db and only generates previews for new files', async () => {
  const filesA = fakeFilesA();
  const filesB = fakeFilesB(filesA);
  const source = fakeFileSource(filesB);
  const db = new Database(':memory:');
  const service = new PreviewService(db);

  const hashesA = Object.keys(filesA);
  const rowsA = await service.getPreviews(hashesA, source.getOriginal);
  expect(rowsA).toHaveLength(hashesA.length);
  for (const hash of hashesA) {
    expect(source.fetchCounts[hash]).toBe(1);
  }
  expect(readRows(db)).toHaveLength(hashesA.length);

  const hashesB = ['a-large', 'a-text', 'b-large', 'b-small', 'b-text'];
  const rowsB = await service.getPreviews(hashesB, source.getOriginal);

  // Every requested hash gets exactly one row back.
  expect(rowsB).toHaveLength(hashesB.length);
  const byHash = new Map(rowsB.map((row) => [row.hash, row]));
  for (const hash of hashesB) {
    expect(byHash.has(hash)).toBe(true);
  }

  // The subset of A came from the db: no re-fetch, no re-generation.
  expect(source.fetchCounts['a-large']).toBe(1);
  expect(source.fetchCounts['a-text']).toBe(1);

  // The new files were fetched once each and generated.
  for (const hash of ['b-large', 'b-small', 'b-text']) {
    expect(source.fetchCounts[hash]).toBe(1);
  }

  const rowFromCache = byHash.get('a-large')!;
  expect(rowFromCache.kind).toBe('image');
  expect(rowFromCache.thumbnail!.data.length).toBeGreaterThan(0);
});

it('returns no rows for an empty request', async () => {
  const db = new Database(':memory:');
  const service = new PreviewService(db);
  const { getOriginal } = fakeFileSource({});
  await expect(service.getPreviews([], getOriginal)).resolves.toEqual([]);
});

describe('image previews', () => {
  it('resizes a large image to a 256x256 webp preview', async () => {
    const db = new Database(':memory:');
    const service = new PreviewService(db);
    const { getOriginal, fetchCounts } = fakeFileSource({
      big: { buffer: largePng, extension: 'PNG' },
    });

    await service.preparePreview('big', getOriginal);
    expect(fetchCounts['big']).toBe(1);

    const row = readRow(db, 'big');
    expect(row.kind).toBe('image');
    expect(row.mime).toBe('image/webp');
    expect(row.thumbnail!.equals(largePng)).toBe(false);

    const meta = await sharp(row.thumbnail!).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(256);
    expect(meta.height).toBe(256);
  });

  it('serves a small image unchanged as the original', async () => {
    const db = new Database(':memory:');
    const service = new PreviewService(db);
    const { getOriginal } = fakeFileSource({ small: { buffer: smallPng, extension: 'PNG' } });

    await service.preparePreview('small', getOriginal);

    const row = readRow(db, 'small');
    expect(row.kind).toBe('image');
    expect(row.mime).toBe('image/png');
    expect(row.thumbnail!.equals(smallPng)).toBe(true);
  });

  it('treats lowercase image extensions as images', async () => {
    const db = new Database(':memory:');
    const service = new PreviewService(db);
    const { getOriginal } = fakeFileSource({ lower: { buffer: smallPng, extension: 'png' } });

    await service.preparePreview('lower', getOriginal);

    expect(readRow(db, 'lower').kind).toBe('image');
  });
});

describe('non-image files', () => {
  it('stores an empty row, so the file is not tried again', async () => {
    const db = new Database(':memory:');
    const service = new PreviewService(db);
    const { getOriginal, fetchCounts } = fakeFileSource({ doc: txtFile });

    await service.preparePreview('doc', getOriginal);
    expect(fetchCounts['doc']).toBe(1);
    expect(readRow(db, 'doc')).toEqual({ hash: 'doc', kind: null, mime: null, thumbnail: null });

    const [record] = await service.getPreviews(['doc'], getOriginal);
    expect(record).toEqual({ hash: 'doc', kind: null, thumbnail: null, assets: [] });
    expect(fetchCounts['doc']).toBe(1);
  });

  it('rejects when bytes claim an image extension but cannot be decoded', async () => {
    const db = new Database(':memory:');
    const service = new PreviewService(db);
    const { getOriginal } = fakeFileSource({
      corrupt: { buffer: Buffer.from('this is not really a PNG'), extension: 'PNG' },
    });

    await expect(service.preparePreview('corrupt', getOriginal)).rejects.toThrow();
  });
});

it('shrinks the table to maxSize after generating more previews than it can hold', async () => {
  const filesA = fakeFilesA();
  const filesB = fakeFilesB(filesA);
  const source = fakeFileSource(filesB);
  const maxSize = 3;
  const db = new Database(':memory:');
  const service = new PreviewService(db, { maxSize });

  // Collections A and B together generate 6 previews (3 shared hashes are already cached).
  const hashesA = Object.keys(filesA);
  await service.getPreviews(hashesA, source.getOriginal);
  await service.getPreviews(
    ['a-large', 'a-text', 'b-large', 'b-small', 'b-text'],
    source.getOriginal,
  );

  const uniqueHashCount = new Set([...hashesA, 'b-large', 'b-small', 'b-text']).size;
  expect(uniqueHashCount).toBeGreaterThan(maxSize);
  expect(readRows(db)).toHaveLength(maxSize);
});

it('keeps every preview of a full batch with the default size', async () => {
  const hashes = Array.from({ length: MAX_BATCH_PREVIEWS + 1 }, (_, i) => `t${i}`);
  const source = fakeFileSource(Object.fromEntries(hashes.map((h) => [h, txtFile])));
  const db = new Database(':memory:');
  const service = new PreviewService(db);

  await service.getPreviews(hashes, source.getOriginal);
  expect(readRows(db)).toHaveLength(hashes.length);
});

it('does not trim the cache when every preview came from the cache', async () => {
  const source = fakeFileSource(fakeFilesA());
  const db = new Database(':memory:');
  const service = new PreviewService(db, { maxSize: 2 });
  const insert = db.prepare('INSERT INTO previews (hash) VALUES (?)');
  for (const hash of ['x1', 'x2', 'x3']) insert.run(hash);

  await service.getPreviews(['x1', 'x2'], source.getOriginal);
  expect(readRows(db)).toHaveLength(3);
});

describe('generation queue', () => {
  /** A generator that holds every call until the test releases it. */
  function heldGenerator() {
    const started: string[] = [];
    const releases: (() => void)[] = [];
    const generator: PreviewGenerator = {
      kind: 'held',
      extensions: ['held'],
      generate: async (source) => {
        started.push(source.path);
        await new Promise<void>((resolve) => releases.push(resolve));
        return { thumbnail: { mime: 'image/png', data: Buffer.from(source.path) } };
      },
    };
    const releaseAll = () => releases.splice(0).forEach((release) => release());
    return { generator, started, releaseAll };
  }

  const heldSource = async (hash: string) => ({ path: hash, extension: 'held', size: 1 });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('answers at once, queues missing hashes, and serves them from the cache later', async () => {
    const { generator, releaseAll } = heldGenerator();
    const service = new PreviewService(new Database(':memory:'), { generators: [generator] });

    expect(service.requestPreviews('u', ['h1'], heldSource).get('h1')).toBe('pending');
    await flush();
    expect(service.requestPreviews('u', ['h1'], heldSource).get('h1')).toBe('pending');
    releaseAll();
    await flush();
    const lookup = service.requestPreviews('u', ['h1'], heldSource).get('h1');
    expect(lookup).toMatchObject({ kind: 'held' });
  });

  it('makes at most `concurrency` previews at the same time, newest request first', async () => {
    const { generator, started, releaseAll } = heldGenerator();
    const service = new PreviewService(new Database(':memory:'), {
      generators: [generator],
      concurrency: 2,
    });

    service.requestPreviews('u', ['a1', 'a2', 'a3', 'a4'], heldSource);
    await flush();
    expect(started).toEqual(['a1', 'a2']);

    //A newer request goes before the older queued hashes; a3 moves up with it.
    service.requestPreviews('u', ['b1', 'a3'], heldSource);
    releaseAll();
    await flush();
    expect(started).toEqual(['a1', 'a2', 'b1', 'a3']);
    releaseAll();
    await flush();
    expect(started).toEqual(['a1', 'a2', 'b1', 'a3', 'a4']);
    releaseAll();
  });

  it('drops the oldest hashes from the bottom of a stack that is over the cap', async () => {
    const { generator, started, releaseAll } = heldGenerator();
    const service = new PreviewService(new Database(':memory:'), { generators: [generator] });

    service.requestPreviews('u', ['busy1', 'busy2'], heldSource);
    await flush();
    const old = Array.from({ length: STACK_SIZE }, (_, i) => `old${i}`);
    const page = Array.from({ length: 10 }, (_, i) => `new${i}`);
    service.requestPreviews('u', old, heldSource);
    service.requestPreviews('u', page, heldSource);
    for (let i = 0; i < STACK_SIZE; i++) {
      releaseAll();
      await flush();
    }
    expect(started.slice(2, 12)).toEqual(page);
    expect(started).toHaveLength(2 + STACK_SIZE);
    expect(started).toContain(`old${STACK_SIZE - 11}`);
    expect(started).not.toContain(`old${STACK_SIZE - 1}`);
  });

  it('takes turns between clients', async () => {
    const { generator, started, releaseAll } = heldGenerator();
    const service = new PreviewService(new Database(':memory:'), {
      generators: [generator],
      concurrency: 1,
    });

    service.requestPreviews('a', ['a0', 'a1', 'a2'], heldSource);
    service.requestPreviews('b', ['b0', 'b1'], heldSource);
    for (let i = 0; i < 6; i++) {
      await flush();
      releaseAll();
    }
    await flush();
    expect(started).toEqual(['a0', 'b0', 'a1', 'b1', 'a2']);
  });

  it('generates a hash once when several requests ask for it', async () => {
    const { generator, started, releaseAll } = heldGenerator();
    const service = new PreviewService(new Database(':memory:'), { generators: [generator] });

    const waiting = service.getPreviews(['same'], heldSource);
    service.requestPreviews('u', ['same'], heldSource);
    await flush();
    service.requestPreviews('u', ['same'], heldSource);
    releaseAll();
    await waiting;
    expect(started).toEqual(['same']);
  });

  it('reports a failed generation as failed instead of queueing it again', async () => {
    const service = new PreviewService(new Database(':memory:'));
    const { getOriginal, fetchCounts } = fakeFileSource({
      corrupt: { buffer: Buffer.from('this is not really a PNG'), extension: 'PNG' },
    });

    expect(service.requestPreviews('u', ['corrupt'], getOriginal).get('corrupt')).toBe('pending');
    await vi.waitFor(() =>
      expect(service.requestPreviews('u', ['corrupt'], getOriginal).get('corrupt')).toBe('failed'),
    );
    expect(fetchCounts['corrupt']).toBe(1);
  });
});

describe('generators', () => {
  const fake: PreviewGenerator = {
    kind: 'fake',
    extensions: ['fake'],
    generate: async () => ({
      thumbnail: { mime: 'image/png', data: Buffer.from('thumb') },
      assets: { strip: { mime: 'image/webp', data: Buffer.from('strip'), info: { frames: 3 } } },
    }),
  };

  it('dispatches by extension and stores the named assets of a preview', async () => {
    const db = new Database(':memory:');
    const service = new PreviewService(db, { generators: [fake] });
    const { getOriginal } = fakeFileSource({ f: { buffer: Buffer.from('x'), extension: 'FAKE' } });

    const [made] = await service.getPreviews(['f'], getOriginal);
    const [cached] = await service.getPreviews(['f'], getOriginal);
    for (const record of [made, cached]) {
      expect(record!.kind).toBe('fake');
      expect(record!.assets).toEqual([{ name: 'strip', mime: 'image/webp', info: { frames: 3 } }]);
    }
    const asset = await service.getAsset('f', 'strip', getOriginal);
    expect(asset!.data.toString()).toBe('strip');
    expect(await service.getAsset('f', 'other', getOriginal)).toBeNull();
  });

  it('drops the assets of an evicted preview', async () => {
    const db = new Database(':memory:');
    const service = new PreviewService(db, { maxSize: 1, generators: [fake] });
    const { getOriginal } = fakeFileSource({
      f1: { buffer: Buffer.from('1'), extension: 'fake' },
      f2: { buffer: Buffer.from('2'), extension: 'fake' },
    });
    await service.getPreviews(['f1'], getOriginal);
    await new Promise((r) => setTimeout(r, 5));
    await service.getPreviews(['f2'], getOriginal);
    const hashes = db.prepare('SELECT hash FROM preview_assets').pluck().all();
    expect(hashes).toEqual(['f2']);
  });

  it('empties a cache made by an older version', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE previews (hash TEXT PRIMARY KEY, preview BLOB, type TEXT)');
    db.exec("INSERT INTO previews VALUES ('old', x'', 'txt')");
    new PreviewService(db);
    expect(readRows(db)).toEqual([]);
  });
});

describe('PreviewService fingerprint pixels', () => {
  const pixels = { pixels: new Uint8Array(1024), width: 3, height: 4 };
  const withMethod: PreviewGenerator = {
    kind: 'a',
    extensions: ['aaa'],
    generate: async () => null,
    fingerprintPixels: async () => pixels,
  };
  const without: PreviewGenerator = { kind: 'b', extensions: ['bbb'], generate: async () => null };
  const service = new PreviewService(new Database(':memory:'), {
    generators: [withMethod, without],
  });

  it('reports support by extension, ignoring case', () => {
    expect(service.canFingerprint('AAA')).toBe(true);
    expect(service.canFingerprint('bbb')).toBe(false);
    expect(service.canFingerprint('zzz')).toBe(false);
    expect(service.canFingerprint(null)).toBe(false);
    expect(new PreviewService(new Database(':memory:')).canFingerprint('mp4')).toBe(false);
    expect(new PreviewService(new Database(':memory:')).canFingerprint('PNG')).toBe(true);
  });

  it('dispatches to the generator and gives null otherwise', async () => {
    expect(await service.fingerprintPixels({ path: 'x', extension: 'AAA', size: 1 })).toBe(pixels);
    expect(await service.fingerprintPixels({ path: 'x', extension: 'bbb', size: 1 })).toBeNull();
    expect(await service.fingerprintPixels({ path: 'x', extension: 'zzz', size: 1 })).toBeNull();
  });
});
