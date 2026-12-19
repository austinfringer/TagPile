import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import type { Db } from '../db/index.ts';
import type { JobCallbacks } from '../services/jobManager.ts';
import { createTestDb } from '../test/helpers.ts';
import { createLibrary } from '../db/library_operations.ts';
import { createFile, createLocation, locationMetadata } from '../db/file_operations.ts';
import { getFingerprint } from '../db/fingerprint_operations.ts';
import { hammingDistance } from '../services/fingerprint/phash.ts';
import { listPendingCandidates, rejectCandidate } from '../db/merge_operations.ts';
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

  afterAll(() => {
    rmSync(rootA, { recursive: true, force: true });
    rmSync(rootB, { recursive: true, force: true });
  });

  /** Writes the file and gives it a location. The same bytes give the same global file. */
  function addFile(libraryId: number, root: string, path: string, bytes: Buffer): number {
    writeFileSync(join(root, path), bytes);
    const hash = createHash('sha256').update(bytes).digest('hex');
    const known = db.prepare('SELECT file_id FROM files WHERE file_hash = ?').get(hash) as
      { file_id: number } | undefined;
    const fileId = known?.file_id ?? createFile(db, hash, bytes.length);
    createLocation(db, path, libraryId, fileId, locationMetadata(path, 0, 0));
    return fileId;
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

  const merges = (libraryId: number) =>
    db
      .prepare('SELECT file_id, primary_file_id FROM file_merges WHERE library_id = ?')
      .all(libraryId) as { file_id: number; primary_file_id: number }[];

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

  it('merges a PNG and its JPEG re-encode into one group', async () => {
    const a = addFile(libA, rootA, 'a.png', png);
    const b = addFile(libA, rootA, 'b.jpg', jpeg);
    const status = await runDone(options(libA));
    expect(status).toMatchObject({ filesSeen: 2, fingerprinted: 2, merged: 1, candidatesAdded: 0 });
    const rows = merges(libA);
    expect(rows).toHaveLength(1);
    expect(new Set([rows[0]!.file_id, rows[0]!.primary_file_id])).toEqual(new Set([a, b]));
  });

  it('proposes a heavily changed copy as a candidate and does not merge it', async () => {
    const a = addFile(libA, rootA, 'a.png', png);
    const b = addFile(libA, rootA, 'b.png', changed);
    const status = await runDone(options(libA));
    const distance = hammingDistance(getFingerprint(db, a)!.hash, getFingerprint(db, b)!.hash);
    expect(distance).toBe(4);
    expect(distance).toBeGreaterThan(2);
    expect(distance).toBeLessThanOrEqual(6);
    expect(status).toMatchObject({ merged: 0, candidatesAdded: 1 });
    expect(merges(libA)).toHaveLength(0);
    const pending = listPendingCandidates(db, libA, 10, 0);
    expect(pending.total).toBe(1);
    expect(pending.rows[0]!.distance).toBe(distance);
    expect(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM similar_candidates WHERE status = 'pending'")
          .get() as {
          n: number;
        }
      ).n,
    ).toBe(1);
  });

  it('merges a changed copy when the distances allow it', async () => {
    addFile(libA, rootA, 'a.png', png);
    addFile(libA, rootA, 'b.png', changed);
    const status = await runDone(options(libA, { autoMergeDistance: 6, reviewDistance: 6 }));
    expect(status).toMatchObject({ merged: 1, candidatesAdded: 0 });
  });

  it('merges nothing with autoMerge false and proposes every match', async () => {
    addFile(libA, rootA, 'a.png', png);
    addFile(libA, rootA, 'b.jpg', jpeg);
    const status = await runDone(options(libA, { autoMerge: false }));
    expect(status).toMatchObject({ merged: 0, candidatesAdded: 1 });
    expect(merges(libA)).toHaveLength(0);
    expect(listPendingCandidates(db, libA, 10, 0).rows[0]!.distance).toBe(0);
  });

  it('does nothing in a second run', async () => {
    addFile(libA, rootA, 'a.png', png);
    addFile(libA, rootA, 'b.jpg', jpeg);
    addFile(libA, rootA, 'c.png', changed);
    addFile(libA, rootA, 'd.png', other);
    await runDone(options(libA));
    const before = db.prepare('SELECT COUNT(*) AS n FROM similar_candidates').get();
    const status = await runDone(options(libA));
    expect(status).toMatchObject({
      fingerprinted: 0,
      alreadyFingerprinted: 4,
      merged: 0,
      candidatesAdded: 0,
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM similar_candidates').get()).toEqual(before);
  });

  it('merges in library B a file that a run in library A fingerprinted', async () => {
    addFile(libA, rootA, 'a.png', png);
    const inB = addFile(libB, rootB, 'a.png', png);
    addFile(libB, rootB, 'b.jpg', jpeg);
    const first = await runDone(options(libA));
    expect(first).toMatchObject({ fingerprinted: 1, merged: 0 });
    expect(merges(libB)).toHaveLength(0);
    const second = await runDone(options(libB));
    expect(second).toMatchObject({ alreadyFingerprinted: 1, fingerprinted: 1, merged: 1 });
    expect(merges(libB)).toHaveLength(1);
    expect(merges(libA)).toHaveLength(0);
    expect([merges(libB)[0]!.file_id, merges(libB)[0]!.primary_file_id]).toContain(inB);
  });

  it('does not merge or propose a rejected pair again', async () => {
    const a = addFile(libA, rootA, 'a.png', png);
    const b = addFile(libA, rootA, 'b.jpg', jpeg);
    const c = addFile(libA, rootA, 'c.png', changed);
    await runDone(options(libA, { autoMergeDistance: 0 }));
    //b is exact (distance 0): merged with a. c is proposed against the group's primary.
    const rows = db
      .prepare("SELECT file_a, file_b FROM similar_candidates WHERE status = 'pending'")
      .all() as {
      file_a: number;
      file_b: number;
    }[];
    expect(rows).toHaveLength(1);
    rejectCandidate(db, libA, rows[0]!.file_a, rows[0]!.file_b);
    const status = await runDone(options(libA));
    expect(status).toMatchObject({ merged: 0, candidatesAdded: 0 });
    expect(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM similar_candidates WHERE status = 'pending'")
          .get() as {
          n: number;
        }
      ).n,
    ).toBe(0);
    expect([a, b, c].length).toBe(3);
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
