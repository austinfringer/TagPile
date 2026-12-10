import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Path from 'node:path';
import type { Db } from '../db/index.ts';
import { createTestDb } from '../test/helpers.ts';
import { createLibrary } from '../db/library_operations.ts';
import { fakeFs, SymLink } from '../test/fakeFs.ts';
import {
  MAX_SELECTED_FILES,
  normalizeDirectory,
  parseSelection,
  SelectionWalker,
  type JobSelection,
  type SelectionEntry,
  type SelectionSupport,
} from './selection.ts';

const ROOT = '/library';
const fullSupport: SelectionSupport = { directories: true, files: true, source: 'database' };
const diskSupport: SelectionSupport = { directories: true, files: true, source: 'disk' };

function drain(walker: SelectionWalker): SelectionEntry[] {
  const entries: SelectionEntry[] = [];
  for (let steps = 0; steps < 1000; steps++) {
    const { entry, done } = walker.step();
    if (entry) entries.push(entry);
    if (done) return entries;
  }
  throw new Error('walker did not terminate');
}

describe('normalizeDirectory', () => {
  it.each([
    ['', '.'],
    ['.', '.'],
    ['a/', 'a'],
    ['a//', 'a'],
    ['./a', 'a'],
  ])('normalizes %j to %j', (input, expected) => {
    expect(normalizeDirectory(input)).toBe(expected);
  });
});

describe('parseSelection', () => {
  it('uses the whole library for empty legacy options', () => {
    expect(parseSelection({}, fullSupport, 'X')).toEqual({
      directories: ['.'],
      fileIds: [],
      ignorePaths: [],
      query: null,
    });
  });

  it('converts legacy subpath and ignorePaths options', () => {
    expect(parseSelection({ subpath: 'a/', ignorePaths: ['*.tmp'] }, fullSupport, 'X')).toEqual({
      directories: ['a'],
      fileIds: [],
      ignorePaths: ['*.tmp'],
      query: null,
    });
  });

  it('rejects selection combined with legacy keys', () => {
    const selection = { directories: ['a'] };
    expect(() => parseSelection({ selection, subpath: 'a' }, fullSupport, 'X')).toThrow(
      'selection cannot be combined with subpath or ignorePaths',
    );
    expect(() => parseSelection({ selection, ignorePaths: [] }, fullSupport, 'X')).toThrow(
      'selection cannot be combined with subpath or ignorePaths',
    );
  });

  it('keeps the legacy validation messages', () => {
    expect(() => parseSelection({ subpath: '../x' }, fullSupport, 'X')).toThrow(
      'subpath must be a relative path inside the library root',
    );
    expect(() => parseSelection({ ignorePaths: [null] }, fullSupport, 'X')).toThrow(
      'ignorePaths must be an array of strings',
    );
  });

  it.each([{ directories: ['../x'] }, { directories: ['/abs'] }])(
    'rejects unsafe directory $directories',
    ({ directories }) => {
      expect(() => parseSelection({ selection: { directories } }, fullSupport, 'X')).toThrow(
        'selection.directories must be relative paths inside the library root',
      );
    },
  );

  it.each([{ fileIds: [0] }, { fileIds: [-1] }, { fileIds: [1.5] }, { fileIds: ['1'] }])(
    'rejects bad fileIds $fileIds',
    ({ fileIds }) => {
      expect(() => parseSelection({ selection: { fileIds } }, fullSupport, 'X')).toThrow(
        'selection.fileIds must be positive integers',
      );
    },
  );

  it('rejects malformed selection fields', () => {
    expect(() => parseSelection({ selection: null }, fullSupport, 'X')).toThrow(
      'selection must be an object',
    );
    expect(() => parseSelection({ selection: { directories: 'a' } }, fullSupport, 'X')).toThrow(
      'selection.directories must be relative paths inside the library root',
    );
    expect(() =>
      parseSelection({ selection: { fileIds: {}, directories: ['a'] } }, fullSupport, 'X'),
    ).toThrow('selection.fileIds must be positive integers');
    expect(() =>
      parseSelection({ selection: { ignorePaths: 'x', directories: ['a'] } }, fullSupport, 'X'),
    ).toThrow('selection.ignorePaths must be an array of strings');
  });

  it('removes duplicate directories and file IDs in first-seen order', () => {
    expect(
      parseSelection(
        { selection: { directories: ['a', 'a/'], fileIds: [3, 3, 4] } },
        fullSupport,
        'X',
      ),
    ).toEqual({ directories: ['a'], fileIds: [3, 4], ignorePaths: [], query: null });
  });

  it('trims ignore patterns and drops empty ones', () => {
    expect(
      parseSelection(
        { selection: { directories: ['a'], ignorePaths: [' *.tmp ', ' ', 'cache'] } },
        fullSupport,
        'X',
      ).ignorePaths,
    ).toEqual(['*.tmp', 'cache']);
  });

  it('rejects an empty selection', () => {
    expect(() => parseSelection({ selection: {} }, fullSupport, 'X')).toThrow('selection is empty');
    expect(() =>
      parseSelection({ selection: { directories: [], fileIds: [] } }, fullSupport, 'X'),
    ).toThrow('selection is empty');
  });

  it('enforces directory selection support', () => {
    expect(() =>
      parseSelection(
        { selection: { directories: ['a'] } },
        { directories: false, files: true, source: 'database' },
        'X',
      ),
    ).toThrow('X does not support directory selections');
  });

  it('enforces file selection support', () => {
    expect(() =>
      parseSelection(
        { selection: { fileIds: [1] } },
        { directories: true, files: false, source: 'database' },
        'X',
      ),
    ).toThrow('X does not support file selections');
  });

  it('reads a trimmed query for a database selection with directories', () => {
    const parse = (query: unknown) =>
      parseSelection({ selection: { directories: ['a'], query } }, fullSupport, 'X').query;
    expect(parse('  cat  ')).toBe('cat');
    expect(parse('   ')).toBeNull();
    expect(parse(null)).toBeNull();
    expect(() => parse(5)).toThrow('selection.query must be a string');
    expect(() => parse('(cat')).toThrow(/^selection\.query: /);
    expect(() => parse('group_by:artist')).toThrow('group_by is not supported in a selection');
  });

  it('ignores a query when the selection has no directories', () => {
    expect(
      parseSelection({ selection: { fileIds: [1], query: 'cat' } }, diskSupport, 'X').query,
    ).toBeNull();
  });

  it('rejects a query for a job that reads the disk', () => {
    expect(() =>
      parseSelection({ selection: { directories: ['a'], query: 'cat' } }, diskSupport, 'X'),
    ).toThrow('X does not support a query');
  });

  it('limits the number of selected files', () => {
    const fileIds = Array.from({ length: MAX_SELECTED_FILES + 1 }, (_, index) => index + 1);
    expect(() => parseSelection({ selection: { fileIds } }, fullSupport, 'X')).toThrow(
      `selection may hold at most ${MAX_SELECTED_FILES} files`,
    );
  });
});

