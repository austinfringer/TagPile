import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, runMigrations, type Db } from './index.ts';
import { migrations } from './migrations.ts';
import { createTestDb, createTestUser } from '../test/helpers.ts';
import { NotFoundError, ValidationError } from './errors.ts';
import * as fileOps from './file_operations.ts';
import * as libOps from './library_operations.ts';
import * as tagOps from './tagging_operations.ts';
import {
  getExemplar,
  getExemplarStates,
  listExemplars,
  removeExemplar,
  reorderExemplars,
  setExemplar,
} from './exemplar_operations.ts';

describe('0006_tag_exemplars migration', () => {
  const now = '2025-01-01T00:00:00.000Z';
  let db: Db;

  function insertExemplar(polarity = 'positive', createdBy: string | null = 'u1') {
    db.prepare(
      `INSERT INTO tag_exemplars (tag_id, file_id, polarity, created_by, created_at, updated_at)
       VALUES (1, 1, ?, ?, ?, ?)`,
    ).run(polarity, createdBy, now, now);
  }

  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db, migrations.slice(0, 5));
    db.prepare(
      `INSERT INTO libraries (library_id, name, root_path, created_at, updated_at)
       VALUES (1, 'Old library', '/tmp/tagpile-exemplar-upgrade', ?, ?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO users (id, username, password_hash, created_at, updated_at)
       VALUES ('u1', 'user', 'x', ?, ?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO tags (tag_id, library_id, created_at, updated_at) VALUES (1, 1, ?, ?)`,
    ).run(now, now);
    db.prepare(`INSERT INTO files (file_id, file_hash, size) VALUES (1, 'h1', 10)`).run();
    db.prepare(
      `INSERT INTO locations (file_id, library_id, path, last_seen, extension)
       VALUES (1, 1, 'a/x.png', 0, 'png')`,
    ).run();
  });

  afterEach(() => db.close());

  it('upgrades a database that has data and accepts a row', () => {
    expect(runMigrations(db)).toEqual(['0006_tag_exemplars', '0007_llm_job_type']);
    insertExemplar();
    expect(db.prepare('SELECT COUNT(*) AS n FROM tag_exemplars').get()).toEqual({ n: 1 });
  });

  it('rejects a bad polarity', () => {
    runMigrations(db);
    expect(() => insertExemplar('maybe')).toThrow();
  });

  it('rejects a second row for the same tag and file', () => {
    runMigrations(db);
    insertExemplar();
    expect(() => insertExemplar('negative')).toThrow();
  });

  it('deletes the row with the file', () => {
    runMigrations(db);
    insertExemplar();
    db.prepare('DELETE FROM files WHERE file_id = 1').run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM tag_exemplars').get()).toEqual({ n: 0 });
  });

  it('deletes the row with the tag', () => {
    runMigrations(db);
    insertExemplar();
    db.prepare('DELETE FROM tags WHERE tag_id = 1').run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM tag_exemplars').get()).toEqual({ n: 0 });
  });

  it('keeps the row and clears created_by when the user is deleted', () => {
    runMigrations(db);
    insertExemplar();
    db.prepare(`DELETE FROM users WHERE id = 'u1'`).run();
    expect(db.prepare('SELECT created_by FROM tag_exemplars').get()).toEqual({
      created_by: null,
    });
  });
});

