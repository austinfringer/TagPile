import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestDb,
  namesFrom,
  seedFile,
  seedLocation,
  seedOrphanFile,
} from '../test/helpers.ts';
import * as fileOps from './file_operations.ts';
import {
  childDirectoryNames,
  clearFolderPreviews,
  folderExists,
  folderInfo,
  listFolder,
  setFolderPreviews,
  SKIP_WINDOW,
  type DirectoryEntry,
  type FileEntry,
  type FolderEntry,
} from './folder_operations.ts';
import { openDatabase, runMigrations, type Db } from './index.ts';
import * as libOps from './library_operations.ts';
import { migrations } from './migrations.ts';
import { createSet } from './set_operations.ts';
import * as tagOps from './tagging_operations.ts';

const previewExtensions = ['png', 'jpg', 'jpeg', 'webp', 'mp4'];

describe('folder_operations', () => {
  let db: Db;
  let libraryId: number;
  let nextHash = 0;
  beforeEach(() => {
    db = createTestDb();
    libraryId = libOps.createLibrary(db, 'lib', '/data/lib');
  });
  afterEach(() => db.close());

  const add = (
    path: string,
    {
      fileId,
      missing = false,
      size = 1,
    }: { fileId?: number; missing?: boolean; size?: number } = {},
  ) => {
    const hash = fileId === undefined ? `hash${nextHash++}` : undefined;
    const seed = {
      libraryId,
      path,
      hash,
      size,
      missing,
      metadata: fileOps.locationMetadata(path, 1000 + nextHash, 2000 + nextHash),
    };
    if (fileId !== undefined) {
      seedLocation(db, fileId, seed);
      return fileId;
    }
    return seedFile(db, seed);
  };

  const list = (dir: string, options = {}) =>
    listFolder(db, libraryId, dir, { previewExtensions, ...options }, '/');
  const names = (entries: FolderEntry[]) => entries.map((e) => `${e.kind[0]}:${e.name}`);
  const dirsOf = (entries: FolderEntry[]) =>
    entries.filter((e): e is DirectoryEntry => e.kind === 'directory');
  const filesOf = (entries: FolderEntry[]) =>
    entries.filter((e): e is FileEntry => e.kind === 'file');

  describe('files with several locations', () => {
    it('lists each location of a file that matches the query, with its variant count', () => {
      const a = add('x/a.jpg');
      add('y/b.png', { fileId: a });
      add('x/other.jpg');
      const cat = tagOps.createTag(db, { alias: 'cat', libraryId });
      tagOps.tagFile(db, a, cat, libraryId);
      const found = (dir: string) => filesOf(list(dir, { query: 'cat' }).entries);
      expect(found('x').map((e) => e.file.fileId)).toEqual([a]);
      expect(found('y').map((e) => e.file.fileId)).toEqual([a]);
      expect(found('y')[0]).toMatchObject({ variantCount: 2, locationId: expect.any(Number) });
      expect(filesOf(list('x').entries).map((e) => e.variantCount)).toEqual([2, 1]);
    });
  });

  describe('listFolder', () => {
    it('lists the root with directories first and recursive counts', () => {
      add('top.png');
      add('a/one.png');
      add('a/b/two.png');
      add('a/b/c/three.png');
      add('B/four.txt');
      const { total, entries } = list('');
      expect(total).toBe(3);
      expect(names(entries)).toEqual(['d:a', 'd:B', 'f:top.png']);
      expect(dirsOf(entries).map((d) => [d.path, d.fileCount])).toEqual([
        ['a', 3],
        ['B', 1],
      ]);
      const sub = list('a/b');
      expect(names(sub.entries)).toEqual(['d:c', 'f:two.png']);
      expect(sub.entries[0]).toMatchObject({ path: 'a/b/c', fileCount: 1, missingCount: 0 });
      expect(sub.entries[1]).toMatchObject({ path: 'a/b/two.png', missing: false });
    });

    it('does not mix a folder with a sibling that has the same prefix', () => {
      add('a/x.png');
      add('ab/y.png');
      add('a.txt');
      expect(names(list('a').entries)).toEqual(['f:x.png']);
    });

    it('counts and shows a file with 2 locations 2 times', () => {
      const id = add('a/one.png');
      add('a/copy.png', { fileId: id });
      add('a/sub/third.png', { fileId: id });
      const root = list('');
      expect(root.entries[0]).toMatchObject({ name: 'a', fileCount: 3 });
      const a = list('a');
      expect(a.total).toBe(3);
      const files = filesOf(a.entries);
      expect(files.map((f) => [f.name, f.file.fileId])).toEqual([
        ['copy.png', id],
        ['one.png', id],
      ]);
      expect(files[0]!.file).toMatchObject({ path: 'a/copy.png', name: 'copy.png' });
      expect(files[0]!.locationId).not.toBe(files[1]!.locationId);
    });

    it('includes missing locations and counts them', () => {
      add('a/here.png');
      add('a/gone.png', { missing: true });
      add('m/gone.png', { missing: true });
      const root = list('');
      expect(dirsOf(root.entries).map((d) => [d.name, d.fileCount, d.missingCount])).toEqual([
        ['a', 2, 1],
        ['m', 1, 1],
      ]);
      const a = filesOf(list('a').entries);
      expect(a.map((f) => [f.name, f.missing, f.file.missing])).toEqual([
        ['gone.png', true, true],
        ['here.png', false, false],
      ]);
    });

    it('filters recursively by the query and drops folders with no match', () => {
      const cat = tagOps.createTag(db, { alias: 'cat', libraryId });
      tagOps.tagFile(db, add('a/b/cat.png'), cat, libraryId);
      add('a/b/dog.png');
      add('a/dog.png');
      add('z/dog.png');
      const root = list('', { query: 'cat' });
      expect(root.total).toBe(1);
      expect(root.entries).toMatchObject([{ kind: 'directory', name: 'a', fileCount: 1 }]);
      expect(names(list('a', { query: 'cat' }).entries)).toEqual(['d:b']);
      expect(names(list('a/b', { query: 'cat' }).entries)).toEqual(['f:cat.png']);
      expect(names(list('a/b', { query: 'not cat' }).entries)).toEqual(['f:dog.png']);
    });

    it('sorts the files by the query sort commands, then by path', () => {
      add('d/small.png', { size: 1 });
      add('d/big.png', { size: 9 });
      add('d/mid2.png', { size: 5 });
      add('d/mid1.png', { size: 5 });
      expect(names(list('d', { query: 'sort:-size' }).entries)).toEqual([
        'f:big.png',
        'f:mid1.png',
        'f:mid2.png',
        'f:small.png',
      ]);
    });

    it('sorts the directories by the total size of the matching files below them', () => {
      add('small/a.png', { size: 2 });
      add('big/a.png', { size: 5 });
      add('big/deep/b.png', { size: 5 });
      add('mid/a.png', { size: 3 });
      add('mid/b.txt', { size: 4 });
      add('tie/a.png', { size: 7 });
      add('file.png', { size: 100 });
      expect(names(list('', { query: 'sort:-size' }).entries)).toEqual([
        'd:big',
        'd:mid',
        'd:tie',
        'd:small',
        'f:file.png',
      ]);
      expect(names(list('', { query: 'sort:size' }).entries)).toEqual([
        'd:small',
        'd:mid',
        'd:tie',
        'd:big',
        'f:file.png',
      ]);
      expect(names(list('', { query: 'type:image sort:-size' }).entries)).toEqual([
        'd:big',
        'd:tie',
        'd:mid',
        'd:small',
        'f:file.png',
      ]);
      const big = dirsOf(list('', { query: 'sort:-size' }).entries)[0]!;
      expect(big).toMatchObject({ fileCount: 2, previewFileIds: [expect.any(Number)] });
    });

    it('sorts the directories by their latest change, with no time last', () => {
      const at = (path: string, modified: number | null) =>
        seedFile(db, {
          libraryId,
          path,
          hash: `hash${nextHash++}`,
          metadata: fileOps.locationMetadata(path, 1, modified),
        });
      at('old/a.png', 10);
      at('new/a.png', 5);
      at('new/b.png', 50);
      at('none/a.png', null);
      expect(names(list('', { query: 'sort:-modified_at' }).entries)).toEqual([
        'd:new',
        'd:old',
        'd:none',
      ]);
      expect(names(list('', { query: 'sort:modified_at' }).entries)).toEqual([
        'd:old',
        'd:new',
        'd:none',
      ]);
    });

    it('pages across the boundary between directories and files', () => {
      for (const d of ['d1', 'd2', 'd3']) add(`${d}/x.txt`);
      for (const f of ['f1', 'f2', 'f3']) add(`${f}.txt`);
      const page = (offset: number, limit: number) => names(list('', { offset, limit }).entries);
      expect(page(0, 2)).toEqual(['d:d1', 'd:d2']);
      expect(page(2, 2)).toEqual(['d:d3', 'f:f1.txt']);
      expect(page(4, 2)).toEqual(['f:f2.txt', 'f:f3.txt']);
      expect(page(6, 2)).toEqual([]);
      expect(list('', { offset: 2, limit: 2 }).total).toBe(6);
    });

    it('lists many small subdirectories after the scan changes to one grouped pass', () => {
      const count = SKIP_WINDOW * 2 + 10;
      const pad = (i: number) => String(i).padStart(4, '0');
      for (let i = 0; i < count; i++) {
        add(`d/s${pad(i)}/x.png`);
        if (i % 100 === 0) add(`d/s${pad(i)}.txt`, { missing: i === 0 });
      }
      add(`d/s${pad(count - 1)}/deep/y.png`, { missing: true });
      add('d/z.txt');
      const { total, entries } = list('d', { offset: count - 2, limit: 10 });
      const directFiles = Math.ceil(count / 100) + 1;
      expect(total).toBe(count + directFiles);
      expect(dirsOf(entries).map((d) => [d.name, d.fileCount, d.missingCount])).toEqual([
        [`s${pad(count - 2)}`, 1, 0],
        [`s${pad(count - 1)}`, 2, 1],
      ]);
      expect(filesOf(entries).map((f) => f.name)).toEqual([
        's0000.txt',
        's0100.txt',
        's0200.txt',
        's0300.txt',
        's0400.txt',
        's0500.txt',
        'z.txt',
      ]);
      expect(list('d', { limit: 1 }).entries).toMatchObject([{ name: 's0000', fileCount: 1 }]);
    });

    it('gives default previews from present direct files that can have a preview', () => {
      const cat = tagOps.createTag(db, { alias: 'cat', libraryId });
      const p = ['p/e.png', 'p/a.jpg', 'p/c.webp', 'p/b.mp4', 'p/d.png'].map((path) => add(path));
      add('p/0.txt');
      add('p/00.png', { missing: true });
      add('p/sub/aa.png');
      const dir = () => list('').entries[0] as DirectoryEntry;
      expect(dir().pinned).toBe(false);
      expect(dir().previewFileIds).toEqual([p[1], p[3], p[2], p[4]]);

      tagOps.tagFile(db, p[0]!, cat, libraryId);
      const filtered = list('', { query: 'cat' }).entries[0] as DirectoryEntry;
      expect(filtered.previewFileIds).toEqual([p[0]]);
    });

    it('gives no previews for a folder that has only subfolders', () => {
      add('p/sub/aa.png');
      expect((list('').entries[0] as DirectoryEntry).previewFileIds).toEqual([]);
    });

    it('uses all the pins in place of the defaults, and keeps them after a change', () => {
      const a = add('p/a.png');
      const other = add('q/far.txt');
      const ids = [other, a, add('p/b.png'), add('p/c.png'), add('p/d.png'), add('p/e.png')];
      setFolderPreviews(db, libraryId, 'p', ids);
      const dir = () => list('').entries.find((e) => e.name === 'p') as DirectoryEntry;
      expect(dir()).toMatchObject({ pinned: true, previewFileIds: ids });

      expect(
        (list('', { query: 'size:>100' }).entries as DirectoryEntry[]).find((e) => e.name === 'p'),
      ).toBeUndefined();
      add('p/new.png');
      expect(dir().previewFileIds).toEqual(ids);

      clearFolderPreviews(db, libraryId, 'p');
      expect(dir()).toMatchObject({ pinned: false });
      expect(dir().previewFileIds).toHaveLength(4);
    });

    it('leaves out a pin whose file has no location in the library', () => {
      const a = add('p/a.png');
      const elsewhere = seedOrphanFile(
        db,
        libOps.createLibrary(db, 'elsewhere-lib', '/data/elsewhere'),
      );
      setFolderPreviews(db, libraryId, 'p', [elsewhere, a]);
      expect(list('').entries[0]).toMatchObject({ pinned: true, previewFileIds: [a] });
      setFolderPreviews(db, libraryId, 'p', [elsewhere]);
      expect(list('').entries[0]).toMatchObject({ pinned: false, previewFileIds: [a] });
    });

    it('does not show another library', () => {
      add('a/x.png');
      const other = libOps.createLibrary(db, 'other', '/data/other');
      seedFile(db, { libraryId: other, path: 'b/y.png', hash: 'other-hash', metadata: null });
      expect(names(list('').entries)).toEqual(['d:a']);
    });

    it('works with a backslash separator', () => {
      add('a\\b\\x.png');
      add('a\\y.png');
      add('ab\\z.png');
      const root = listFolder(db, libraryId, '', { previewExtensions }, '\\');
      expect(root.entries.map((e) => [e.path, e.kind])).toEqual([
        ['a', 'directory'],
        ['ab', 'directory'],
      ]);
      const a = listFolder(db, libraryId, 'a', { previewExtensions }, '\\');
      expect(a.entries.map((e) => [e.path, e.name])).toEqual([
        ['a/b', 'b'],
        ['a/y.png', 'y.png'],
      ]);
      expect(a.entries[0]).toMatchObject({ fileCount: 1 });
      expect(filesOf(a.entries)[0]!.file).toMatchObject({ path: 'a/y.png', name: 'y.png' });
      expect(folderExists(db, libraryId, 'a\\b', '\\')).toBe(true);
      expect(childDirectoryNames(db, libraryId, 'a', '', 10, '\\')).toEqual(['b']);
      expect(folderInfo(db, libraryId, 'a', { query: '', previewExtensions }, '\\')).toMatchObject({
        path: 'a',
        fileCount: 2,
        directFileCount: 1,
        directoryCount: 1,
      });
    });
  });

  describe('default previews', () => {
    it('lists a file with several locations in one folder one time', () => {
      const a = add('d/a.png');
      add('d/b.png', { fileId: a });
      const others = ['c', 'e', 'f', 'g'].map((n) => add(`d/${n}.png`));
      const expected = [a, ...others.slice(0, 3)];
      expect(dirsOf(list('').entries)[0]!.previewFileIds).toEqual(expected);
      expect(folderInfo(db, libraryId, 'd', { previewExtensions }, '/').previewFileIds).toEqual(
        expected,
      );
    });
  });

  describe('totals with sets', () => {
    const totals = () =>
      [0, 1, 2].map((offset) => list('', { sets: true, limit: 1, offset }).total);

    it('counts a set as one entry on a page with only directories', () => {
      add('d/x.png');
      const a = add('a.png');
      const b = add('b.png');
      createSet(db, libraryId, [a, b]);
      expect(totals()).toEqual([2, 2, 2]);
    });

    it('counts a repeated file one time on a page with only directories', () => {
      add('d/x.png');
      const a = add('a.png');
      add('b.png', { fileId: a });
      expect(totals()).toEqual([2, 2, 2]);
    });
  });

  describe('folderExists', () => {
    it('is true for the root and for folders with locations, missing or not', () => {
      add('a/b/x.png', { missing: true });
      expect(folderExists(db, libraryId, '', '/')).toBe(true);
      expect(folderExists(db, libraryId, 'a', '/')).toBe(true);
      expect(folderExists(db, libraryId, 'a/b', '/')).toBe(true);
      expect(folderExists(db, libraryId, 'a/b/x.png', '/')).toBe(false);
      expect(folderExists(db, libraryId, 'a/c', '/')).toBe(false);
      expect(folderExists(db, libraryId, 'a/', '/')).toBe(false);
    });
  });

  describe('folderInfo', () => {
    it('gives the totals of the matching locations', () => {
      const cat = tagOps.createTag(db, { alias: 'cat', libraryId });
      const x = add('a/x.png', { size: 10 });
      add('a/copy.png', { fileId: x, size: 7 });
      add('a/b/y.png', { size: 5, missing: true });
      add('a/c/z.txt', { size: 1 });
      add('other.png', { size: 100 });
      tagOps.tagFile(db, x, cat, libraryId);

      const info = folderInfo(db, libraryId, 'a', { query: '', previewExtensions }, '/');
      expect(info).toMatchObject({
        path: 'a',
        name: 'a',
        fileCount: 4,
        directFileCount: 2,
        directoryCount: 2,
        missingCount: 1,
        totalSize: 23,
        pinnedFileIds: [],
        previewFileIds: [x],
      });
      expect(info.earliestCreated).toBeTypeOf('number');
      expect(info.latestModified).toBeGreaterThan(info.earliestCreated!);

      expect(
        folderInfo(db, libraryId, 'a', { query: 'cat', previewExtensions }, '/'),
      ).toMatchObject({
        fileCount: 2,
        directoryCount: 0,
        totalSize: 17,
      });
      expect(folderInfo(db, libraryId, '', { query: '', previewExtensions }, '/')).toMatchObject({
        path: '',
        name: '',
        fileCount: 5,
        directFileCount: 1,
        directoryCount: 1,
      });
    });

    it('gives zeros and nulls for a folder with no match', () => {
      add('a/x.png');
      expect(
        folderInfo(db, libraryId, 'a', { query: 'size:>100', previewExtensions }, '/'),
      ).toMatchObject({
        fileCount: 0,
        directFileCount: 0,
        directoryCount: 0,
        missingCount: 0,
        totalSize: 0,
        earliestCreated: null,
        latestModified: null,
        previewFileIds: [],
      });
    });

    it('gives the pins', () => {
      const x = add('a/x.png');
      const y = add('a/y.png');
      setFolderPreviews(db, libraryId, 'a', [y, x]);
      expect(folderInfo(db, libraryId, 'a', { query: '', previewExtensions }, '/')).toMatchObject({
        pinnedFileIds: [y, x],
        previewFileIds: [y, x],
      });
    });
  });

  describe('childDirectoryNames', () => {
    it('gives the next segments that start with the prefix, ignoring case', () => {
      add('a/Photos/x.png');
      add('a/photo-old/y.png');
      add('a/music/z.mp3');
      add('a/photo.png');
      add('a/100%/w.png');
      expect(childDirectoryNames(db, libraryId, 'a', 'pho', 10, '/')).toEqual([
        'photo-old',
        'Photos',
      ]);
      expect(childDirectoryNames(db, libraryId, 'a', '', 2, '/')).toEqual(['100%', 'music']);
      expect(childDirectoryNames(db, libraryId, 'a', '1_', 10, '/')).toEqual([]);
      expect(childDirectoryNames(db, libraryId, '', '', 10, '/')).toEqual(['a']);
    });
  });

  describe('setFolderPreviews', () => {
    it('replaces the pins of one folder only', () => {
      const x = add('a/x.png');
      const y = add('b/y.png');
      setFolderPreviews(db, libraryId, 'a', [x]);
      setFolderPreviews(db, libraryId, 'b', [y]);
      setFolderPreviews(db, libraryId, 'a', [y, x, y]);
      const rows = db.prepare('SELECT path, file_id FROM folder_previews ORDER BY rowid').all() as {
        path: string;
        file_id: number;
      }[];
      expect(rows).toEqual([
        { path: 'b', file_id: y },
        { path: 'a', file_id: y },
        { path: 'a', file_id: x },
      ]);
    });
  });
});

