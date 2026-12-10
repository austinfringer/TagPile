import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Path from 'node:path';
import type { Db } from '../db/index.ts';
import { createFile, createLocation } from '../db/file_operations.ts';
import { createLibrary } from '../db/library_operations.ts';
import * as tagOps from '../db/tagging_operations.ts';
import { createTestDb } from '../test/helpers.ts';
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
    const id = createFile(db, hash, 1);
    createLocation(db, stored, lib, id);
    if (missing) db.prepare('UPDATE locations SET missing = 1 WHERE path = ?').run(stored);
    ids[path] = id;
    return id;
  };
  const run = (selection: JobSelection, pageSize?: number) => {
    const walker = new DbSelectionWalker({ db, libraryId: lib, selection, pageSize });
    const entries: { path: string; fileId: number }[] = [];
    for (;;) {
      const { entry, done } = walker.step();
      if (entry) entries.push({ path: entry.path, fileId: entry.fileId });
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
    createLocation(db, Path.join('a', '2.png'), lib, id);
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

  it('counts explicit files that are missing or outside the library', () => {
    const gone = add('a/gone.png', true);
    const { entries, counters } = run(sel({ fileIds: [gone, 99999] }));
    expect(entries).toEqual([]);
    expect(counters.missing).toBe(1);
    expect(counters.notInLibrary).toBe(1);
  });
});
