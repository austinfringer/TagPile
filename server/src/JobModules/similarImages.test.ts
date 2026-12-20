import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import type { Db } from '../db/index.ts';
import type { JobCallbacks } from '../services/jobManager.ts';
import { createTestDb, seedFile } from '../test/helpers.ts';
import { createLibrary } from '../db/library_operations.ts';
import { hammingDistance } from '../services/fingerprint/phash.ts';
import { listPendingCandidates, rejectCandidate } from '../db/group_operations.ts';
import { findPhashByContent } from '../db/location_phash.ts';
import { createTag, tagFile } from '../db/tagging_operations.ts';
import { PreviewService } from '../services/previewService.ts';
import { ImagePreviews } from '../services/previews/image.ts';
import { LIBRARY_JOBS } from '../routes/jobPermissions.ts';
import SimilarImagesModule from './similarImages.ts';

const WIDTH = 320;
const HEIGHT = 240;

/** A deterministic picture: a gradient with 12 flat discs. */
function pictureRaw(): Buffer {
  const out = Buffer.alloc(WIDTH * HEIGHT * 3);
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const discs = Array.from({ length: 12 }, () => ({
    x: rnd() * WIDTH,
    y: rnd() * HEIGHT,
    r: 20 + rnd() * 50,
    color: [rnd() * 255, rnd() * 255, rnd() * 255],
  }));
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      let color = [(x * 255) / WIDTH, (y * 255) / HEIGHT, 128];
      for (const disc of discs) {
        if ((x - disc.x) ** 2 + (y - disc.y) ** 2 < disc.r ** 2) color = disc.color!;
      }
      const at = (y * WIDTH + x) * 3;
      out[at] = color[0]!;
      out[at + 1] = color[1]!;
      out[at + 2] = color[2]!;
    }
  }
  return out;
}

function patchOf(raw: Buffer, x0: number, y0: number, w: number, h: number): Buffer {
  const out = Buffer.from(raw);
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) out.fill(0, (y * WIDTH + x) * 3, (y * WIDTH + x) * 3 + 3);
  }
  return out;
}

const toSharp = (raw: Buffer) => sharp(raw, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } });

