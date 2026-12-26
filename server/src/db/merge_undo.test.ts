import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './index.ts';
import { createTestDb, seedFile } from '../test/helpers.ts';
import { ValidationError } from './errors.ts';
import * as libOps from './library_operations.ts';
import * as tagOps from './tagging_operations.ts';
import { setExemplar } from './exemplar_operations.ts';
import { addCandidate, detachLocation, mergeFiles } from './group_operations.ts';
import { createFile, moveLocation } from './file_operations.ts';
import { createSet, deleteSet, removeFromSet } from './set_operations.ts';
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
    expect(one('SELECT cover_location_id n FROM files WHERE file_id = ?', b)).toBeNull();
  });

  it.each([
    ['detached', (location: number) => void detachLocation(db, lib, location)],
    [
      'saved over',
      (location: number) =>
        moveLocation(db, location, createFile(db, lib), { hash: 'hd', size: 1 }),
    ],
  ])('refuses when a merged location was %s', (_, change) => {
    seedFile(db, { libraryId: lib, path: 'c.png', hash: 'hc', metadata: null });
    const moved = one('SELECT location_id n FROM locations WHERE file_id = ?', a);
    const snapshot = snapshotFiles(db, lib, [a, b]);
    mergeFiles(db, lib, [a, b]);
    change(moved);

    expect(() => restoreFiles(db, snapshot)).toThrow(ValidationError);
    expect(
      one(
        `SELECT COUNT(*) n FROM files f
         WHERE NOT EXISTS (SELECT 1 FROM locations l WHERE l.file_id = f.file_id)`,
      ),
    ).toBe(0);
  });

  it('leaves out a set that was deleted after the merge', () => {
    const kept = createSet(db, lib, [a, b]);
    const gone = createSet(db, lib, [a, b]);
    const snapshot = snapshotFiles(db, lib, [a, b]);
    mergeFiles(db, lib, [a, b]);
    deleteSet(db, lib, gone);

    restoreFiles(db, snapshot);
    expect(db.prepare('SELECT set_id, file_id FROM file_set_members').all()).toEqual([
      { set_id: kept, file_id: a },
      { set_id: kept, file_id: b },
    ]);
  });

  it('deletes a set that the undo leaves with no file', () => {
    const c = seedFile(db, { libraryId: lib, path: 'c.png', hash: 'hc', metadata: null });
    const snapshot = snapshotFiles(db, lib, [a, b]);
    const survivor = mergeFiles(db, lib, [a, b]);
    const later = createSet(db, lib, [survivor, c]);
    removeFromSet(db, lib, later, [c]);
    restoreFiles(db, snapshot);
    expect(one('SELECT COUNT(*) n FROM file_sets WHERE set_id = ?', later)).toBe(0);
  });

  it('does not add files to a new set that reuses the id of a deleted set', () => {
    const c = seedFile(db, { libraryId: lib, path: 'c.png', hash: 'hc', metadata: null });
    const d = seedFile(db, { libraryId: lib, path: 'd.png', hash: 'hd', metadata: null });
    const gone = createSet(db, lib, [a, b]);
    db.prepare("UPDATE file_sets SET created_at = '2000-01-01 00:00:00'").run();
    const snapshot = snapshotFiles(db, lib, [a, b]);
    mergeFiles(db, lib, [a, b]);
    deleteSet(db, lib, gone);
    expect(createSet(db, lib, [c, d])).toBe(gone);

    restoreFiles(db, snapshot);
    expect(one('SELECT COUNT(*) n FROM file_set_members WHERE file_id IN (?, ?)', a, b)).toBe(0);
  });

  it.each([
    ['deleted', false],
    ['deleted and whose id a new tag reuses', true],
  ])('leaves out a tag that was %s', (_, reuse) => {
    tagOps.tagFile(db, a, t1, lib);
    tagOps.tagFile(db, a, t2, lib);
    tagOps.createTextFileValue(db, a, t2, 'note', lib);
    tagOps.createRefFileValue(db, a, t1, t2, lib);
    setExemplar(db, t2, a, lib, { polarity: 'positive' }, null);
    db.prepare("UPDATE tags SET created_at = '2000-01-01T00:00:00.000Z'").run();
    const snapshot = snapshotFiles(db, lib, [a, b]);
    mergeFiles(db, lib, [a, b]);
    tagOps.deleteTag(db, t2, lib);
    if (reuse) expect(tagOps.createTag(db, { alias: 't3', libraryId: lib })).toBe(t2);

    restoreFiles(db, snapshot);
    expect(tagsOf(a)).toEqual([t1]);
    expect(one('SELECT COUNT(*) n FROM file_tag_values')).toBe(0);
    expect(one('SELECT COUNT(*) n FROM tag_exemplars')).toBe(0);
  });

  it.each([
    ['merged away', false],
    ['merged away and whose id a new file reuses', true],
  ])('leaves out the candidate of a third file that was %s', (_, reuse) => {
    const d = seedFile(db, { libraryId: lib, path: 'd.png', hash: 'hd', metadata: null });
    const c = seedFile(db, { libraryId: lib, path: 'c.png', hash: 'hc', metadata: null });
    addCandidate(db, lib, a, b, 1);
    addCandidate(db, lib, a, c, 2);
    const snapshot = snapshotFiles(db, lib, [a, b]);
    mergeFiles(db, lib, [a, b]);
    mergeFiles(db, lib, [d, c]);
    if (reuse) {
      expect(seedFile(db, { libraryId: lib, path: 'e.png', hash: 'he', metadata: null })).toBe(c);
    }

    restoreFiles(db, snapshot);
    expect(db.prepare('SELECT file_a, file_b FROM similar_candidates').all()).toEqual([
      { file_a: a, file_b: b },
    ]);
  });

  it('keeps the candidate of a third file that still exists', () => {
    const c = seedFile(db, { libraryId: lib, path: 'c.png', hash: 'hc', metadata: null });
    addCandidate(db, lib, a, c, 2);
    const snapshot = snapshotFiles(db, lib, [a, b]);
    mergeFiles(db, lib, [a, b]);

    restoreFiles(db, snapshot);
    expect(db.prepare('SELECT file_a, file_b FROM similar_candidates').all()).toEqual([
      { file_a: a, file_b: c },
    ]);
  });

  it('restores an exemplar without its author when that user was deleted', () => {
    db.prepare(
      `INSERT INTO users (id, username, password_hash, created_at, updated_at)
       VALUES ('u1', 'ann', 'x', '', '')`,
    ).run();
    setExemplar(db, t1, a, lib, { polarity: 'positive' }, 'u1');
    const snapshot = snapshotFiles(db, lib, [a, b]);
    mergeFiles(db, lib, [a, b]);
    db.prepare(`DELETE FROM users WHERE id = 'u1'`).run();

    restoreFiles(db, snapshot);
    expect(db.prepare('SELECT file_id, created_by FROM tag_exemplars').all()).toEqual([
      { file_id: a, created_by: null },
    ]);
  });

  it('throws when none of the files is left, or more than one', () => {
    const snapshot = snapshotFiles(db, lib, [a, b]);
    expect(() => restoreFiles(db, snapshot)).toThrow(ValidationError);
  });
});
