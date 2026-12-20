import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './index.ts';
import { createTestDb, seedFile } from '../test/helpers.ts';
import * as libOps from './library_operations.ts';
import {
  getFingerprint,
  getLibraryFingerprints,
  hasCurrentFingerprint,
  upsertFingerprint,
} from './fingerprint_operations.ts';
import { FINGERPRINT_ALGO } from '../services/fingerprint/phash.ts';

describe('fingerprint_operations', () => {
  let db: Db;
  let libA: number;
  let libB: number;
  let f1: number;
  let f2: number;
  let f3: number;

  beforeEach(() => {
    db = createTestDb();
    libA = libOps.createLibrary(db, 'A', '/data/a');
    libB = libOps.createLibrary(db, 'B', '/data/b');
    const file = (hash: string, path: string, lib: number) => {
      return seedFile(db, { libraryId: lib, path, hash, size: 10, metadata: null });
    };
    f1 = file('h1', 'one.png', libA);
    f2 = file('h2', 'two.png', libA);
    f3 = file('h3', 'three.png', libB);
  });
  afterEach(() => db.close());

  const fp = (fileId: number, hi: number, lo: number, algo = FINGERPRINT_ALGO) => ({
    fileId,
    algo,
    hash: { hi, lo },
    width: 640,
    height: 480,
  });

  it('round trips a hash, including hi = 0xffffffff', () => {
    upsertFingerprint(db, fp(f1, 0xffffffff, 0x12345678));
    expect(getFingerprint(db, f1)).toEqual(fp(f1, 0xffffffff, 0x12345678));
  });

  it('round trips zero and the top lo value', () => {
    upsertFingerprint(db, fp(f1, 0, 0xffffffff));
    expect(getFingerprint(db, f1)).toEqual(fp(f1, 0, 0xffffffff));
  });

  it('returns null for a file with no fingerprint', () => {
    expect(getFingerprint(db, f1)).toBeNull();
    expect(hasCurrentFingerprint(db, f1)).toBe(false);
  });

  it('replaces the row on a second upsert', () => {
    upsertFingerprint(db, fp(f1, 1, 2));
    upsertFingerprint(db, { ...fp(f1, 3, 4), width: 100, height: 50 });
    expect(getFingerprint(db, f1)).toEqual({ ...fp(f1, 3, 4), width: 100, height: 50 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM image_fingerprints').get()).toEqual({ n: 1 });
  });

  it('rejects a half that is not an integer from 0 to 2^32 - 1', () => {
    expect(() => upsertFingerprint(db, fp(f1, -1, 0))).toThrow(RangeError);
    expect(() => upsertFingerprint(db, fp(f1, 0, 0x100000000))).toThrow(RangeError);
    expect(() => upsertFingerprint(db, fp(f1, 1.5, 0))).toThrow(RangeError);
    expect(() => upsertFingerprint(db, fp(f1, 0, NaN))).toThrow(RangeError);
    expect(getFingerprint(db, f1)).toBeNull();
  });

  it('reports the current algo only', () => {
    upsertFingerprint(db, fp(f1, 1, 2));
    upsertFingerprint(db, fp(f2, 1, 2, FINGERPRINT_ALGO + 1));
    expect(hasCurrentFingerprint(db, f1)).toBe(true);
    expect(hasCurrentFingerprint(db, f2)).toBe(false);
  });

  it('lists only files with a location in the library and the current algo', () => {
    upsertFingerprint(db, fp(f1, 1, 1));
    upsertFingerprint(db, fp(f2, 2, 2, FINGERPRINT_ALGO + 1));
    upsertFingerprint(db, fp(f3, 3, 3));
    expect(getLibraryFingerprints(db, libA)).toEqual([fp(f1, 1, 1)]);
    expect(getLibraryFingerprints(db, libB)).toEqual([fp(f3, 3, 3)]);
  });

  it('lists the file of each library under its own library', () => {
    //The same bytes in library B are another file.
    const copy = seedFile(db, { libraryId: libB, path: 'copy/one.png', metadata: null });
    upsertFingerprint(db, fp(f1, 7, 7));
    upsertFingerprint(db, fp(copy, 7, 7));
    expect(getLibraryFingerprints(db, libA)).toEqual([fp(f1, 7, 7)]);
    expect(getLibraryFingerprints(db, libB)).toEqual([fp(copy, 7, 7)]);
  });

  it('lists nothing for a library with no fingerprinted files', () => {
    upsertFingerprint(db, fp(f1, 1, 1));
    expect(getLibraryFingerprints(db, libB)).toEqual([]);
  });
});
