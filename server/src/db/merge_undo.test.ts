import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './index.ts';
import { createTestDb, seedFile } from '../test/helpers.ts';
import { ValidationError } from './errors.ts';
import * as libOps from './library_operations.ts';
import * as tagOps from './tagging_operations.ts';
import { setExemplar } from './exemplar_operations.ts';
import { mergeFiles } from './group_operations.ts';
import { restoreFiles, snapshotFiles } from './merge_undo.ts';

describe('merge undo', () => {
  let db: Db;
  let lib: number;
  let a: number;
  let b: number;
  let t1: number;
  let t2: number;

  const one = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { n: number }).n;
  const tagsOf = (file: number) =>
    (
      db
        .prepare('SELECT tag_id FROM file_tag_relationships WHERE file_id = ? ORDER BY tag_id')
        .all(file) as { tag_id: number }[]
    ).map((r) => r.tag_id);

  beforeEach(() => {
    db = createTestDb();
    lib = libOps.createLibrary(db, 'A', '/data/a');
    a = seedFile(db, { libraryId: lib, path: 'a.png', hash: 'ha', metadata: null });
    b = seedFile(db, { libraryId: lib, path: 'b.png', hash: 'hb', metadata: null });
    t1 = tagOps.createTag(db, { alias: 't1', libraryId: lib });
    t2 = tagOps.createTag(db, { alias: 't2', libraryId: lib });
  });
  afterEach(() => db.close());

  it('gives each file its own tags, values, exemplars, and counts back', () => {
    tagOps.tagFile(db, a, t1, lib);
    tagOps.tagFile(db, b, t1, lib);
    tagOps.tagFile(db, b, t2, lib);
    tagOps.createTextFileValue(db, b, t2, 'note', lib);
    setExemplar(db, t2, b, lib, { polarity: 'positive' }, null);
    const cover = one('SELECT location_id n FROM locations WHERE file_id = ?', b);

    const snapshot = snapshotFiles(db, lib, [a, b]);
    const survivor = mergeFiles(db, lib, [a, b], { coverLocationId: cover });
    expect(survivor).toBe(b);
    expect(tagsOf(b)).toEqual([t1, t2]);

    expect(restoreFiles(db, snapshot)).toBe(b);
    expect(tagsOf(a)).toEqual([t1]);
    expect(tagsOf(b)).toEqual([t1, t2]);
    expect(one('SELECT COUNT(*) n FROM file_tag_values WHERE file_id = ?', a)).toBe(0);
    expect(one('SELECT COUNT(*) n FROM file_tag_values WHERE file_id = ?', b)).toBe(1);
    expect(
      one(
        `SELECT COUNT(*) n FROM file_tag_value_text p JOIN file_tag_values v USING (value_id)
         WHERE v.file_id = ? AND p.text_value = 'note'`,
        b,
      ),
    ).toBe(1);
    expect(one('SELECT COUNT(*) n FROM tag_exemplars WHERE file_id = ?', b)).toBe(1);
    expect(one('SELECT file_count n FROM tags WHERE tag_id = ?', t1)).toBe(2);
    expect(one('SELECT file_count n FROM tags WHERE tag_id = ?', t2)).toBe(1);
    expect(one('SELECT COUNT(*) n FROM locations WHERE file_id = ?', a)).toBe(1);
    //The merge set the cover. The undo gives b the cover it had before: none.
    expect(one('SELECT cover_location_id n FROM files WHERE file_id = ?', b)).toBeNull();
  });

  it('throws when none of the files is left, or more than one', () => {
    const snapshot = snapshotFiles(db, lib, [a, b]);
    expect(() => restoreFiles(db, snapshot)).toThrow(ValidationError);
  });
});