describe('SimilarImagesModule', () => {
  const rootA = mkdtempSync(join(tmpdir(), 'tagpile-similar-a-'));
  const rootB = mkdtempSync(join(tmpdir(), 'tagpile-similar-b-'));
  let db: Db;
  let previews: PreviewService;
  let libA: number;
  let libB: number;
  let png: Buffer;
  let jpeg: Buffer;
  let changed: Buffer;
  let other: Buffer;
  let left: Buffer;
  let middle: Buffer;

  afterAll(() => {
    rmSync(rootA, { recursive: true, force: true });
    rmSync(rootB, { recursive: true, force: true });
  });

  /** Writes the file and gives it a location. The same bytes give the same global file. */
  function addFile(libraryId: number, root: string, path: string, bytes: Buffer): number {
    writeFileSync(join(root, path), bytes);
    const hash = createHash('sha256').update(bytes).digest('hex');
    return seedFile(db, { libraryId, path, hash, size: bytes.length });
  }

  const module = () => new SimilarImagesModule({ previewService: previews });
  const options = (libraryId: number, extra: Record<string, unknown> = {}) => ({
    libraryId,
    selection: { directories: ['.'], fileIds: [], ignorePaths: [] },
    ...extra,
  });

  function run(raw: unknown) {
    const mod = module();
    const callbacks = { stepComplete: vi.fn(), jobComplete: vi.fn(), jobFailed: vi.fn() };
    const job = mod.createJob(mod.parseOptions(raw), db, callbacks satisfies JobCallbacks);
    const finished = new Promise<void>((resolve) => {
      const next = () => {
        if (callbacks.jobComplete.mock.calls.length || callbacks.jobFailed.mock.calls.length) {
          return resolve();
        }
        job.execute();
      };
      callbacks.stepComplete.mockImplementation(() => setImmediate(next));
      callbacks.jobComplete.mockImplementation(() => resolve());
      callbacks.jobFailed.mockImplementation(() => resolve());
      next();
    });
    return { job, callbacks, finished };
  }

  async function runDone(raw: unknown) {
    const result = run(raw);
    await result.finished;
    expect(result.callbacks.jobFailed).not.toHaveBeenCalled();
    return result.job.status() as Record<string, unknown>;
  }

  const filesOf = (libraryId: number) =>
    db.prepare('SELECT file_id FROM files WHERE library_id = ?').all(libraryId) as {
      file_id: number;
    }[];
  const phashOf = (libraryId: number, hash: string) =>
    findPhashByContent(db, libraryId, hash)!.hash;
  const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

  beforeEach(async () => {
    db = createTestDb();
    previews = new PreviewService(createTestDb(), { generators: [new ImagePreviews()] });
    libA = createLibrary(db, 'A', rootA);
    libB = createLibrary(db, 'B', rootB);
    const raw = pictureRaw();
    png = await toSharp(raw).png().toBuffer();
    jpeg = await toSharp(raw).jpeg({ quality: 90 }).toBuffer();
    //A 16 by 12 black patch changes the hash by 3 to 6 bits.
    const patched = Buffer.from(raw);
    for (let y = 20; y < 32; y++) {
      for (let x = 200; x < 216; x++) patched.fill(0, (y * WIDTH + x) * 3, (y * WIDTH + x) * 3 + 3);
    }
    changed = await toSharp(patched).png().toBuffer();
    //Left and middle each cover a small patch. The distances are in the tests below.
    left = await toSharp(patchOf(raw, 200, 20, 16, 12))
      .png()
      .toBuffer();
    middle = await toSharp(patchOf(raw, 40, 30, 30, 20))
      .png()
      .toBuffer();
    other = await sharp({
      create: { width: WIDTH, height: HEIGHT, channels: 3, background: { r: 10, g: 200, b: 30 } },
    })
      .png()
      .toBuffer();
  });

  describe('parseOptions', () => {
    const parse = (extra: Record<string, unknown>) => () =>
      module().parseOptions({ ...options(1), ...extra });

    it('uses the default distances and ignores recheck', () => {
      expect(parse({ recheck: true })()).toMatchObject({
        libraryId: 1,
        autoMerge: true,
        autoMergeDistance: 2,
        reviewDistance: 6,
      });
    });
    it('accepts distances from 0 to 7', () => {
      expect(parse({ autoMergeDistance: 0, reviewDistance: 7 })()).toMatchObject({
        autoMergeDistance: 0,
        reviewDistance: 7,
      });
    });
    it('rejects bad distances', () => {
      expect(parse({ autoMergeDistance: 8 })).toThrow('autoMergeDistance');
      expect(parse({ reviewDistance: -1 })).toThrow('reviewDistance');
      expect(parse({ reviewDistance: 1.5 })).toThrow('reviewDistance');
      expect(parse({ autoMergeDistance: 4, reviewDistance: 3 })).toThrow('reviewDistance');
    });
    it('accepts autoMerge false and then does not compare the distances', () => {
      expect(parse({ autoMerge: false, autoMergeDistance: 5, reviewDistance: 3 })()).toMatchObject({
        autoMerge: false,
        reviewDistance: 3,
      });
      expect(parse({ autoMerge: 'no' })).toThrow('autoMerge');
    });
    it('rejects a bad library and an empty selection', () => {
      expect(parse({ libraryId: 'x' })).toThrow('libraryId');
      expect(parse({ selection: { directories: [], fileIds: [] } })).toThrow('selection');
    });
  });

  it('is a library job that needs can_tag_files', () => {
    expect(LIBRARY_JOBS['similar-images']!({})).toEqual(['can_tag_files']);
  });

  it('merges a PNG and its JPEG re-encode into one file with both locations and the tags', async () => {
    const a = addFile(libA, rootA, 'a.png', png);
    const b = addFile(libA, rootA, 'b.jpg', jpeg);
    const t1 = createTag(db, { alias: 'one', libraryId: libA });
    const t2 = createTag(db, { alias: 'two', libraryId: libA });
    tagFile(db, a, t1, libA);
    tagFile(db, b, t2, libA);
    const status = await runDone(options(libA));
    expect(status).toMatchObject({ filesSeen: 2, fingerprinted: 2, merged: 1, candidatesAdded: 0 });
    const files = filesOf(libA);
    expect(files).toHaveLength(1);
    const survivor = files[0]!.file_id;
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM locations WHERE file_id = ?').get(survivor),
    ).toEqual({ n: 2 });
    const tags = db
      .prepare('SELECT tag_id FROM file_tag_relationships WHERE file_id = ?')
      .all(survivor) as { tag_id: number }[];
    expect(new Set(tags.map((row) => row.tag_id))).toEqual(new Set([t1, t2]));
    expect([a, b]).toContain(survivor);
  });

  it('decodes byte-identical locations one time and stores the pHash on both', async () => {
    addFile(libA, rootA, 'a.png', png);
    addFile(libA, rootA, 'copy.png', png);
    const spy = vi.spyOn(previews, 'fingerprintPixels');
    const status = await runDone(options(libA));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(status).toMatchObject({ filesSeen: 2, fingerprinted: 1, merged: 0 });
    const rows = db.prepare('SELECT phash_algo, phash_hi FROM locations').all() as {
      phash_algo: number | null;
      phash_hi: number | null;
    }[];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.phash_algo).not.toBeNull();
      expect(row.phash_hi).not.toBeNull();
    }
  });

  it('proposes a heavily changed copy as a candidate and does not merge it', async () => {
    addFile(libA, rootA, 'a.png', png);
    addFile(libA, rootA, 'b.png', changed);
    const status = await runDone(options(libA));
    const distance = hammingDistance(phashOf(libA, sha(png)), phashOf(libA, sha(changed)));
    expect(distance).toBe(4);
    expect(status).toMatchObject({ merged: 0, candidatesAdded: 1 });
    expect(filesOf(libA)).toHaveLength(2);
    const pending = listPendingCandidates(db, libA, 10, 0);
    expect(pending.total).toBe(1);
    expect(pending.rows[0]!.distance).toBe(distance);
  });

  it('merges a changed copy when the distances allow it', async () => {
    addFile(libA, rootA, 'a.png', png);
    addFile(libA, rootA, 'b.png', changed);
    const status = await runDone(options(libA, { autoMergeDistance: 6, reviewDistance: 6 }));
    expect(status).toMatchObject({ merged: 1, candidatesAdded: 0 });
    expect(filesOf(libA)).toHaveLength(1);
  });

  it('merges nothing with autoMerge false and proposes every match', async () => {
    addFile(libA, rootA, 'a.png', png);
    addFile(libA, rootA, 'b.jpg', jpeg);
    const status = await runDone(options(libA, { autoMerge: false }));
    expect(status).toMatchObject({ merged: 0, candidatesAdded: 1 });
    expect(filesOf(libA)).toHaveLength(2);
    expect(listPendingCandidates(db, libA, 10, 0).total).toBe(1);
  });

  it('decodes nothing in a second run', async () => {
    addFile(libA, rootA, 'a.png', png);
    addFile(libA, rootA, 'b.jpg', jpeg);
    addFile(libA, rootA, 'c.png', changed);
    addFile(libA, rootA, 'd.png', other);
    await runDone(options(libA));
    const before = db.prepare('SELECT COUNT(*) AS n FROM similar_candidates').get();
    const spy = vi.spyOn(previews, 'fingerprintPixels');
    const status = await runDone(options(libA));
    expect(spy).not.toHaveBeenCalled();
    expect(status).toMatchObject({ fingerprinted: 0, merged: 0, candidatesAdded: 0 });
    expect(status.alreadyFingerprinted).toBeGreaterThan(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM similar_candidates').get()).toEqual(before);
  });

  it('never matches locations of another library', async () => {
    addFile(libA, rootA, 'a.png', png);
    addFile(libB, rootB, 'b.jpg', jpeg);
    const status = await runDone(options(libA));
    expect(status).toMatchObject({ fingerprinted: 1, merged: 0, candidatesAdded: 0 });
    const second = await runDone(options(libB));
    expect(second).toMatchObject({ fingerprinted: 1, merged: 0, candidatesAdded: 0 });
    expect(filesOf(libA)).toHaveLength(1);
    expect(filesOf(libB)).toHaveLength(1);
  });

  it('does not merge or propose a rejected pair again', async () => {
    addFile(libA, rootA, 'a.png', png);
    addFile(libA, rootA, 'b.png', changed);
    await runDone(options(libA));
    const row = db
      .prepare("SELECT file_a, file_b FROM similar_candidates WHERE status = 'pending'")
      .get() as { file_a: number; file_b: number };
    rejectCandidate(db, libA, row.file_a, row.file_b);
    const status = await runDone(options(libA, { autoMergeDistance: 6, reviewDistance: 6 }));
    expect(status).toMatchObject({ merged: 0, candidatesAdded: 0 });
    expect(filesOf(libA)).toHaveLength(2);
    expect(listPendingCandidates(db, libA, 10, 0).total).toBe(0);
  });

  describe('a file that matches several files', () => {
    //base to left: 4 bits. middle to base: 2 bits. middle to left: 2 bits.
    it('merges every file within the merge distance, not only the nearest', async () => {
      addFile(libA, rootA, 'a.png', png);
      addFile(libA, rootA, 'b.png', left);
      addFile(libA, rootA, 'c.png', middle);
      const status = await runDone(options(libA));
      expect(hammingDistance(phashOf(libA, sha(png)), phashOf(libA, sha(left)))).toBe(4);
      expect(status).toMatchObject({ merged: 2 });
      expect(filesOf(libA)).toHaveLength(1);
      expect(listPendingCandidates(db, libA, 10, 0).total).toBe(0);
    });

    it('proposes every match as a candidate, not only the nearest', async () => {
      addFile(libA, rootA, 'a.png', png);
      addFile(libA, rootA, 'b.png', left);
      addFile(libA, rootA, 'c.png', middle);
      const status = await runDone(options(libA, { autoMerge: false }));
      expect(status).toMatchObject({ merged: 0, candidatesAdded: 3 });
      expect(listPendingCandidates(db, libA, 10, 0).total).toBe(3);
    });

    it('does not join two files the user rejected as a pair', async () => {
      const a = addFile(libA, rootA, 'a.png', png);
      const b = addFile(libA, rootA, 'b.png', left);
      const c = addFile(libA, rootA, 'c.png', middle);
      await runDone(options(libA, { autoMerge: false }));
      rejectCandidate(db, libA, a, b);
      const status = await runDone(
        options(libA, {
          selection: { directories: [], fileIds: [c], ignorePaths: [] },
        }),
      );
      expect(status).toMatchObject({ merged: 1 });
      expect(filesOf(libA)).toHaveLength(2);
    });
  });

  it('counts a non-image and an unreadable image', async () => {
    addFile(libA, rootA, 'notes.txt', Buffer.from('plain text'));
    addFile(libA, rootA, 'broken.png', Buffer.from('this is not a PNG'));
    addFile(libA, rootA, 'a.png', png);
    const status = await runDone(options(libA));
    expect(status).toMatchObject({
      filesSeen: 3,
      skippedNoFingerprint: 1,
      unreadable: 1,
      fingerprinted: 1,
    });
  });

  it('stops when halted', async () => {
    addFile(libA, rootA, 'a.png', png);
    addFile(libA, rootA, 'b.jpg', jpeg);
    const { job, callbacks } = run(options(libA));
    job.halt!();
    job.execute();
    expect(job.status().state).toBe('halted');
    expect(callbacks.jobComplete).not.toHaveBeenCalled();
  });
});
