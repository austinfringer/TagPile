import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './index.ts';
import { createTestDb, seedFile } from '../test/helpers.ts';
import { createLibrary } from './library_operations.ts';
import { findPhashByContent, getLibraryPhashes, storePhash } from './location_phash.ts';
import { checkPathExists } from './file_operations.ts';

describe('location_phash', () => {
  let db: Db;
  let lib: number;
  let other: number;

  beforeEach(() => {
    db = createTestDb();
    lib = createLibrary(db, 'A', '/tmp/phash-a');
    other = createLibrary(db, 'B', '/tmp/phash-b');
  });

  it('round-trips unsigned halves to every location with the content hash', () => {
    seedFile(db, { libraryId: lib, path: 'a.png', hash: 'h1' });
    seedFile(db, { libraryId: lib, path: 'b.png', hash: 'h1' });
    seedFile(db, { libraryId: lib, path: 'c.png', hash: 'h2' });
    storePhash(db, lib, 'h1', { hi: 0xffffffff, lo: 0x80000001 }, 30, 20);
    const found = findPhashByContent(db, lib, 'h1');
    expect(found).toEqual({ hash: { hi: 0xffffffff, lo: 0x80000001 }, width: 30, height: 20 });
    expect(checkPathExists(db, 'b.png', lib)!.phash_hi).toBe(0xffffffff);
    expect(checkPathExists(db, 'c.png', lib)!.phash_algo).toBeNull();
    const all = getLibraryPhashes(db, lib);
    expect(all).toHaveLength(1);
    expect(all[0]!.hash).toEqual({ hi: 0xffffffff, lo: 0x80000001 });
  });

  it('filters by library', () => {
    seedFile(db, { libraryId: lib, path: 'a.png', hash: 'h1' });
    seedFile(db, { libraryId: other, path: 'a.png', hash: 'h1' });
    storePhash(db, lib, 'h1', { hi: 1, lo: 2 }, 1, 1);
    expect(findPhashByContent(db, other, 'h1')).toBeNull();
    expect(getLibraryPhashes(db, other)).toEqual([]);
  });

  it('ignores another algo', () => {
    seedFile(db, { libraryId: lib, path: 'a.png', hash: 'h1' });
    storePhash(db, lib, 'h1', { hi: 1, lo: 2 }, 1, 1);
    db.prepare('UPDATE locations SET phash_algo = 99').run();
    expect(findPhashByContent(db, lib, 'h1')).toBeNull();
    expect(getLibraryPhashes(db, lib)).toEqual([]);
  });
});
