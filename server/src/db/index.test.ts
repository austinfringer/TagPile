import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, optimizeDatabase, runMigrations, type Db } from './index.ts';
import { migrations } from './migrations.ts';

describe('optimizeDatabase', () => {
  let db: Db;
  afterEach(() => db?.close());

  it('writes planner statistics for tables that have none', () => {
    db = openDatabase(':memory:');
    db.exec('CREATE TABLE t (a INTEGER, b INTEGER); CREATE INDEX idx_t_a ON t (a);');
    const insert = db.prepare('INSERT INTO t (a, b) VALUES (?, ?)');
    for (let i = 0; i < 200; i++) insert.run(i % 10, i);
    optimizeDatabase(db, { allTables: true });
    const stats = db.prepare(`SELECT idx FROM sqlite_stat1 WHERE tbl = 't'`).all();
    expect(stats).toEqual([{ idx: 'idx_t_a' }]);
  });

  it('has an index that finds the values of one tag on one file', () => {
    db = openDatabase(':memory:');
    runMigrations(db);
    const plan = db
      .prepare('EXPLAIN QUERY PLAN SELECT 1 FROM file_tag_values WHERE file_id = ? AND tag_id = ?')
      .all(1, 1) as { detail: string }[];
    expect(plan[0]!.detail).toContain('idx_ftv_file_tag (file_id=? AND tag_id=?)');
  });
});

describe('runMigrations', () => {
  let db: Db;
  afterEach(() => db?.close());

  it('applies all migrations on a fresh database', () => {
    db = openDatabase(':memory:');
    expect(runMigrations(db)).toEqual(migrations.map((m) => m.name));
  });

  it('is idempotent', () => {
    db = openDatabase(':memory:');
    runMigrations(db);
    expect(runMigrations(db)).toEqual([]);
  });

  it('only applies migrations that are not yet recorded', () => {
    db = openDatabase(':memory:');
    runMigrations(db, [{ name: 'a', sql: 'CREATE TABLE a (id INTEGER)' }]);
    const applied = runMigrations(db, [
      { name: 'a', sql: 'CREATE TABLE a (id INTEGER)' },
      { name: 'b', sql: 'CREATE TABLE b (id INTEGER)' },
    ]);
    expect(applied).toEqual(['b']);
  });

  it('rolls back a failing migration without recording it', () => {
    db = openDatabase(':memory:');
    expect(() => runMigrations(db, [{ name: 'bad', sql: 'THIS IS NOT SQL' }])).toThrow();
    const rows = db.prepare('SELECT name FROM _migrations').all();
    expect(rows).toEqual([]);
  });
});

describe('migration 0008_similar_images', () => {
  let db: Db;
  afterEach(() => db?.close());

  function seedLibraryAndFiles(d: Db): { libraryId: number; fileIds: number[] } {
    const libraryId = Number(
      d
        .prepare(
          `INSERT INTO libraries (name, root_path, created_at, updated_at) VALUES ('lib', '/photos', 'now', 'now')`,
        )
        .run().lastInsertRowid,
    );
    const insertFile = d.prepare('INSERT INTO files (file_hash, size) VALUES (?, 100)');
    const fileIds = ['a', 'b', 'c'].map((h) => Number(insertFile.run(h).lastInsertRowid));
    return { libraryId, fileIds };
  }

  function tableNames(d: Db): string[] {
    return (
      d.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]
    ).map((r) => r.name);
  }

  function indexNames(d: Db): string[] {
    return (
      d.prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`).all() as { name: string }[]
    ).map((r) => r.name);
  }

  it('creates the three tables and the two indexes on a new database', () => {
    db = openDatabase(':memory:');
    runMigrations(db);
    const tables = tableNames(db);
    expect(tables).toEqual(
      expect.arrayContaining(['image_fingerprints', 'file_merges', 'similar_candidates']),
    );
    const indexes = indexNames(db);
    expect(indexes).toEqual(
      expect.arrayContaining(['idx_file_merges_primary', 'idx_similar_candidates_b']),
    );
  });

  it('keeps existing data when it migrates a database made by 0001 to 0007', () => {
    db = openDatabase(':memory:');
    runMigrations(db, migrations.slice(0, 7));
    const { libraryId, fileIds } = seedLibraryAndFiles(db);
    const [fileA, fileB] = fileIds as [number, number];
    db.prepare(
      `INSERT INTO locations (file_id, library_id, path, last_seen) VALUES (?, ?, 'a.png', 1)`,
    ).run(fileA, libraryId);
    db.prepare(
      `INSERT INTO locations (file_id, library_id, path, last_seen) VALUES (?, ?, 'b.png', 1)`,
    ).run(fileB, libraryId);
    db.prepare(
      `INSERT INTO tags (library_id, created_at, updated_at) VALUES (?, 'now', 'now')`,
    ).run(libraryId);
    const before = {
      files: db.prepare('SELECT * FROM files ORDER BY file_id').all(),
      locations: db.prepare('SELECT * FROM locations ORDER BY location_id').all(),
      tags: db.prepare('SELECT * FROM tags ORDER BY tag_id').all(),
    };

    expect(runMigrations(db)).toEqual(['0008_similar_images']);

    expect(db.prepare('SELECT * FROM files ORDER BY file_id').all()).toEqual(before.files);
    expect(db.prepare('SELECT * FROM locations ORDER BY location_id').all()).toEqual(
      before.locations,
    );
    expect(db.prepare('SELECT * FROM tags ORDER BY tag_id').all()).toEqual(before.tags);
    expect(tableNames(db)).toContain('similar_candidates');
  });

  it('removes the fingerprint, member merge, and candidate rows when a file is deleted', () => {
    db = openDatabase(':memory:');
    runMigrations(db);
    const { libraryId, fileIds } = seedLibraryAndFiles(db);
    const [primary, member, other] = fileIds as [number, number, number];
    db.prepare(
      `INSERT INTO image_fingerprints (file_id, algo, phash_hi, phash_lo, width, height) VALUES (?, 1, 1, 2, 300, 200)`,
    ).run(member);
    db.prepare(
      `INSERT INTO file_merges (library_id, file_id, primary_file_id, distance, merged_at) VALUES (?, ?, ?, 3, 'now')`,
    ).run(libraryId, member, primary);
    db.prepare(
      `INSERT INTO similar_candidates (library_id, file_a, file_b, distance, status, created_at) VALUES (?, ?, ?, 4, 'pending', 'now')`,
    ).run(libraryId, primary, member);
    db.prepare(
      `INSERT INTO similar_candidates (library_id, file_a, file_b, distance, status, created_at) VALUES (?, ?, ?, 5, 'rejected', 'now')`,
    ).run(libraryId, member, other);

    db.prepare('DELETE FROM files WHERE file_id = ?').run(member);

    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    expect(count('SELECT COUNT(*) AS n FROM image_fingerprints')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM file_merges')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM similar_candidates')).toBe(0);
  });

  it('rejects a candidate whose file_a is not lower than file_b', () => {
    db = openDatabase(':memory:');
    runMigrations(db);
    const { libraryId, fileIds } = seedLibraryAndFiles(db);
    const [low, high] = fileIds as [number, number];
    const insert = db.prepare(
      `INSERT INTO similar_candidates (library_id, file_a, file_b, distance, status, created_at) VALUES (?, ?, ?, 2, 'pending', 'now')`,
    );
    expect(() => insert.run(libraryId, high, low)).toThrow(/CHECK constraint/);
    expect(() => insert.run(libraryId, low, low)).toThrow(/CHECK constraint/);
    expect(() => insert.run(libraryId, low, high)).not.toThrow();
  });
});