describe('SelectionWalker', () => {
  let db: Db;
  let libraryId: number;

  beforeEach(() => {
    db = createTestDb();
    libraryId = createLibrary(db, 'lib', ROOT);
  });

  afterEach(() => {
    db.close();
    vi.restoreAllMocks();
  });

  function walker(selection: Omit<JobSelection, 'query'>, fs = fakeFs({})): SelectionWalker {
    return new SelectionWalker({
      db,
      libraryId,
      rootPath: ROOT,
      selection: { ...selection, query: null },
      fs,
    });
  }

  function insertLocation(path: string, missing = 0, library = libraryId): number {
    const fileId = db
      .prepare('INSERT INTO files (file_hash, size) VALUES (?, 1)')
      .run(`hash-${library}-${path}`).lastInsertRowid as number;
    db.prepare(
      'INSERT INTO locations (file_id, library_id, path, last_seen, missing) VALUES (?, ?, ?, 0, ?)',
    ).run(fileId, library, path, missing);
    return fileId;
  }

  it('walks one directory, returns every regular file, and counts a symbolic link as skipped', () => {
    const fs = fakeFs({
      'a.jpg': 'aaa',
      nested: { 'b.jpg': 'bbb' },
      link: new SymLink('/outside'),
    });
    const selected = walker({ directories: ['.'], fileIds: [], ignorePaths: [] }, fs);
    const entries = drain(selected);

    expect(entries.map((entry) => entry.path).sort()).toEqual(['a.jpg', 'nested/b.jpg']);
    expect(entries.every((entry) => entry.source === 'directory')).toBe(true);
    expect(entries.every((entry) => entry.source === 'directory' && entry.stat.isFile())).toBe(
      true,
    );
    expect(selected.counters.skipped).toBe(1);
  });

  it('removes directories nested inside another selected directory', () => {
    const nested = walker({ directories: ['.', 'a'], fileIds: [], ignorePaths: [] });
    expect(nested.roots).toEqual(['.']);

    const both = walker(
      { directories: ['a', 'b'], fileIds: [], ignorePaths: [] },
      fakeFs({ a: { 'one.txt': '1' }, b: { 'two.txt': '2' }, c: { 'three.txt': '3' } }),
    );
    expect(both.roots).toEqual(['a', 'b']);
    expect(
      drain(both)
        .map((entry) => entry.path)
        .sort(),
    ).toEqual(['a/one.txt', 'b/two.txt']);
  });

  it('skips an ignored directory without expanding it', () => {
    const fs = fakeFs({ keep: { 'a.jpg': 'aaa' }, skip: { 'b.jpg': 'bbb' } });
    const readdirSync = vi.spyOn(fs, 'readdirSync');
    const selected = walker({ directories: ['.'], fileIds: [], ignorePaths: ['skip'] }, fs);
    const entries = drain(selected);

    expect(entries.map((entry) => entry.path)).toEqual(['keep/a.jpg']);
    expect(selected.counters.ignored).toBe(1);
    expect(readdirSync).not.toHaveBeenCalledWith(Path.join(ROOT, 'skip'));
  });

  it('skips a file ID whose location matches an ignore pattern', () => {
    const fileId = insertLocation('skip.jpg');
    const selected = walker({ directories: [], fileIds: [fileId], ignorePaths: ['*.jpg'] });

    expect(drain(selected)).toEqual([]);
    expect(selected.counters.ignored).toBe(1);
  });

  it('returns selected file IDs in selection order at their first locations that are not missing', () => {
    const first = insertLocation('first.jpg');
    const second = insertLocation('second.jpg');
    const selected = walker({ directories: [], fileIds: [second, first], ignorePaths: [] });
    const entries = drain(selected);

    expect(entries).toEqual([
      { source: 'file', path: 'second.jpg', fileId: second },
      { source: 'file', path: 'first.jpg', fileId: first },
    ]);
  });

  it('counts unknown IDs and IDs in another library as not in the library', () => {
    const otherLibrary = createLibrary(db, 'other', '/other');
    const otherId = insertLocation('other.jpg', 0, otherLibrary);
    const selected = walker({
      directories: [],
      fileIds: [999_999, otherId],
      ignorePaths: [],
    });

    expect(drain(selected)).toEqual([]);
    expect(selected.counters.notInLibrary).toBe(2);
  });

  it('counts a file with only missing locations as missing', () => {
    const missingId = insertLocation('missing.jpg', 1);
    const selected = walker({ directories: [], fileIds: [missingId], ignorePaths: [] });

    expect(drain(selected)).toEqual([]);
    expect(selected.counters.missing).toBe(1);
  });

  it('uses the first location that is not missing', () => {
    const fileId = db.prepare('INSERT INTO files (file_hash, size) VALUES (?, 1)').run('shared')
      .lastInsertRowid as number;
    const insertForFile = (path: string, missing: number) =>
      db
        .prepare(
          'INSERT INTO locations (file_id, library_id, path, last_seen, missing) VALUES (?, ?, ?, 0, ?)',
        )
        .run(fileId, libraryId, path, missing);
    insertForFile('a-missing.jpg', 1);
    insertForFile('b-present.jpg', 0);

    const entries = drain(walker({ directories: [], fileIds: [fileId], ignorePaths: [] }));
    expect(entries).toEqual([{ source: 'file', path: 'b-present.jpg', fileId }]);
  });

  it('makes at most one readdirSync or lstatSync call in each step', () => {
    const fs = fakeFs({ dir: { 'a.txt': 'a', nested: { 'b.txt': 'b' } }, 'c.txt': 'c' });
    const lstatSync = vi.spyOn(fs, 'lstatSync');
    const readdirSync = vi.spyOn(fs, 'readdirSync');
    const selected = walker({ directories: ['.'], fileIds: [], ignorePaths: [] }, fs);

    for (let steps = 0; steps < 1000; steps++) {
      const lstatBefore = lstatSync.mock.calls.length;
      const readdirBefore = readdirSync.mock.calls.length;
      const { done } = selected.step();
      const filesystemCalls =
        lstatSync.mock.calls.length - lstatBefore + readdirSync.mock.calls.length - readdirBefore;
      expect(filesystemCalls).toBeLessThanOrEqual(1);
      if (done) return;
    }
    throw new Error('walker did not terminate');
  });
});
