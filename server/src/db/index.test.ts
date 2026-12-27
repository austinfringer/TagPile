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

describe('migrations 0008_file_groups and 0009_drop_legacy', () => {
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
    const insertFile = d.prepare('INSERT INTO files (library_id) VALUES (?)');
    const fileIds = [1, 2, 3].map(() => Number(insertFile.run(libraryId).lastInsertRowid));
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

  it('creates similar_candidates and drops the legacy tables on a new database', () => {
    db = openDatabase(':memory:');
    runMigrations(db);
    const tables = tableNames(db);
    expect(tables).toContain('similar_candidates');
    expect(tables).not.toContain('image_fingerprints');
    expect(tables).not.toContain('file_merges');
    expect(indexNames(db)).toContain('idx_similar_candidates_b');
    expect(indexNames(db)).not.toContain('idx_file_merges_primary');
  });

  it('has the final columns and indexes on a new database', () => {
    db = openDatabase(':memory:');
    runMigrations(db);
    expectFinalSchema(db);
  });

  function expectFinalSchema(d: Db) {
    const columns = (table: string) =>
      (d.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);
    expect(columns('files')).toEqual([
      'file_id',
      'library_id',
      'cover_location_id',
      'sort_size',
      'sort_created_at',
      'sort_modified_at',
    ]);
    expect(columns('locations')).toEqual([
      'location_id',
      'file_id',
      'library_id',
      'path',
      'content_hash',
      'size',
      'last_seen',
      'missing',
      'extension',
      'type',
      'created_at',
      'modified_at',
      'phash_algo',
      'phash_hi',
      'phash_lo',
      'width',
      'height',
    ]);
    expect(indexNames(d)).toEqual(
      expect.arrayContaining([
        'idx_files_library',
        'idx_locations_file_filter',
        'idx_locations_folder',
        'idx_locations_library_file',
        'idx_locations_content',
      ]),
    );
    expect(tableNames(d)).not.toContain('file_merges');
    expect(tableNames(d)).not.toContain('image_fingerprints');
  }

  function seedOldSchema(d: Db) {
    const run = (sql: string, ...args: unknown[]) => d.prepare(sql).run(...args);
    run(
      `INSERT INTO libraries (name, root_path, created_at, updated_at) VALUES ('one', '/one', 'n', 'n')`,
    );
    run(
      `INSERT INTO libraries (name, root_path, created_at, updated_at) VALUES ('two', '/two', 'n', 'n')`,
    );
    run(`INSERT INTO files (file_hash, size) VALUES ('shared', 10)`);
    run(`INSERT INTO files (file_hash, size) VALUES ('only-one', 20)`);
    run(`INSERT INTO files (file_hash, size) VALUES ('only-two', 30)`);
    run(`INSERT INTO files (file_hash, size) VALUES ('nowhere', 40)`);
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
    expect(all('SELECT file_id, library_id FROM files ORDER BY file_id')).toEqual([
      { file_id: 1, library_id: 1 },
      { file_id: 2, library_id: 1 },
      { file_id: 3, library_id: 2 },
      { file_id: 5, library_id: 2 },
    ]);
    expect(
      all(
        'SELECT location_id, file_id, library_id, content_hash, size FROM locations ORDER BY location_id',
      ),
    ).toEqual([
      {
        location_id: 1,
        file_id: 1,
        library_id: 1,
        content_hash: 'shared',
        size: 10,
      },
      {
        location_id: 2,
        file_id: 5,
        library_id: 2,
        content_hash: 'shared',
        size: 10,
      },
      {
        location_id: 3,
        file_id: 2,
        library_id: 1,
        content_hash: 'only-one',
        size: 20,
      },
      {
        location_id: 4,
        file_id: 3,
        library_id: 2,
        content_hash: 'only-two',
        size: 30,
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
    expectFinalSchema(db);
    expect(tableNames(db)).toContain('similar_candidates');
  });

  it('keeps the data through 0008 and then 0009', () => {
    db = openDatabase(':memory:');
    runMigrations(db, migrations.slice(0, 7));
    seedOldSchema(db);

    expect(runMigrations(db, migrations.slice(0, 8))).toEqual(['0008_file_groups']);
    expectUpgraded(db);
    expect(tableNames(db)).toEqual(expect.arrayContaining(['image_fingerprints', 'file_merges']));
    const legacy = (db.pragma('table_info(files)') as { name: string }[]).map((c) => c.name);
    expect(legacy).toEqual(expect.arrayContaining(['file_hash', 'size']));

    expect(runMigrations(db)).toEqual(namesFrom('0009_drop_legacy'));
    expectUpgraded(db);
    expectFinalSchema(db);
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

    expect(runMigrations(db)).toEqual(namesFrom('0008_file_groups'));

    expectUpgraded(db);
    expectFinalSchema(db);
  });

  it('removes the candidate rows when a file is deleted', () => {
    db = openDatabase(':memory:');
    runMigrations(db);
    const { libraryId, fileIds } = seedLibraryAndFiles(db);
    const [primary, member, other] = fileIds as [number, number, number];
    db.prepare(
      `INSERT INTO similar_candidates (library_id, file_a, file_b, distance, status, created_at) VALUES (?, ?, ?, 4, 'pending', 'now')`,
    ).run(libraryId, primary, member);
    db.prepare(
      `INSERT INTO similar_candidates (library_id, file_a, file_b, distance, status, created_at) VALUES (?, ?, ?, 5, 'rejected', 'now')`,
    ).run(libraryId, member, other);

    db.prepare('DELETE FROM files WHERE file_id = ?').run(member);

    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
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

describe('migration 0011_file_sort_keys', () => {
  let db: Db;
  afterEach(() => db?.close());

  const keys = (fileId: number) =>
    db
      .prepare('SELECT sort_size, sort_created_at, sort_modified_at FROM files WHERE file_id = ?')
      .raw()
      .get(fileId);

  it('fills the keys of existing files and keeps them in step with the locations', () => {
    db = openDatabase(':memory:');
    const index = migrations.findIndex((m) => m.name === '0011_file_sort_keys');
    runMigrations(db, migrations.slice(0, index));
    db.exec(`
      INSERT INTO libraries (library_id, name, root_path, created_at, updated_at)
        VALUES (1, 'one', '/one', 'n', 'n');
      INSERT INTO files (file_id, library_id) VALUES (1, 1), (2, 1), (3, 1);
      INSERT INTO locations
        (location_id, file_id, library_id, path, content_hash, size, last_seen, created_at, modified_at)
        VALUES (1, 1, 1, 'a', 'a', 10, 0, 100, 300), (2, 1, 1, 'b', 'b', 20, 0, 200, 200),
               (3, 2, 1, 'c', 'c', 5, 0, NULL, NULL);
    `);
    expect(runMigrations(db)).toEqual(namesFrom('0011_file_sort_keys'));
    expect(keys(1)).toEqual([20, 100, 200]);
    expect(keys(2)).toEqual([5, null, null]);
    expect(keys(3)).toEqual([null, null, null]);

    db.exec('UPDATE locations SET file_id = 2 WHERE location_id = 2');
    expect(keys(1)).toEqual([10, 100, 300]);
    expect(keys(2)).toEqual([20, 200, 200]);

    db.exec(
      'UPDATE locations SET size = 7, created_at = NULL, modified_at = 9 WHERE location_id = 2',
    );
    expect(keys(2)).toEqual([7, null, 9]);

    db.exec('DELETE FROM locations WHERE location_id = 2');
    expect(keys(2)).toEqual([5, null, null]);

    db.exec('DELETE FROM files WHERE file_id = 1');
    expect(db.prepare('SELECT COUNT(*) FROM locations').pluck().get()).toBe(1);
  });
});