describe('exemplar_operations', () => {
  let db: Db;
  let libA: number;
  let libB: number;
  let tagA: number;
  let tagA2: number;
  let tagB: number;
  let f1: number;
  let f2: number;
  let f3: number;
  let onlyB: number;
  let userId: string;

  beforeEach(() => {
    db = createTestDb();
    userId = createTestUser(db).id;
    libA = libOps.createLibrary(db, 'A', '/data/a');
    libB = libOps.createLibrary(db, 'B', '/data/b');
    tagA = tagOps.createTag(db, { alias: 'cat', libraryId: libA });
    tagA2 = tagOps.createTag(db, { alias: 'dog', libraryId: libA });
    tagB = tagOps.createTag(db, { alias: 'bird', libraryId: libB });
    const file = (hash: string, path: string, lib: number) => {
      const id = fileOps.createFile(db, hash, 10);
      fileOps.createLocation(db, path, lib, id);
      return id;
    };
    f1 = file('h1', 'one.png', libA);
    f2 = file('h2', 'two.png', libA);
    f3 = file('h3', 'three.png', libA);
    onlyB = file('h4', 'four.png', libB);
  });
  afterEach(() => db.close());

  it('creates rows with growing positions', () => {
    expect(setExemplar(db, tagA, f1, libA, { polarity: 'positive' }, userId)).toEqual({
      created: true,
    });
    setExemplar(db, tagA, f2, libA, { polarity: 'positive' }, userId);
    const list = listExemplars(db, tagA, libA);
    expect(list.map((e) => [e.fileId, e.position, e.description])).toEqual([
      [f1, 0, ''],
      [f2, 1, ''],
    ]);
    expect(list[0]!.file.name).toBe('one.png');
  });

  it('updates a row, keeping or changing the description', () => {
    setExemplar(db, tagA, f1, libA, { polarity: 'positive', description: 'a' }, userId);
    expect(setExemplar(db, tagA, f1, libA, { polarity: 'positive' }, userId)).toEqual({
      created: false,
    });
    expect(getExemplar(db, tagA, f1, libA)!.description).toBe('a');
    setExemplar(db, tagA, f1, libA, { polarity: 'positive', description: 'b' }, userId);
    expect(getExemplar(db, tagA, f1, libA)!.description).toBe('b');
  });

  it('moves a row to the end of the other gallery on a polarity change', () => {
    setExemplar(db, tagA, f1, libA, { polarity: 'positive' }, userId);
    setExemplar(db, tagA, f2, libA, { polarity: 'negative' }, userId);
    setExemplar(db, tagA, f1, libA, { polarity: 'negative' }, userId);
    const e = getExemplar(db, tagA, f1, libA)!;
    expect(e.polarity).toBe('negative');
    expect(e.position).toBe(1);
    expect(db.prepare('SELECT COUNT(*) AS n FROM tag_exemplars').get()).toEqual({ n: 2 });
  });

  it('rejects a tag or file of another library', () => {
    expect(() => setExemplar(db, tagB, f1, libA, { polarity: 'positive' }, userId)).toThrow(
      NotFoundError,
    );
    expect(() => setExemplar(db, tagA, onlyB, libA, { polarity: 'positive' }, userId)).toThrow(
      NotFoundError,
    );
  });

  it('rejects bad input', () => {
    expect(() =>
      setExemplar(db, tagA, f1, libA, { polarity: 'maybe' as 'positive' }, userId),
    ).toThrow(ValidationError);
    expect(() =>
      setExemplar(
        db,
        tagA,
        f1,
        libA,
        { polarity: 'positive', description: 'x'.repeat(10_001) },
        userId,
      ),
    ).toThrow(ValidationError);
  });

  it('lists positive first, then by position', () => {
    setExemplar(db, tagA, f1, libA, { polarity: 'negative' }, userId);
    setExemplar(db, tagA, f2, libA, { polarity: 'positive' }, userId);
    setExemplar(db, tagA, f3, libA, { polarity: 'positive' }, userId);
    expect(listExemplars(db, tagA, libA).map((e) => e.fileId)).toEqual([f2, f3, f1]);
  });

  it('leaves out a file with no location in the library', () => {
    setExemplar(db, tagA, f1, libA, { polarity: 'positive' }, userId);
    db.prepare('DELETE FROM locations WHERE file_id = ? AND library_id = ?').run(f1, libA);
    expect(listExemplars(db, tagA, libA)).toEqual([]);
    expect(getExemplar(db, tagA, f1, libA)).toBeNull();
  });

  it('removes a row once', () => {
    setExemplar(db, tagA, f1, libA, { polarity: 'positive' }, userId);
    removeExemplar(db, tagA, f1, libA);
    expect(() => removeExemplar(db, tagA, f1, libA)).toThrow(NotFoundError);
  });

  it('reorders a gallery', () => {
    for (const f of [f1, f2, f3]) setExemplar(db, tagA, f, libA, { polarity: 'positive' }, userId);
    reorderExemplars(db, tagA, libA, 'positive', [f3, f1]);
    expect(listExemplars(db, tagA, libA).map((e) => e.fileId)).toEqual([f3, f1, f2]);
    expect(() => reorderExemplars(db, tagA, libA, 'positive', [999])).toThrow(ValidationError);
    expect(() => reorderExemplars(db, tagA, libA, 'positive', [f1, f1])).toThrow(ValidationError);
    expect(() => reorderExemplars(db, tagA, libA, 'negative', [f1])).toThrow(ValidationError);
  });

  it('returns states for the tags of the library only', () => {
    setExemplar(db, tagA, f1, libA, { polarity: 'positive' }, userId);
    setExemplar(db, tagA2, f1, libA, { polarity: 'negative' }, userId);
    setExemplar(db, tagB, onlyB, libB, { polarity: 'positive' }, userId);
    const states = getExemplarStates(db, [f1, f2, onlyB], libA);
    expect(states.get(f1)).toEqual(
      new Map([
        [tagA, 'positive'],
        [tagA2, 'negative'],
      ]),
    );
    expect(states.has(f2)).toBe(false);
    expect(states.has(onlyB)).toBe(false);
    expect(getExemplarStates(db, [], libA).size).toBe(0);
  });

  it('returns null for a file that is not an exemplar', () => {
    expect(getExemplar(db, tagA, f1, libA)).toBeNull();
  });
});
