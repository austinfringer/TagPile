import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, optimizeDatabase, runMigrations, type Db } from './index.ts';
import { namesFrom } from '../test/helpers.ts';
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

  it('runs a disableForeignKeys migration with foreign keys off, then turns them on', () => {
    db = openDatabase(':memory:');
    runMigrations(db, [
      {
        name: 'rebuild',
        disableForeignKeys: true,
        sql: `
          CREATE TABLE parent (id INTEGER PRIMARY KEY);
          CREATE TABLE child (id INTEGER PRIMARY KEY, p INTEGER REFERENCES parent (id) ON DELETE CASCADE);
          INSERT INTO parent (id) VALUES (1);
          INSERT INTO child (id, p) VALUES (1, 1);
          CREATE TABLE parent_new (id INTEGER PRIMARY KEY, extra TEXT);
          INSERT INTO parent_new (id) SELECT id FROM parent;
          DROP TABLE parent;
          ALTER TABLE parent_new RENAME TO parent;
        `,
      },
    ]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM child').get()).toEqual({ n: 1 });
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('rolls back a disableForeignKeys migration that leaves a broken reference', () => {
    db = openDatabase(':memory:');
    runMigrations(db, [
      {
        name: 'base',
        sql: `CREATE TABLE parent (id INTEGER PRIMARY KEY);
              CREATE TABLE child (id INTEGER PRIMARY KEY, p INTEGER REFERENCES parent (id));`,
      },
    ]);
    expect(() =>
      runMigrations(db, [
        { name: 'base', sql: '' },
        { name: 'bad', disableForeignKeys: true, sql: `INSERT INTO child (id, p) VALUES (1, 99);` },
      ]),
    ).toThrow(/foreign key/);
    expect(db.prepare('SELECT COUNT(*) AS n FROM child').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT name FROM _migrations').all()).toEqual([{ name: 'base' }]);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });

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

describe('migration 0008_file_groups', () => {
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
    const insertFile = d.prepare(
      'INSERT INTO files (library_id, file_hash, size) VALUES (?, ?, 100)',
    );
    const fileIds = ['a', 'b', 'c'].map((h) =>
      Number(insertFile.run(libraryId, h).lastInsertRowid),
    );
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

  it('has the new columns, and file_hash is not unique, on a new database', () => {
    db = openDatabase(':memory:');
    runMigrations(db);
    const columns = (table: string) =>
      (db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);
    expect(columns('files')).toEqual(
      expect.arrayContaining(['library_id', 'cover_location_id', 'file_hash', 'size']),
    );
    expect(columns('locations')).toEqual(
      expect.arrayContaining(['content_hash', 'size', 'phash_algo', 'phash_hi', 'phash_lo']),
    );
    expect(columns('locations')).toEqual(expect.arrayContaining(['width', 'height']));
    expect(indexNames(db)).toEqual(
      expect.arrayContaining(['idx_files_library', 'idx_locations_content']),
    );
    const { fileIds } = seedLibraryAndFiles(db);
    db.prepare(`UPDATE files SET file_hash = 'a' WHERE file_id = ?`).run(fileIds[1]);
    expect(
      (db.prepare('SELECT COUNT(*) AS n FROM files WHERE file_hash = ?').get('a') as { n: number })
        .n,
    ).toBe(2);
  });

  function seedOldSchema(d: Db) {
    const run = (sql: string, ...args: unknown[]) => d.prepare(sql).run(...args);
    run(
      `INSERT INTO libraries (name, root_path, created_at, updated_at) VALUES ('one', '/one', 'n', 'n')`,
    );
    run(
      `INSERT INTO libraries (name, root_path, created_at, updated_at) VALUES ('two', '/two', 'n', 'n')`,
    );
    run(`INSERT INTO files (file_hash, size) VALUES ('shared', 10)`); //1
    run(`INSERT INTO files (file_hash, size) VALUES ('only-one', 20)`); //2
    run(`INSERT INTO files (file_hash, size) VALUES ('only-two', 30)`); //3
    run(`INSERT INTO files (file_hash, size) VALUES ('nowhere', 40)`); //4, no location
    const loc = `INSERT INTO locations (file_id, library_id, path, last_seen, extension, type, previous_file_id)
                 VALUES (?, ?, ?, 1, 'png', 'image', ?)`;
    run(loc, 1, 1, 'a.png', 2);
    run(loc, 1, 2, 'b.png', null);
    run(loc, 2, 1, 'c.png', null);
    run(loc, 3, 2, 'd.png', null);
    for (const lib of [1, 2, 1]) {
      run(
        `INSERT INTO tags (library_id, file_count, created_at, updated_at) VALUES (?, 99, 'n', 'n')`,
        lib,
      );
    }
    //tag 1 and 3 belong to library 1; tag 2 to library 2
    const rel = `INSERT INTO file_tag_relationships (file_id, tag_id) VALUES (?, ?)`;
    for (const [f, t] of [
      [1, 1],
      [1, 2],
      [2, 1],
      [3, 2],
      [1, 3],
      [3, 1],
    ] as const)
      run(rel, f, t);
    //value on (file 1, tag 1) that refers to tag 3
    run(`INSERT INTO file_tag_values (value_id, file_id, tag_id, kind) VALUES (1, 1, 1, 'tag')`);
    run(`INSERT INTO file_tag_value_tag (value_id, file_id, ref_tag_id) VALUES (1, 1, 3)`);
    run(`INSERT INTO file_tag_values (value_id, file_id, tag_id, kind) VALUES (2, 3, 1, 'text')`);
    run(`INSERT INTO file_tag_value_text (value_id, text_value) VALUES (2, 'gone')`);
    const ex = `INSERT INTO tag_exemplars (tag_id, file_id, polarity, created_at, updated_at) VALUES (?, ?, 'positive', 'n', 'n')`;
    run(ex, 1, 1);
    run(ex, 2, 1);
    const pin = `INSERT INTO folder_previews (library_id, path, file_id, created_at) VALUES (?, '', 1, 'n')`;
    run(pin, 1);
    run(pin, 2);
  }

  function expectUpgraded(d: Db) {
    const all = (sql: string) => d.prepare(sql).all();
    expect(d.pragma('foreign_key_check')).toEqual([]);
    expect(d.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(all('SELECT file_id, library_id, file_hash, size FROM files ORDER BY file_id')).toEqual([
      { file_id: 1, library_id: 1, file_hash: 'shared', size: 10 },
      { file_id: 2, library_id: 1, file_hash: 'only-one', size: 20 },
      { file_id: 3, library_id: 2, file_hash: 'only-two', size: 30 },
      { file_id: 5, library_id: 2, file_hash: 'shared', size: 10 },
    ]);
    expect(
      all(
        'SELECT location_id, file_id, library_id, content_hash, size, previous_file_id FROM locations ORDER BY location_id',
      ),
    ).toEqual([
      {
        location_id: 1,
        file_id: 1,
        library_id: 1,
        content_hash: 'shared',
        size: 10,
        previous_file_id: null,
      },
      {
        location_id: 2,
        file_id: 5,
        library_id: 2,
        content_hash: 'shared',
        size: 10,
        previous_file_id: null,
      },
      {
        location_id: 3,
        file_id: 2,
        library_id: 1,
        content_hash: 'only-one',
        size: 20,
        previous_file_id: null,
      },
      {
        location_id: 4,
        file_id: 3,
        library_id: 2,
        content_hash: 'only-two',
        size: 30,
        previous_file_id: null,
      },
    ]);
    expect(
      all('SELECT file_id, tag_id FROM file_tag_relationships ORDER BY file_id, tag_id'),
    ).toEqual([
      { file_id: 1, tag_id: 1 },
      { file_id: 1, tag_id: 3 },
      { file_id: 2, tag_id: 1 },
      { file_id: 3, tag_id: 2 },
      { file_id: 5, tag_id: 2 },
    ]);
    expect(all('SELECT value_id, file_id, tag_id FROM file_tag_values')).toEqual([
      { value_id: 1, file_id: 1, tag_id: 1 },
    ]);
    expect(all('SELECT value_id, file_id, ref_tag_id FROM file_tag_value_tag')).toEqual([
      { value_id: 1, file_id: 1, ref_tag_id: 3 },
    ]);
    expect(all('SELECT * FROM file_tag_value_text')).toEqual([]);
    expect(all('SELECT tag_id, file_id FROM tag_exemplars ORDER BY tag_id')).toEqual([
      { tag_id: 1, file_id: 1 },
      { tag_id: 2, file_id: 5 },
    ]);
    expect(all('SELECT library_id, file_id FROM folder_previews ORDER BY library_id')).toEqual([
      { library_id: 1, file_id: 1 },
      { library_id: 2, file_id: 5 },
    ]);
    expect(all('SELECT tag_id, file_count FROM tags ORDER BY tag_id')).toEqual([
      { tag_id: 1, file_count: 2 },
      { tag_id: 2, file_count: 2 },
      { tag_id: 3, file_count: 1 },
    ]);
  }

  it('splits a file with locations in two libraries when it migrates from 0007', () => {
    db = openDatabase(':memory:');
    runMigrations(db, migrations.slice(0, 7));
    seedOldSchema(db);

    expect(runMigrations(db)).toEqual(namesFrom('0008_file_groups'));

    expectUpgraded(db);
    expect(tableNames(db)).toEqual(
      expect.arrayContaining(['image_fingerprints', 'file_merges', 'similar_candidates']),
    );
  });

  it('migrates a database that has the old 0008_similar_images', () => {
    db = openDatabase(':memory:');
    runMigrations(db, migrations.slice(0, 7));
    db.exec(`
      CREATE TABLE image_fingerprints (
        file_id INTEGER PRIMARY KEY REFERENCES files (file_id) ON DELETE CASCADE,
        algo INTEGER NOT NULL, phash_hi INTEGER NOT NULL, phash_lo INTEGER NOT NULL,
        width INTEGER NOT NULL, height INTEGER NOT NULL
      );
      CREATE TABLE file_merges (
        library_id INTEGER NOT NULL REFERENCES libraries (library_id) ON DELETE CASCADE,
        file_id INTEGER NOT NULL REFERENCES files (file_id) ON DELETE CASCADE,
        primary_file_id INTEGER NOT NULL REFERENCES files (file_id),
        distance INTEGER, merged_by TEXT, merged_at TEXT NOT NULL,
        PRIMARY KEY (library_id, file_id)
      );
      CREATE TABLE similar_candidates (
        library_id INTEGER NOT NULL, file_a INTEGER NOT NULL REFERENCES files (file_id) ON DELETE CASCADE,
        file_b INTEGER NOT NULL REFERENCES files (file_id) ON DELETE CASCADE,
        distance INTEGER NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
        PRIMARY KEY (library_id, file_a, file_b)
      );
      INSERT INTO _migrations (name) VALUES ('0008_similar_images');
    `);
    seedOldSchema(db);
    db.prepare(
      `INSERT INTO image_fingerprints (file_id, algo, phash_hi, phash_lo, width, height) VALUES (1, 1, 1, 1, 9, 9)`,
    ).run();
    db.prepare(
      `INSERT INTO file_merges (library_id, file_id, primary_file_id, merged_at) VALUES (1, 2, 1, 'n')`,
    ).run();

    expect(runMigrations(db)).toEqual(['0008_file_groups']);

    expectUpgraded(db);
    expect(db.prepare('SELECT COUNT(*) AS n FROM file_merges').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM image_fingerprints').get()).toEqual({ n: 0 });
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
