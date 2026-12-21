import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './index.ts';
import { createTestDb, seedFile, seedLocation } from '../test/helpers.ts';
import { NotFoundError, ValidationError } from './errors.ts';
import * as libOps from './library_operations.ts';
import * as tagOps from './tagging_operations.ts';
import { setExemplar } from './exemplar_operations.ts';
import {
  addCandidate,
  candidateStatus,
  detachLocation,
  listPendingCandidates,
  mergeFiles,
  rejectCandidate,
  setCover,
} from './group_operations.ts';

describe('group_operations', () => {
  let db: Db;
  let lib: number;
  let other: number;
  let t1: number;
  let t2: number;
  let files: [number, number, number];
  let locs: [number, number, number];

  const count = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { n: number }).n;
  const fileCount = (tag: number) => count('SELECT file_count n FROM tags WHERE tag_id = ?', tag);

  beforeEach(() => {
    db = createTestDb();
    lib = libOps.createLibrary(db, 'A', '/data/a');
    other = libOps.createLibrary(db, 'B', '/data/b');
    const make = (name: string) => {
      const id = seedFile(db, {
        libraryId: lib,
        path: `${name}.png`,
        hash: `h-${name}`,
        metadata: null,
      });
      return { id, loc: count('SELECT location_id n FROM locations WHERE file_id = ?', id) };
    };
    const [a, b, c] = [make('a'), make('b'), make('c')] as const;
    files = [a.id, b.id, c.id];
    locs = [a.loc, b.loc, c.loc];
    t1 = tagOps.createTag(db, { alias: 't1', libraryId: lib });
    t2 = tagOps.createTag(db, { alias: 't2', libraryId: lib });
  });
  afterEach(() => db.close());

  describe('mergeFiles', () => {
    it('merges 3 files into one with all locations and the union of data', () => {
      const [a, b, c] = files;
      tagOps.tagFile(db, a, t1, lib);
      tagOps.tagFile(db, b, t1, lib);
      tagOps.tagFile(db, b, t2, lib);
      tagOps.tagFile(db, c, t2, lib);
      tagOps.createTextFileValue(db, c, t2, 'x', lib);
      setExemplar(db, t1, a, lib, { polarity: 'positive' }, null);
      const survivor = mergeFiles(db, lib, files);
      expect(survivor).toBe(b);
      expect(count('SELECT COUNT(*) n FROM files')).toBe(1);
      expect(count('SELECT COUNT(*) n FROM locations WHERE file_id = ?', survivor)).toBe(3);
      expect(
        count('SELECT COUNT(*) n FROM file_tag_relationships WHERE file_id = ?', survivor),
      ).toBe(2);
      expect(count('SELECT COUNT(*) n FROM file_tag_values WHERE file_id = ?', survivor)).toBe(1);
      expect(count('SELECT COUNT(*) n FROM tag_exemplars WHERE file_id = ?', survivor)).toBe(1);
      expect(fileCount(t1)).toBe(1);
      expect(fileCount(t2)).toBe(1);
    });

    it("survivor 'largest' keeps the biggest file, its cover, and moves all locations", () => {
      db.prepare('UPDATE locations SET size = ? WHERE location_id = ?').run(500, locs[0]);
      db.prepare('UPDATE locations SET size = ? WHERE location_id = ?').run(100, locs[1]);
      db.prepare('UPDATE locations SET size = ? WHERE location_id = ?').run(200, locs[2]);
      tagOps.tagFile(db, files[1], t1, lib);
      const survivor = mergeFiles(db, lib, files, { survivor: 'largest' });
      expect(survivor).toBe(files[0]);
      expect(count('SELECT COUNT(*) n FROM locations WHERE file_id = ?', survivor)).toBe(3);
      expect(
        count('SELECT COUNT(*) n FROM file_tag_relationships WHERE file_id = ?', survivor),
      ).toBe(1);
    });

    it('picks the file with the most tag instances, then the lowest id', () => {
      tagOps.tagFile(db, files[2], t1, lib);
      expect(mergeFiles(db, lib, [files[0], files[2]])).toBe(files[2]);
      expect(mergeFiles(db, lib, [files[1], files[2]])).toBe(files[2]);
      const x = seedFile(db, { libraryId: lib, path: 'x.png', metadata: null });
      const y = seedFile(db, { libraryId: lib, path: 'y.png', metadata: null });
      expect(mergeFiles(db, lib, [y, x])).toBe(x);
    });

    it('picks the file of the cover location and sets the cover', () => {
      tagOps.tagFile(db, files[0], t1, lib);
      const survivor = mergeFiles(db, lib, files, { coverLocationId: locs[2] });
      expect(survivor).toBe(files[2]);
      expect(count('SELECT cover_location_id n FROM files WHERE file_id = ?', survivor)).toBe(
        locs[2],
      );
    });

    it('moves a rejected pair to the survivor', () => {
      const [a, b, c] = files;
      addCandidate(db, lib, a, b, 3);
      rejectCandidate(db, lib, a, b);
      mergeFiles(db, lib, [b, c]);
      const survivor = b; // lowest id on a tie
      expect(candidateStatus(db, lib, a, survivor)).toBe('rejected');
      expect(candidateStatus(db, lib, a, c)).toBeNull();
    });

    it('drops a candidate between two files that merge and keeps rejected over pending', () => {
      const [a, b, c] = files;
      addCandidate(db, lib, a, b, 2);
      addCandidate(db, lib, a, c, 4);
      rejectCandidate(db, lib, a, c);
      mergeFiles(db, lib, [b, c]);
      expect(candidateStatus(db, lib, a, b)).toBe('rejected');
      expect(count('SELECT COUNT(*) n FROM similar_candidates')).toBe(1);
      const lone = mergeFiles(db, lib, [a, b]);
      expect(lone).toBe(a);
      expect(count('SELECT COUNT(*) n FROM similar_candidates')).toBe(0);
    });

    it('moves B-C to the canonical file after a merge, whichever side is the cover', () => {
      const [a, b, c] = files;
      addCandidate(db, lib, a, b, 2);
      addCandidate(db, lib, b, c, 3);
      expect(mergeFiles(db, lib, [a, b], { coverLocationId: locs[0] })).toBe(a);
      expect(listPendingCandidates(db, lib, 10, 0).rows).toEqual([
        { fileA: a, fileB: c, distance: 3 },
      ]);
    });

    it('moves B-C to B when the user chooses B as the new canonical file', () => {
      const [a, b, c] = files;
      addCandidate(db, lib, a, b, 2);
      addCandidate(db, lib, b, c, 3);
      expect(mergeFiles(db, lib, [a, b], { coverLocationId: locs[1] })).toBe(b);
      expect(listPendingCandidates(db, lib, 10, 0).rows).toEqual([
        { fileA: b, fileB: c, distance: 3 },
      ]);
    });

    it('blocks 1-3 after 2-3 was rejected and 1-2 merges', () => {
      const [a, b, c] = files;
      addCandidate(db, lib, a, b, 2);
      addCandidate(db, lib, a, c, 4);
      addCandidate(db, lib, b, c, 5);
      rejectCandidate(db, lib, b, c);
      mergeFiles(db, lib, [a, b], { coverLocationId: locs[0] });
      expect(candidateStatus(db, lib, a, c)).toBe('rejected');
      expect(listPendingCandidates(db, lib, 10, 0).total).toBe(0);
    });

    it('gives a moved candidate the distance of the canonical file', () => {
      const [a, b, c] = files;
      const setHash = (loc: number, hi: number, lo: number) =>
        db
          .prepare('UPDATE locations SET phash_hi = ?, phash_lo = ? WHERE location_id = ?')
          .run(hi, lo, loc);
      setHash(locs[0], 0, 0);
      setHash(locs[1], 0, 0b11);
      setHash(locs[2], 0, 0b1111);
      addCandidate(db, lib, a, b, 2);
      addCandidate(db, lib, b, c, 2);
      mergeFiles(db, lib, [a, b], { coverLocationId: locs[0] });
      expect(listPendingCandidates(db, lib, 10, 0).rows).toEqual([
        { fileA: a, fileB: c, distance: 4 },
      ]);
    });

    it('throws for fewer than 2 ids, another library, or a foreign cover', () => {
      const foreign = seedFile(db, { libraryId: other, path: 'x.png', metadata: null });
      expect(() => mergeFiles(db, lib, [files[0]])).toThrow(ValidationError);
      expect(() => mergeFiles(db, lib, [files[0], files[0]])).toThrow(ValidationError);
      expect(() => mergeFiles(db, lib, [files[0], foreign])).toThrow(ValidationError);
      expect(() => mergeFiles(db, lib, [files[0], 9999])).toThrow(ValidationError);
      expect(() => mergeFiles(db, lib, [files[0], files[1]], { coverLocationId: locs[2] })).toThrow(
        ValidationError,
      );
      expect(count('SELECT COUNT(*) n FROM files WHERE library_id = ?', lib)).toBe(3);
    });
  });

  describe('detachLocation', () => {
    it('moves the whole cluster and keeps tags on both files', () => {
      const [a, b] = files;
      const survivor = mergeFiles(db, lib, [a, b]);
      const copy = seedLocation(db, survivor, {
        libraryId: lib,
        path: 'copy.png',
        hash: 'h-b',
        metadata: null,
      });
      tagOps.tagFile(db, survivor, t1, lib);
      db.prepare('UPDATE files SET cover_location_id = ? WHERE file_id = ?').run(copy, survivor);
      const moved = detachLocation(db, lib, copy);
      expect(moved).not.toBe(survivor);
      expect(count('SELECT COUNT(*) n FROM locations WHERE file_id = ?', moved)).toBe(
        count("SELECT COUNT(*) n FROM locations WHERE content_hash = 'h-b'"),
      );
      expect(count('SELECT COUNT(*) n FROM locations WHERE file_id = ?', survivor)).toBe(1);
      expect(count('SELECT COUNT(*) n FROM file_tag_relationships WHERE file_id = ?', moved)).toBe(
        1,
      );
      expect(fileCount(t1)).toBe(2);
      expect(candidateStatus(db, lib, survivor, moved)).toBe('rejected');
    });

    it('clears the old cover when it moves, and uses the Hamming distance', () => {
      const [a, b] = files;
      const survivor = mergeFiles(db, lib, [a, b], { coverLocationId: locs[1] });
      db.prepare('UPDATE locations SET phash_hi = 0, phash_lo = 0 WHERE location_id = ?').run(
        locs[0],
      );
      db.prepare('UPDATE locations SET phash_hi = 0, phash_lo = 7 WHERE location_id = ?').run(
        locs[1],
      );
      expect(survivor).toBe(b);
      const moved = detachLocation(db, lib, locs[1]);
      expect(
        count('SELECT cover_location_id IS NULL n FROM files WHERE file_id = ?', survivor),
      ).toBe(1);
      const row = db.prepare('SELECT distance FROM similar_candidates').get() as {
        distance: number;
      };
      expect(row.distance).toBe(3);
      expect(moved).toBeGreaterThan(0);
    });

    it('throws when the cluster is the whole file or the location is unknown', () => {
      expect(() => detachLocation(db, lib, locs[0])).toThrow(ValidationError);
      expect(() => detachLocation(db, lib, 9999)).toThrow(NotFoundError);
      expect(() => detachLocation(db, other, locs[0])).toThrow(NotFoundError);
    });
  });

  describe('setCover', () => {
    it('sets the cover and rejects a location of another file', () => {
      const survivor = mergeFiles(db, lib, [files[0], files[1]]);
      setCover(db, lib, survivor, locs[1]);
      expect(count('SELECT cover_location_id n FROM files WHERE file_id = ?', survivor)).toBe(
        locs[1],
      );
      expect(() => setCover(db, lib, survivor, locs[2])).toThrow(ValidationError);
      expect(() => setCover(db, lib, survivor, 9999)).toThrow(ValidationError);
      expect(() => setCover(db, other, survivor, locs[1])).toThrow(ValidationError);
    });
  });

  describe('candidates', () => {
    it('orders the pair, ignores duplicates, and lists pending by distance', () => {
      const [a, b, c] = files;
      expect(addCandidate(db, lib, b, a, 5)).toBe(true);
      expect(addCandidate(db, lib, a, b, 1)).toBe(false);
      expect(addCandidate(db, lib, c, a, 2)).toBe(true);
      expect(candidateStatus(db, lib, b, a)).toBe('pending');
      expect(candidateStatus(db, lib, a, b)).toBe('pending');
      expect(candidateStatus(db, lib, b, c)).toBeNull();
      const page = listPendingCandidates(db, lib, 10, 0);
      expect(page.total).toBe(2);
      expect(page.rows).toEqual([
        { fileA: a, fileB: c, distance: 2 },
        { fileA: a, fileB: b, distance: 5 },
      ]);
      rejectCandidate(db, lib, b, a);
      expect(listPendingCandidates(db, lib, 10, 0).total).toBe(1);
      expect(() => rejectCandidate(db, lib, b, a)).toThrow(NotFoundError);
    });

    it('leaves out the excluded pairs from the rows and the total', () => {
      const [a, b, c] = files;
      addCandidate(db, lib, a, b, 1);
      addCandidate(db, lib, a, c, 2);
      addCandidate(db, lib, b, c, 3);
      const page = listPendingCandidates(db, lib, 10, 0, [
        [b, a],
        [c, b],
      ]);
      expect(page.total).toBe(1);
      expect(page.rows).toEqual([{ fileA: a, fileB: c, distance: 2 }]);
    });
  });
});
