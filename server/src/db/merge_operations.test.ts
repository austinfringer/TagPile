import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './index.ts';
import { createTestDb, seedFile, seedOrphanFile } from '../test/helpers.ts';
import { NotFoundError, ValidationError } from './errors.ts';
import * as libOps from './library_operations.ts';
import * as tagOps from './tagging_operations.ts';
import { setExemplar } from './exemplar_operations.ts';
import { upsertFingerprint } from './fingerprint_operations.ts';
import {
  addCandidate,
  chooseDefaultPrimary,
  detachFile,
  getGroup,
  getMemberCounts,
  getRejectedPairs,
  isRejected,
  listPendingCandidates,
  mergeFiles,
  rejectCandidate,
  setPrimary,
  copyLibraryFileData,
  libraryHasMerges,
  moveLibraryFileData,
  promoteForDeletion,
  resolvePrimaries,
  resolvePrimary,
} from './merge_operations.ts';

describe('merge_operations', () => {
  let db: Db;
  let libA: number;
  let libB: number;
  let from: number;
  let to: number;
  let t1: number;
  let t2: number;
  let t3: number;
  let tb: number;
  /** A file of library B: other libraries' data must stay when libA files move. */
  let fromB: number;

  beforeEach(() => {
    db = createTestDb();
    libA = libOps.createLibrary(db, 'A', '/data/a');
    libB = libOps.createLibrary(db, 'B', '/data/b');
    const file = (hash: string, path: string) => {
      const id = seedFile(db, {
        libraryId: libA,
        path: path + 'a',
        hash,
        size: 10,
        metadata: null,
      });
      //The same bytes in library B are another file.
      const idB = seedFile(db, {
        libraryId: libB,
        path: path + 'b',
        hash,
        size: 10,
        metadata: null,
      });
      if (hash === 'h1') fromB = idB;
      return id;
    };
    from = file('h1', 'one');
    to = file('h2', 'two');
    t1 = tagOps.createTag(db, { alias: 't1', libraryId: libA });
    t2 = tagOps.createTag(db, { alias: 't2', libraryId: libA });
    t3 = tagOps.createTag(db, { alias: 't3', libraryId: libA });
    tb = tagOps.createTag(db, { alias: 'tb', libraryId: libB });
  });
  afterEach(() => db.close());

  const count = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { n: number }).n;
  const expectCounts = () => {
    const rows = db.prepare('SELECT tag_id, file_count FROM tags').all() as {
      tag_id: number;
      file_count: number;
    }[];
    for (const r of rows) {
      expect(r.file_count).toBe(
        count('SELECT COUNT(*) n FROM file_tag_relationships WHERE tag_id = ?', r.tag_id),
      );
    }
  };
  const valuesOf = (file: number, tag: number) =>
    count('SELECT COUNT(*) n FROM file_tag_values WHERE file_id = ? AND tag_id = ?', file, tag);

  function seed() {
    tagOps.tagFile(db, from, t1, libA);
    tagOps.tagFile(db, from, t2, libA);
    tagOps.tagFile(db, fromB, tb, libB);
    tagOps.tagFile(db, to, t1, libA);
    tagOps.tagFile(db, to, t2, libA);
    tagOps.tagFile(db, to, t3, libA);
    tagOps.createTextFileValue(db, from, t1, 'same', libA);
    tagOps.createTextFileValue(db, from, t1, 'only-from', libA);
    tagOps.createTextFileValue(db, to, t2, 'x', libA);
    tagOps.createNumberFileValue(db, from, t1, 5, libA);
    tagOps.createAnchorFileValue(db, from, t1, { tStart: 1, tEnd: 2 }, libA);
    tagOps.createTextFileValue(db, to, t1, 'same', libA);
    tagOps.createRefFileValue(db, from, t1, t3, libA); //t3 instance on from, via ref
    tagOps.createTextFileValue(db, fromB, tb, 'other-lib', libB);
    setExemplar(db, t1, from, libA, { polarity: 'positive', description: 'from' }, null);
    setExemplar(db, t2, from, libA, { polarity: 'positive', description: 'from' }, null);
    setExemplar(db, t2, to, libA, { polarity: 'negative', description: 'to' }, null);
  }

  it('moves the data and keeps the counts right', () => {
    seed();
    moveLibraryFileData(db, libA, from, to);
    for (const t of [t1, t2, t3]) {
      expect(
        count(
          'SELECT COUNT(*) n FROM file_tag_relationships WHERE file_id = ? AND tag_id = ?',
          from,
          t,
        ),
      ).toBe(0);
      expect(
        count(
          'SELECT COUNT(*) n FROM file_tag_relationships WHERE file_id = ? AND tag_id = ?',
          to,
          t,
        ),
      ).toBe(1);
      expect(valuesOf(from, t)).toBe(0);
    }
    expect(count('SELECT COUNT(*) n FROM tag_exemplars WHERE file_id = ?', from)).toBe(0);
    //t1 on `to`: same (once), only-from, number, anchor, ref.
    expect(valuesOf(to, t1)).toBe(5);
    expect(
      count(
        `SELECT COUNT(*) n FROM file_tag_values v JOIN file_tag_value_text p USING (value_id)
         WHERE v.file_id = ? AND p.text_value = 'same'`,
        to,
      ),
    ).toBe(1);
    expect(
      count(
        'SELECT COUNT(*) n FROM file_tag_value_tag WHERE file_id = ? AND ref_tag_id = ?',
        to,
        t3,
      ),
    ).toBe(1);
    //The exemplar of `to` wins.
    const ex = db
      .prepare('SELECT polarity FROM tag_exemplars WHERE tag_id = ? AND file_id = ?')
      .get(t2, to) as { polarity: string };
    expect(ex.polarity).toBe('negative');
    expect(
      count('SELECT COUNT(*) n FROM tag_exemplars WHERE tag_id = ? AND file_id = ?', t1, to),
    ).toBe(1);
    //Another library stays.
    expect(
      count(
        'SELECT COUNT(*) n FROM file_tag_relationships WHERE file_id = ? AND tag_id = ?',
        fromB,
        tb,
      ),
    ).toBe(1);
    expect(valuesOf(fromB, tb)).toBe(1);
    //No orphan value rows on `from` for the library's tags.
    expect(
      count(
        `SELECT COUNT(*) n FROM file_tag_values v JOIN tags t USING (tag_id)
         WHERE v.file_id = ? AND t.library_id = ?`,
        from,
        libA,
      ),
    ).toBe(0);
    expect(
      count(
        `SELECT COUNT(*) n FROM file_tag_values v WHERE NOT EXISTS (
           SELECT 1 FROM file_tag_value_text WHERE value_id = v.value_id UNION ALL
           SELECT 1 FROM file_tag_value_number WHERE value_id = v.value_id UNION ALL
           SELECT 1 FROM file_tag_value_anchor WHERE value_id = v.value_id UNION ALL
           SELECT 1 FROM file_tag_value_tag WHERE value_id = v.value_id)`,
      ),
    ).toBe(0);
    expectCounts();
  });

  it('copies and leaves the source unchanged', () => {
    seed();
    copyLibraryFileData(db, libA, from, to);
    expect(valuesOf(from, t1)).toBe(5);
    expect(valuesOf(to, t1)).toBe(5);
    expect(count('SELECT COUNT(*) n FROM tag_exemplars WHERE file_id = ?', from)).toBe(2);
    expect(count('SELECT COUNT(*) n FROM tag_exemplars WHERE file_id = ?', to)).toBe(2);
    expectCounts();
    copyLibraryFileData(db, libA, from, to);
    expect(valuesOf(to, t1)).toBe(5);
    expectCounts();
  });

  it('rejects the same file', () => {
    expect(() => moveLibraryFileData(db, libA, from, from)).toThrow(ValidationError);
    expect(() => copyLibraryFileData(db, libA, from, from)).toThrow(ValidationError);
  });

  it('resolves primaries', () => {
    expect(libraryHasMerges(db, libA)).toBe(false);
    db.prepare(
      `INSERT INTO file_merges (library_id, file_id, primary_file_id, merged_at)
       VALUES (?, ?, ?, 'now')`,
    ).run(libA, from, to);
    expect(libraryHasMerges(db, libA)).toBe(true);
    expect(libraryHasMerges(db, libB)).toBe(false);
    expect(resolvePrimary(db, libA, from)).toBe(to);
    expect(resolvePrimary(db, libA, to)).toBe(to);
    expect(resolvePrimary(db, libB, fromB)).toBe(fromB);
    const map = resolvePrimaries(db, libA, [from, to, 999]);
    expect([...map]).toEqual([
      [from, to],
      [to, to],
      [999, 999],
    ]);
  });
  describe('groups and candidates', () => {
    let files: number[];
    const rows = () =>
      db
        .prepare('SELECT file_id, primary_file_id FROM file_merges WHERE library_id = ?')
        .all(libA) as { file_id: number; primary_file_id: number }[];
    const hasTag = (f: number, t: number) =>
      count('SELECT COUNT(*) n FROM file_tag_relationships WHERE file_id = ? AND tag_id = ?', f, t);
    const noSelfLevel = () => {
      const ids = new Set(rows().map((r) => r.file_id));
      for (const r of rows()) expect(ids.has(r.primary_file_id)).toBe(false);
    };

    beforeEach(() => {
      files = ['g1', 'g2', 'g3', 'g4'].map((h, i) => {
        return seedFile(db, {
          libraryId: libA,
          path: `g${i}.png`,
          hash: h,
          size: 100 + i,
          metadata: null,
        });
      });
    });

    it('chooses by area, then size, then id', () => {
      const [a, b, c] = files as [number, number, number];
      expect(chooseDefaultPrimary(db, [c, b, a])).toBe(c); //size 102 wins, no fingerprints
      const fp = (id: number, w: number, h: number) =>
        upsertFingerprint(db, { fileId: id, algo: 1, hash: { hi: 1, lo: 1 }, width: w, height: h });
      fp(a, 10, 10);
      fp(b, 20, 20);
      expect(chooseDefaultPrimary(db, [a, b, c])).toBe(b);
      const same = seedOrphanFile(db, libA, 'same', 101);
      expect(
        chooseDefaultPrimary(
          db,
          [same, b].sort((x, y) => y - x),
        ),
      ).toBe(b);
    });

    it('merges three files into one primary with all the tags', () => {
      const [a, b, c] = files as [number, number, number];
      tagOps.tagFile(db, a, t1, libA);
      tagOps.tagFile(db, b, t2, libA);
      tagOps.tagFile(db, c, t1, libA);
      const primary = mergeFiles(db, libA, [a, b, c], { primaryFileId: a, userId: null });
      expect(primary).toBe(a);
      expect(rows()).toHaveLength(2);
      expect(hasTag(a, t1)).toBe(1);
      expect(hasTag(a, t2)).toBe(1);
      expect(hasTag(b, t2)).toBe(0);
      expectCounts();
      expect(mergeFiles(db, libA, [a, b])).toBe(a); //already one group
      expect(mergeFiles(db, libA, [a])).toBe(a);
    });

    it('validates before it writes', () => {
      const [a, b] = files as [number, number];
      const stray = seedOrphanFile(db, libB, 'stray');
      tagOps.tagFile(db, a, t1, libA);
      expect(() => mergeFiles(db, libA, [a, b, stray])).toThrow(NotFoundError);
      expect(() => mergeFiles(db, libA, [a, b], { primaryFileId: files[2]! })).toThrow(
        ValidationError,
      );
      expect(rows()).toHaveLength(0);
      expect(hasTag(a, t1)).toBe(1);
    });

    it('keeps one level when two groups merge', () => {
      const [a, b, c, d] = files as [number, number, number, number];
      tagOps.tagFile(db, a, t1, libA);
      tagOps.tagFile(db, c, t2, libA);
      mergeFiles(db, libA, [a, b], { primaryFileId: a });
      mergeFiles(db, libA, [c, d], { primaryFileId: c });
      const p = mergeFiles(db, libA, [b, d], { primaryFileId: c });
      expect(p).toBe(c);
      expect(rows().sort((x, y) => x.file_id - y.file_id)).toEqual([
        { file_id: a, primary_file_id: c },
        { file_id: b, primary_file_id: c },
        { file_id: d, primary_file_id: c },
      ]);
      noSelfLevel();
      expect(hasTag(c, t1)).toBe(1);
      expect(hasTag(a, t1)).toBe(0);
      expectCounts();
    });

    it('deletes pending candidates inside the group', () => {
      const [a, b, c] = files as [number, number, number];
      addCandidate(db, libA, a, b, 3);
      addCandidate(db, libA, a, c, 4);
      mergeFiles(db, libA, [a, b]);
      expect(listPendingCandidates(db, libA, 10, 0).rows).toEqual([
        { fileA: a, fileB: c, distance: 4 },
      ]);
    });

    it('sets a new primary and keeps one level', () => {
      const [a, b, c] = files as [number, number, number];
      tagOps.tagFile(db, a, t1, libA);
      mergeFiles(db, libA, [a, b, c], { primaryFileId: a, distance: 2 });
      expect(() => setPrimary(db, libA, a)).toThrow(ValidationError);
      setPrimary(db, libA, b);
      expect(rows().sort((x, y) => x.file_id - y.file_id)).toEqual([
        { file_id: a, primary_file_id: b },
        { file_id: c, primary_file_id: b },
      ]);
      noSelfLevel();
      expect(hasTag(b, t1)).toBe(1);
      expect(hasTag(a, t1)).toBe(0);
      expectCounts();
    });

    it('detaches a member with a copy of the data and a rejected pair', () => {
      const [a, b] = files as [number, number];
      tagOps.tagFile(db, a, t1, libA);
      mergeFiles(db, libA, [a, b], { primaryFileId: a, distance: 5 });
      expect(() => detachFile(db, libA, a)).toThrow(ValidationError);
      detachFile(db, libA, b);
      expect(rows()).toHaveLength(0);
      expect(hasTag(a, t1)).toBe(1);
      expect(hasTag(b, t1)).toBe(1);
      expect(isRejected(db, libA, b, a)).toBe(true);
      expect(getRejectedPairs(db, libA)).toEqual(new Set([`${a}:${b}`]));
      expect(
        (db.prepare('SELECT distance FROM similar_candidates').get() as { distance: number })
          .distance,
      ).toBe(5);
      expectCounts();
    });

    it('reads the same group from a member and the primary', () => {
      const [a, b] = files as [number, number];
      expect(getGroup(db, libA, a)).toBeNull();
      mergeFiles(db, libA, [a, b], { primaryFileId: a, distance: 1 });
      const g = getGroup(db, libA, b)!;
      expect(g).toEqual(getGroup(db, libA, a));
      expect(g.primaryFileId).toBe(a);
      expect(g.members.map((m) => [m.fileId, m.isPrimary])).toEqual([
        [a, true],
        [b, false],
      ]);
      expect(g.members[1]!.extension).toBe('png');
      expect(g.members[1]!.distance).toBe(1);
      expect(g.members[1]!.locations.map((l) => l.path)).toEqual(['g1.png']);
      expect(getGroup(db, libB, b)).toBeNull();
      expect(getMemberCounts(db, libA, [a, b, files[2]!])).toEqual(
        new Map([
          [a, 1],
          [b, 0],
          [files[2]!, 0],
        ]),
      );
    });

    it('orders, de-duplicates, rejects, and pages candidates', () => {
      const [a, b, c, d] = files as [number, number, number, number];
      expect(addCandidate(db, libA, b, a, 5)).toBe(true);
      expect(addCandidate(db, libA, a, b, 1)).toBe(false);
      addCandidate(db, libA, c, d, 2);
      addCandidate(db, libA, a, c, 2);
      expect(listPendingCandidates(db, libA, 2, 0)).toEqual({
        total: 3,
        rows: [
          { fileA: a, fileB: c, distance: 2 },
          { fileA: c, fileB: d, distance: 2 },
        ],
      });
      expect(listPendingCandidates(db, libA, 2, 2).rows).toEqual([
        { fileA: a, fileB: b, distance: 5 },
      ]);
      rejectCandidate(db, libA, b, a);
      expect(() => rejectCandidate(db, libA, a, b)).toThrow(NotFoundError);
      expect(addCandidate(db, libA, a, b, 9)).toBe(false);
      expect(isRejected(db, libA, a, b)).toBe(true);
      expect(listPendingCandidates(db, libA, 10, 0).total).toBe(2);
    });
  });

  describe('promoteForDeletion', () => {
    let files: number[];
    const rows = () =>
      db
        .prepare('SELECT file_id, primary_file_id FROM file_merges WHERE library_id = ?')
        .all(libA) as { file_id: number; primary_file_id: number }[];
    const hasTag = (f: number, t: number) =>
      count('SELECT COUNT(*) n FROM file_tag_relationships WHERE file_id = ? AND tag_id = ?', f, t);

    beforeEach(() => {
      //Sizes 100, 101, 102: the largest size wins when no fingerprint exists.
      files = ['p1', 'p2', 'p3'].map((h, i) => {
        return seedFile(db, {
          libraryId: libA,
          path: `p${i}.png`,
          hash: h,
          size: 100 + i,
          metadata: null,
        });
      });
    });

    it('makes the best surviving member the primary and moves the data', () => {
      const [a, b, c] = files as [number, number, number];
      tagOps.tagFile(db, a, t1, libA);
      tagOps.tagFile(db, b, t2, libA);
      mergeFiles(db, libA, [a, b, c], { primaryFileId: a });
      promoteForDeletion(db, [a]);
      expect(rows()).toEqual([{ file_id: b, primary_file_id: c }]);
      expect(resolvePrimary(db, libA, b)).toBe(c);
      expect(hasTag(c, t1)).toBe(1);
      //The merge already moved b's tags to a, so the group's data is the union on the primary.
      expect(hasTag(c, t2)).toBe(1);
      expect(hasTag(b, t2)).toBe(0);
      expect(hasTag(a, t1)).toBe(0);
      expectCounts();
    });

    it('deletes the rows of a group with no member left', () => {
      const [a, b] = files as [number, number];
      mergeFiles(db, libA, [a, b], { primaryFileId: a });
      promoteForDeletion(db, [a, b]);
      expect(rows()).toEqual([]);
    });

    it('removes the rows of doomed members and keeps the survivor', () => {
      const [a, b, c] = files as [number, number, number];
      tagOps.tagFile(db, a, t1, libA);
      mergeFiles(db, libA, [a, b, c], { primaryFileId: a });
      promoteForDeletion(db, [a, b]);
      expect(rows()).toEqual([]);
      expect(hasTag(c, t1)).toBe(1);
      expectCounts();
    });

    it('does not promote a member with no location in the library', () => {
      const [a, b, c] = files as [number, number, number];
      mergeFiles(db, libA, [a, b, c], { primaryFileId: a });
      db.prepare('DELETE FROM locations WHERE file_id = ? AND library_id = ?').run(c, libA);
      promoteForDeletion(db, [a]);
      expect(resolvePrimary(db, libA, b)).toBe(b);
      expect(rows()).toEqual([{ file_id: c, primary_file_id: b }]);
    });

    it('does nothing for a primary that is not doomed', () => {
      const [a, b] = files as [number, number];
      mergeFiles(db, libA, [a, b], { primaryFileId: a });
      promoteForDeletion(db, [b, 9999]);
      expect(rows()).toEqual([{ file_id: b, primary_file_id: a }]);
      promoteForDeletion(db, []);
      expect(rows()).toEqual([{ file_id: b, primary_file_id: a }]);
    });
  });
});
