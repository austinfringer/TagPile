import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './index.ts';
import { createTestDb, seedFile, seedLocation, seedOrphanFile } from '../test/helpers.ts';
import * as libOps from './library_operations.ts';
import {
  filesInLibrary,
  findFileByContent,
  getFileSummaries,
  getLocationsInLibrary,
  getShownLocations,
  locationMetadata,
  copyFileData,
  deleteFile,
  deleteFileIfEmpty,
  updateLocationMissing,
} from './file_operations.ts';
import { mergeFiles } from './merge_operations.ts';

describe('file_operations', () => {
  let db: Db;
  let libraryId: number;
  let otherLib: number;
  beforeEach(() => {
    db = createTestDb();
    libraryId = libOps.createLibrary(db, 'lib', '/data/lib');
    otherLib = libOps.createLibrary(db, 'other', '/data/other');
  });
  afterEach(() => db.close());

  let nextHash = 0;
  const makeFile = (size = 1, lib: number = libraryId) =>
    seedOrphanFile(db, lib, `hash${nextHash++}`, size);
  const locate = (fileId: number, path: string, lib: number = libraryId, size = 1, hash?: string) =>
    seedLocation(db, fileId, {
      libraryId: lib,
      path,
      size,
      hash,
      metadata: locationMetadata(path, null, null),
    });

  describe('findFileByContent', () => {
    it('finds the file of a location with the hash in the same library only', () => {
      const fileId = seedFile(db, { libraryId, path: 'a.jpg', hash: 'same' });
      expect(findFileByContent(db, libraryId, 'same')).toBe(fileId);
      expect(findFileByContent(db, otherLib, 'same')).toBeNull();
      expect(findFileByContent(db, libraryId, 'other')).toBeNull();
    });

    it('does not find a file that has no location', () => {
      seedOrphanFile(db, libraryId, 'lonely');
      expect(findFileByContent(db, libraryId, 'lonely')).toBeNull();
    });
  });

  /** Inserts a tag directly, so these tests do not depend on tagging_operations. */
  const insertTag = (lib: number = libraryId) => {
    const now = new Date().toISOString();
    return db
      .prepare('INSERT INTO tags (library_id, created_at, updated_at) VALUES (?, ?, ?)')
      .run(lib, now, now).lastInsertRowid as number;
  };
  const applyTag = (fileId: number, tagId: number) => {
    db.prepare('INSERT INTO file_tag_relationships (file_id, tag_id) VALUES (?, ?)').run(
      fileId,
      tagId,
    );
    db.prepare('UPDATE tags SET file_count = file_count + 1 WHERE tag_id = ?').run(tagId);
  };
  const fileCount = (tagId: number) =>
    (
      db.prepare('SELECT file_count FROM tags WHERE tag_id = ?').get(tagId) as {
        file_count: number;
      }
    ).file_count;
  const tagsOf = (fileId: number) =>
    (
      db
        .prepare('SELECT tag_id FROM file_tag_relationships WHERE file_id = ? ORDER BY tag_id')
        .all(fileId) as { tag_id: number }[]
    ).map((r) => r.tag_id);

  describe('copyFileData', () => {
    it('copies the tags and bumps file_count for new rows only', () => {
      const oldFile = makeFile();
      const newFile = makeFile();
      const a = insertTag();
      const b = insertTag();
      applyTag(oldFile, a);
      applyTag(oldFile, b);
      //The new content already has `b`, so copying must not count it again.
      applyTag(newFile, b);

      copyFileData(db, oldFile, newFile);

      expect(tagsOf(newFile)).toEqual([a, b]);
      expect(fileCount(a)).toBe(2);
      expect(fileCount(b)).toBe(2);
    });

    it('keeps file_count equal to the real instance count', () => {
      const oldFile = makeFile();
      const newFile = makeFile();
      const a = insertTag();
      applyTag(oldFile, a);
      copyFileData(db, oldFile, newFile);
      copyFileData(db, oldFile, newFile);
      const actual = (
        db.prepare('SELECT COUNT(*) AS n FROM file_tag_relationships WHERE tag_id = ?').get(a) as {
          n: number;
        }
      ).n;
      expect(fileCount(a)).toBe(actual);
      expect(actual).toBe(2);
    });
  });

  describe('copyFileData exemplars', () => {
    const addExemplar = (
      fileId: number,
      tagId: number,
      polarity: string,
      description: string,
      position: number,
      at: string,
    ) =>
      db
        .prepare(
          `INSERT INTO tag_exemplars
             (tag_id, file_id, polarity, description, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(tagId, fileId, polarity, description, position, at, at);
    const rowsOf = (fileId: number) =>
      db
        .prepare(
          `SELECT tag_id, polarity, description, position, created_by, created_at
           FROM tag_exemplars WHERE file_id = ? ORDER BY tag_id`,
        )
        .all(fileId);
    const t0 = '2025-01-01T00:00:00.000Z';

    it('copies the exemplars of the scanning library with all fields', () => {
      const oldFile = makeFile();
      const newFile = makeFile();
      const a = insertTag();
      const b = insertTag();
      addExemplar(oldFile, a, 'positive', 'good', 3, t0);
      addExemplar(oldFile, b, 'negative', 'bad', 1, t0);
      copyFileData(db, oldFile, newFile);
      expect(rowsOf(newFile)).toEqual(rowsOf(oldFile));
      expect(rowsOf(newFile)).toHaveLength(2);
    });

    it('keeps an existing row on the new file', () => {
      const oldFile = makeFile();
      const newFile = makeFile();
      const a = insertTag();
      addExemplar(oldFile, a, 'positive', 'old', 0, t0);
      addExemplar(newFile, a, 'negative', 'new', 5, t0);
      copyFileData(db, oldFile, newFile);
      expect(rowsOf(newFile)).toEqual([
        expect.objectContaining({ polarity: 'negative', description: 'new', position: 5 }),
      ]);
    });

    it('keeps the old rows and adds nothing on a second call', () => {
      const oldFile = makeFile();
      const newFile = makeFile();
      addExemplar(oldFile, insertTag(), 'positive', 'x', 0, t0);
      copyFileData(db, oldFile, newFile);
      copyFileData(db, oldFile, newFile);
      expect(rowsOf(oldFile)).toHaveLength(1);
      expect(rowsOf(newFile)).toHaveLength(1);
    });
  });

  describe('filesInLibrary', () => {
    it('returns the ids with a location in the library, missing or not', () => {
      const here = makeFile();
      locate(here, 'a.png');
      const missing = makeFile();
      updateLocationMissing(db, locate(missing, 'b.png'));
      const elsewhere = makeFile(1, otherLib);
      locate(elsewhere, 'c.png', otherLib);
      const nowhere = makeFile(1, otherLib);

      expect(filesInLibrary(db, [here, missing, elsewhere, nowhere, 9999], libraryId)).toEqual(
        new Set([here, missing]),
      );
      expect(filesInLibrary(db, [], libraryId)).toEqual(new Set());
    });

    it('handles more ids than one statement can bind', () => {
      const ids: number[] = [];
      for (let i = 0; i < 1000; i++) {
        const id = makeFile();
        locate(id, `f${i}.txt`);
        ids.push(id);
      }
      const result = filesInLibrary(db, [...ids, 123456], libraryId);
      expect(result.size).toBe(1000);
      expect(result.has(ids[999]!)).toBe(true);
    });
  });

  describe('getLocationsInLibrary', () => {
    it('groups locations by file, ordered by path, in this library only', () => {
      const f = makeFile();
      locate(f, 'z/last.png');
      locate(f, 'a/first.png');
      locate(f, 'x.png', otherLib);
      const g = makeFile();
      locate(g, 'g.png', otherLib);

      const result = getLocationsInLibrary(db, [f, g], libraryId);
      expect([...result.keys()]).toEqual([f]);
      expect(result.get(f)!.map((l) => l.path)).toEqual(['a/first.png', 'z/last.png']);
      expect(getLocationsInLibrary(db, [], libraryId).size).toBe(0);
    });
  });

  describe('getShownLocations', () => {
    it('shows the cover when it is present', () => {
      const f = makeFile();
      locate(f, 'a.png');
      const cover = locate(f, 'z.png');
      db.prepare('UPDATE files SET cover_location_id = ? WHERE file_id = ?').run(cover, f);
      expect(getShownLocations(db, [f]).get(f)!.location_id).toBe(cover);
    });

    it('falls back to the first present location by path when the cover is missing', () => {
      const f = makeFile();
      updateLocationMissing(db, locate(f, 'a.png'));
      const present = locate(f, 'm.png');
      locate(f, 'z.png');
      const cover = locate(f, 'c.png');
      db.prepare('UPDATE files SET cover_location_id = ? WHERE file_id = ?').run(cover, f);
      updateLocationMissing(db, cover);
      expect(getShownLocations(db, [f]).get(f)!.location_id).toBe(
        (
          db.prepare("SELECT location_id FROM locations WHERE path = 'm.png'").get() as {
            location_id: number;
          }
        ).location_id,
      );
      expect(present).toBeGreaterThan(0);
    });

    it('takes the first location by path when all are missing, and skips files with none', () => {
      const f = makeFile();
      updateLocationMissing(db, locate(f, 'b.png'));
      const first = locate(f, 'a.png');
      updateLocationMissing(db, first);
      db.prepare(
        'UPDATE files SET cover_location_id = (SELECT location_id FROM locations WHERE path = ?) WHERE file_id = ?',
      ).run('b.png', f);
      const orphan = makeFile();
      const shown = getShownLocations(db, [f, orphan]);
      expect(shown.get(f)!.location_id).toBe(first);
      expect(shown.has(orphan)).toBe(false);
    });
  });

  describe('getFileSummaries', () => {
    it('summarizes files in the given order and skips files outside the library', () => {
      const big = makeFile(2048);
      locate(big, 'photos/b.png', libraryId, 2048);
      updateLocationMissing(db, locate(big, 'photos/a.jpg', libraryId, 2048));
      const gone = makeFile(10);
      updateLocationMissing(db, locate(gone, 'old/z.mp4', libraryId, 10, 'same'));
      const shownGone = locate(gone, 'old/y.mp4', libraryId, 10, 'same');
      updateLocationMissing(db, shownGone);
      const foreign = makeFile(1, otherLib);
      locate(foreign, 'f.png', otherLib);

      const summaries = getFileSummaries(db, [gone, foreign, big], libraryId);
      expect(summaries).toEqual([
        {
          fileId: gone,
          name: 'y.mp4',
          path: 'old/y.mp4',
          type: 'video',
          extension: 'mp4',
          size: 10,
          missing: true,
          locationCount: 2,
          variantCount: 1,
          coverLocationId: shownGone,
          memberCount: 0,
        },
        {
          fileId: big,
          name: 'b.png',
          path: 'photos/b.png',
          type: 'image',
          extension: 'png',
          size: 2048,
          missing: false,
          locationCount: 2,
          variantCount: 2,
          coverLocationId: summaries[1]!.coverLocationId,
          memberCount: 0,
        },
      ]);
      expect(getLocationsInLibrary(db, [big], libraryId).get(big)![1]!.location_id).toBe(
        summaries[1]!.coverLocationId,
      );
      expect(getFileSummaries(db, [], libraryId)).toEqual([]);
    });

    it('shows the cover, size and path of the cover location', () => {
      const f = makeFile();
      locate(f, 'a.png', libraryId, 5);
      const cover = locate(f, 'z.png', libraryId, 99);
      db.prepare('UPDATE files SET cover_location_id = ? WHERE file_id = ?').run(cover, f);
      expect(getFileSummaries(db, [f], libraryId)[0]).toMatchObject({
        path: 'z.png',
        size: 99,
        coverLocationId: cover,
        variantCount: 2,
      });
    });

    it('counts the members of a primary', () => {
      const a = makeFile();
      const b = makeFile();
      const c = makeFile();
      for (const [id, path] of [
        [a, 'a.png'],
        [b, 'b.png'],
        [c, 'c.png'],
      ] as const) {
        locate(id, path);
      }
      expect(getFileSummaries(db, [a, b], libraryId).map((s) => s.memberCount)).toEqual([0, 0]);
      mergeFiles(db, libraryId, [a, b, c], { primaryFileId: a });
      expect(getFileSummaries(db, [a, b, c], libraryId).map((s) => s.memberCount)).toEqual([
        2, 0, 0,
      ]);
    });
  });

  describe('copyFileData values', () => {
    it('copies text values once and refuses the same file', () => {
      const from = makeFile();
      const to = makeFile();
      const a = insertTag();
      applyTag(from, a);
      const v = Number(
        db
          .prepare("INSERT INTO file_tag_values (file_id, tag_id, kind) VALUES (?, ?, 'text')")
          .run(from, a).lastInsertRowid,
      );
      db.prepare('INSERT INTO file_tag_value_text (value_id, text_value) VALUES (?, ?)').run(
        v,
        'hello',
      );
      copyFileData(db, from, to);
      copyFileData(db, from, to);
      const n = (f: number) =>
        (
          db.prepare('SELECT COUNT(*) AS n FROM file_tag_values WHERE file_id = ?').get(f) as {
            n: number;
          }
        ).n;
      expect(n(to)).toBe(1);
      expect(n(from)).toBe(1);
      expect(() => copyFileData(db, from, from)).toThrow();
    });
  });

  describe('deleteFile', () => {
    it('decreases file_count for each tag instance and deletes the row', () => {
      const f = makeFile();
      const other = makeFile();
      const a = insertTag();
      const b = insertTag();
      applyTag(f, a);
      applyTag(f, b);
      applyTag(other, b);
      deleteFile(db, f);
      expect(fileCount(a)).toBe(0);
      expect(fileCount(b)).toBe(1);
      expect(db.prepare('SELECT 1 FROM files WHERE file_id = ?').get(f)).toBeUndefined();
      expect(tagsOf(f)).toEqual([]);
    });
  });

  describe('deleteFileIfEmpty', () => {
    it('keeps a file with a location and deletes one without', () => {
      const kept = seedFile(db, { libraryId, path: 'k.png' });
      const empty = makeFile();
      expect(deleteFileIfEmpty(db, kept)).toBe(false);
      expect(deleteFileIfEmpty(db, empty)).toBe(true);
      expect(db.prepare('SELECT 1 FROM files WHERE file_id = ?').get(kept)).toBeDefined();
      expect(db.prepare('SELECT 1 FROM files WHERE file_id = ?').get(empty)).toBeUndefined();
    });
  });
});