describe('0003_folder_previews migration', () => {
  it('upgrades a database with libraries, files and locations', () => {
    const db = openDatabase(':memory:');
    try {
      runMigrations(db, migrations.slice(0, 2));
      const now = '2025-01-01T00:00:00.000Z';
      db.prepare(
        `INSERT INTO libraries (library_id, name, root_path, created_at, updated_at)
         VALUES (1, 'Old library', '/tmp/tagpile-folder-upgrade', ?, ?)`,
      ).run(now, now);
      db.prepare(`INSERT INTO files (file_id, file_hash, size) VALUES (1, 'h1', 10)`).run();
      db.prepare(
        `INSERT INTO locations (file_id, library_id, path, last_seen, extension)
         VALUES (1, 1, 'a/x.png', 0, 'png')`,
      ).run();

      expect(runMigrations(db)).toEqual(namesFrom('0003_folder_previews'));
      expect(listFolder(db, 1, 'a', { previewExtensions }, '/').entries).toMatchObject([
        { kind: 'file', path: 'a/x.png' },
      ]);
      setFolderPreviews(db, 1, 'a', [1]);
      expect(listFolder(db, 1, '', { previewExtensions }, '/').entries).toMatchObject([
        { kind: 'directory', path: 'a', pinned: true, previewFileIds: [1] },
      ]);

      db.prepare('DELETE FROM files WHERE file_id = 1').run();
      expect(db.prepare('SELECT COUNT(*) AS n FROM folder_previews').get()).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  });
});
