import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Path from 'node:path';
import type { Db } from '../db/index.ts';
import { createLibrary } from '../db/library_operations.ts';
import * as tagOps from '../db/tagging_operations.ts';
import { createTestDb, seedFile, seedLocation } from '../test/helpers.ts';
import { DbSelectionWalker } from './dbSelection.ts';
import type { JobSelection } from './selection.ts';

const sel = (over: Partial<JobSelection>): JobSelection => ({
  directories: [],
  fileIds: [],
  ignorePaths: [],
  query: null,
  ...over,
});

describe('DbSelectionWalker', () => {
  let db: Db;
  let lib: number;
  let cat: number;
  const ids: Record<string, number> = {};

  const add = (path: string, missing = false, hash = `h-${path}`) => {
    const stored = Path.join(...path.split('/'));
    const id = seedFile(db, { libraryId: lib, path: stored, hash, metadata: null, missing });
    ids[path] = id;
    return id;
  };
  const run = (selection: JobSelection, pageSize?: number, eachLocation?: boolean) => {
    const walker = new DbSelectionWalker({
      db,
      libraryId: lib,
      selection,
      pageSize,
      eachLocation,
    });
    const entries: { path: string; fileId: number; locationId: number }[] = [];
    for (;;) {
      const { entry, done } = walker.step();
      if (entry)
        entries.push({
          path: entry.path,
          fileId: entry.fileId,
          locationId: entry.locationId,
        });
      if (done) return { entries, counters: walker.counters, walker };
    }
  };

  beforeEach(() => {
    db = createTestDb();
    lib = createLibrary(db, 'L', '/lib');
    cat = tagOps.createTag(db, { alias: 'cat', libraryId: lib });
  });
  afterEach(() => db.close());

  it('crosses pages over 2000+ locations in path order', () => {
    db.transaction(() => {
      for (let i = 0; i < 2100; i++) add(`d/f${String(i).padStart(4, '0')}.png`);
      add('other/x.png');
    })();
    const { entries } = run(sel({ directories: ['d'] }));
    expect(entries).toHaveLength(2100);
    const paths = entries.map((e) => e.path);
    expect(paths).toEqual([...paths].sort());
    expect(new Set(paths).size).toBe(2100);
  });

  it('treats . as the whole library and removes nested roots', () => {
    add('a/1.png');
    add('b/2.png');
    const { entries, walker } = run(sel({ directories: ['a', '.'] }));
    expect(walker.roots).toEqual(['.']);
    expect(entries).toHaveLength(2);
  });

  it('dedupes files across locations, roots and fileIds', () => {
    const id = add('a/1.png', false, 'same');
    seedLocation(db, id, { libraryId: lib, path: Path.join('a', '2.png'), metadata: null });
    const { entries } = run(sel({ directories: ['a'], fileIds: [id] }));
    expect(entries).toHaveLength(1);
  });

  it('applies the query to directories only, not to fileIds', () => {
    const tagged = add('a/tagged.png');
    add('a/plain.png');
    const other = add('b/plain.png');
    tagOps.tagFile(db, tagged, cat, lib);
    const { entries } = run(sel({ directories: ['a'], fileIds: [other], query: 'cat' }), 1);
    expect(entries.map((e) => e.fileId)).toEqual([tagged, other]);
  });

  it('skips ignored and missing locations and counts them', () => {
    add('a/keep.png');
    add('a/skip.tmp');
    add('a/gone.png', true);
    add('node_modules/x.png');
    const { entries, counters } = run(
      sel({ directories: ['.'], ignorePaths: ['*.tmp', 'node_modules'] }),
    );
    expect(entries.map((e) => e.path)).toEqual([Path.join('a', 'keep.png')]);
    expect(counters.ignored).toBe(2);
    expect(counters.missing).toBe(1);
  });

  /** A second location with other bytes, on the same file. */
  const addVariant = (fileId: number, path: string) =>
    seedLocation(db, fileId, {
      libraryId: lib,
      path: Path.join(...path.split('/')),
      hash: `v-${path}`,
      metadata: null,
    });

  it('gives a file with two locations one time, at its first location', () => {
    const file = add('a/one.png');
    const second = addVariant(file, 'a/two.png');
    const { entries } = run(sel({ directories: ['a'] }));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ path: Path.join('a', 'one.png'), fileId: file });
    expect(entries[0]!.locationId).not.toBe(second);
  });

  it('gives each present location with eachLocation', () => {
    const file = add('a/one.png');
    const second = addVariant(file, 'b/two.png');
    const { entries } = run(sel({ directories: ['a', 'b'] }), undefined, true);
    expect(entries.map((e) => [e.path, e.fileId, e.locationId])).toEqual([
      [Path.join('a', 'one.png'), file, expect.any(Number)],
      [Path.join('b', 'two.png'), file, second],
    ]);
  });

  it('dedupes selected file IDs against directories', () => {
    const file = add('a/one.png');
    addVariant(file, 'b/two.png');
    const { entries } = run(sel({ directories: ['a'], fileIds: [file, file] }));
    expect(entries).toHaveLength(1);
    const onlyIds = run(sel({ fileIds: [file] }));
    expect(onlyIds.entries).toMatchObject([{ fileId: file, path: Path.join('a', 'one.png') }]);
    expect(onlyIds.entries[0]!.locationId).toBeGreaterThan(0);
  });

  it('counts explicit files that are missing or outside the library', () => {
    const gone = add('a/gone.png', true);
    const { entries, counters } = run(sel({ fileIds: [gone, 99999] }));
    expect(entries).toEqual([]);
    expect(counters.missing).toBe(1);
    expect(counters.notInLibrary).toBe(1);
  });
});
