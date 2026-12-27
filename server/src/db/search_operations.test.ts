import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './index.ts';
import { createTestDb, seedFile, seedLocation } from '../test/helpers.ts';
import * as fileOps from './file_operations.ts';
import * as setOps from './set_operations.ts';
import * as libOps from './library_operations.ts';
import * as tagOps from './tagging_operations.ts';
import {
  autocomplete,
  compileSearch,
  parseQuery,
  search,
  SearchSyntaxError,
  tagCountsForFiles,
  tagCountsForQuery,
} from './search_operations.ts';
import type { LocationMetadata } from './file_operations.ts';

describe('search_operations', () => {
  let db: Db;
  let libraryId: number;
  beforeEach(() => {
    db = createTestDb();
    libraryId = libOps.createLibrary(db, 'lib', '/data/lib');
  });
  afterEach(() => db.close());

  let nextHash = 0;
  const makeFile = (path: string, size = 1, metadata?: LocationMetadata) => {
    return seedFile(db, {
      libraryId,
      path,
      hash: `hash${nextHash++}`,
      size,
      metadata: metadata ?? null,
    });
  };
  const tag = (name: string, parentId?: number) =>
    tagOps.createTag(db, { alias: name, libraryId, parentId });
  const tagFile = (fileId: number, tagId: number) => tagOps.tagFile(db, fileId, tagId, libraryId);
  const textValue = (fileId: number, tagId: number, text: string) =>
    tagOps.createTextFileValue(db, fileId, tagId, text, libraryId);
  const numberValue = (fileId: number, tagId: number, number: number) =>
    tagOps.createNumberFileValue(db, fileId, tagId, number, libraryId);

  const linkValue = (fileId: number, tagId: number, refTagId: number) => {
    const valueId = db
      .prepare(`INSERT INTO file_tag_values (file_id, tag_id, kind) VALUES (?, ?, 'tag')`)
      .run(fileId, tagId).lastInsertRowid as number;
    db.prepare(
      `INSERT INTO file_tag_value_tag (value_id, file_id, ref_tag_id) VALUES (?, ?, ?)`,
    ).run(valueId, fileId, refTagId);
  };

  const run = (query: string, lib: number = libraryId) => search(db, query, lib).fileIds.sort();

  describe('files with several locations', () => {
    it('returns the file one time and matches a location term at any location', () => {
      const meta = (path: string) => fileOps.locationMetadata(path, 1000, 2000);
      const a = makeFile('a.jpg', 1, meta('a.jpg'));
      seedLocation(db, a, {
        libraryId,
        path: 'b.png',
        hash: 'other-bytes',
        metadata: meta('b.png'),
      });
      const other = makeFile('c.gif', 1, meta('c.gif'));
      const cat = tag('cat');
      tagFile(a, cat);

      expect(search(db, '', libraryId)).toEqual({ total: 2, fileIds: [a, other] });
      expect(run('cat')).toEqual([a]);
      expect(run('extension:png')).toEqual([a]);
      expect(run('extension:jpg')).toEqual([a]);
      expect(run('extension:gif')).toEqual([other]);
      expect(tagCountsForQuery(db, '', libraryId)).toEqual({ [cat]: 1 });
      expect(tagCountsForFiles(db, [a, a], libraryId)).toEqual({ [cat]: 1 });
    });
  });

  describe('bare terms', () => {
    it('matches a directly applied tag', () => {
      const cat = tag('cat');
      const withCat = makeFile('a.png');
      const without = makeFile('b.png');
      tagFile(withCat, cat);
      expect(run('cat')).toEqual([withCat]);
      expect(run('dog')).toEqual([]);
      expect(run('not dog')).toEqual([withCat, without].sort());
    });

    it('matches descendants transitively through parents', () => {
      const character = tag('character');
      const mario = tag('mario');
      tagOps.createParentTagValue(db, mario, character);
      const fileId = makeFile('a.png');
      tagFile(fileId, mario);
      expect(run('character')).toEqual([fileId]);
      expect(run('mario')).toEqual([fileId]);
    });

    it('matches tags that are used as values, because they are applied too', () => {
      const author = tag('author');
      const person = tag('person');
      const fileId = makeFile('a.png');
      tagFile(fileId, author);
      tagFile(fileId, person);
      linkValue(fileId, author, person);
      expect(run('person')).toEqual([fileId]);
    });

    it('resolves a path to the tag under that ancestor only', () => {
      const pet = tag('pet');
      const character = tag('character');
      const mario = tag('mario');
      const plumber = tag('plumber');
      tagOps.createParentTagValue(db, mario, pet);
      tagOps.createParentTagValue(db, plumber, character);

      const marioFile = makeFile('a.png');
      tagFile(marioFile, mario);
      const plumberFile = makeFile('b.png');
      tagFile(plumberFile, plumber);

      expect(run('pet/mario')).toEqual([marioFile]);
      expect(run('character/plumber')).toEqual([plumberFile]);
      expect(run('character/mario')).toEqual([]);
    });
  });

  describe('value filters', () => {
    let cat: number;
    let fileId: number;
    beforeEach(() => {
      cat = tag('cat');
      fileId = makeFile('a.png');
      tagFile(fileId, cat);
    });

    it('cat:mario and cat:"mario" match an exact text value', () => {
      textValue(fileId, cat, 'Mario');
      const substringOnly = makeFile('b.png');
      tagFile(substringOnly, cat);
      textValue(substringOnly, cat, 'A cat named Mario');
      expect(run('cat:mario')).toEqual([fileId]);
      expect(run('cat:"mario"')).toEqual([fileId]);
    });

    it('cat:~mario matches a text value containing the text as a substring', () => {
      textValue(fileId, cat, 'A cat named Mario');
      const exact = makeFile('b.png');
      tagFile(exact, cat);
      textValue(exact, cat, 'mario');
      const other = makeFile('c.png');
      tagFile(other, cat);
      textValue(other, cat, 'a dog');
      expect(run('cat:~mario')).toEqual([fileId, exact].sort());
      expect(run('cat:~"cat named"')).toEqual([fileId]);
    });

    it('cat:orange matches a text value or a tag value', () => {
      const orange = tag('orange');
      textValue(fileId, cat, 'orange');
      const withTag = makeFile('b.png');
      tagFile(withTag, cat);
      tagFile(withTag, orange);
      linkValue(withTag, cat, orange);
      const plain = makeFile('c.png');
      tagFile(plain, cat);
      expect(run('cat:orange')).toEqual([fileId, withTag].sort());
      expect(run('cat:#orange')).toEqual([withTag]);
      expect(run('cat:~orange')).toEqual([fileId]);
    });

    it('page:>4 checks number values only', () => {
      const page = tag('page');
      const four = makeFile('b.png');
      tagFile(four, page);
      numberValue(four, page, 4);
      const nine = makeFile('c.png');
      tagFile(nine, page);
      numberValue(nine, page, 9);
      tagFile(fileId, page);
      textValue(fileId, page, '99');
      expect(run('page:>4')).toEqual([nine]);
      expect(run('page:4')).toEqual([four]);
    });

    it('mario:shorts:blue is sugar for mario:shorts and shorts:blue', () => {
      const mario = tag('mario');
      const shorts = tag('shorts');
      tagFile(fileId, mario);
      tagFile(fileId, shorts);
      linkValue(fileId, mario, shorts);
      textValue(fileId, shorts, 'blue');

      const half = makeFile('b.png');
      tagFile(half, mario);
      tagFile(half, shorts);
      linkValue(half, mario, shorts);

      expect(run('mario:shorts:blue')).toEqual([fileId]);
      expect(run('mario:shorts')).toEqual([fileId, half].sort());
    });

    it('cat:* matches any value on the instance', () => {
      textValue(fileId, cat, 'anything');
      const bare = makeFile('b.png');
      tagFile(bare, cat);
      expect(run('cat:*')).toEqual([fileId]);
      expect(run('description:*')).toEqual([]);
    });

    it('cat?anchor filters by kind, with and without "not"', () => {
      tagOps.createAnchorFileValue(
        db,
        fileId,
        cat,
        { tStart: 1, tEnd: 2, rx: 0, ry: 0, rw: 0.5, rh: 0.5 },
        libraryId,
      );
      const noAnchor = makeFile('b.png');
      tagFile(noAnchor, cat);
      textValue(noAnchor, cat, 'hello');
      const untagged = makeFile('c.png');
      expect(run('cat?anchor')).toEqual([fileId]);
      expect(run('not cat?anchor')).toEqual([noAnchor, untagged].sort());
      expect(() => run('cat?bogus')).toThrow(/Unknown value kind/);
    });

    it('*:person matches files where person is a value under any tag', () => {
      const author = tag('author');
      const person = tag('person');
      const direct = makeFile('b.png');
      tagFile(direct, person);
      tagFile(fileId, author);
      tagFile(fileId, person);
      linkValue(fileId, author, person);
      expect(run('*:person')).toEqual([fileId]);
    });
  });

  describe('boolean operators', () => {
    let cat: number, dog: number;
    let fCat: number, fDog: number, fBoth: number;
    beforeEach(() => {
      cat = tag('cat');
      dog = tag('dog');
      tag('bird');
      fCat = makeFile('cat.png');
      tagFile(fCat, cat);
      fDog = makeFile('dog.png');
      tagFile(fDog, dog);
      fBoth = makeFile('both.png');
      tagFile(fBoth, cat);
      tagFile(fBoth, dog);
    });

    it('intersects juxtaposed terms and explicit "and"', () => {
      expect(run('cat dog')).toEqual([fBoth]);
      expect(run('cat and dog')).toEqual([fBoth]);
    });

    it('"or" unions and binds looser than "and"', () => {
      expect(run('cat or dog')).toEqual([fCat, fDog, fBoth].sort());
      expect(run('bird dog or cat')).toEqual([fCat, fBoth].sort());
    });

    it('supports parentheses and "not"', () => {
      expect(run('bird and (dog or cat)')).toEqual([]);
      expect(run('(cat or dog) not cat')).toEqual([fDog]);
      expect(run('not (cat or dog)')).toEqual([]);
    });

    it('respects visibility: another library neither matches nor leaks', () => {
      const otherLib = libOps.createLibrary(db, 'other', '/data/other');
      const otherCat = tagOps.createTag(db, { alias: 'cat', libraryId: otherLib });
      const otherFile = seedFile(db, {
        libraryId: otherLib,
        path: 'cat.png',
        hash: 'other-hash',
        metadata: null,
      });
      tagOps.tagFile(db, otherFile, otherCat, otherLib);
      expect(run('cat', otherLib)).toEqual([otherFile]);
      expect(run('cat')).toEqual([fCat, fBoth].sort());
    });
  });

  describe('metadata selectors', () => {
    beforeEach(() => {
      makeFile('pic.png', 5 * 1024 * 1024, {
        extension: 'png',
        type: 'image',
        createdAt: Date.parse('2024-01-15'),
        modifiedAt: Date.parse('2024-06-01'),
      });
      makeFile('doc.txt', 512, {
        extension: 'txt',
        type: 'text',
        createdAt: Date.parse('2023-01-01'),
        modifiedAt: Date.parse('2023-02-01'),
      });
    });

    it('filters by extension, type, and size', () => {
      const [png, txt] = run('');
      expect(run('extension:png')).toEqual([png]);
      expect(run('extension:.PNG')).toEqual([png]);
      expect(run('type:text')).toEqual([txt]);
      expect(run('size:>1MB')).toEqual([png]);
      expect(run('size:<1KB')).toEqual([txt]);
    });

    it('filters by location created/modified dates', () => {
      const [png, txt] = run('');
      expect(run('created_at:>2024-01-01')).toEqual([png]);
      expect(run('modified_at:<2024-01-01')).toEqual([txt]);
    });

    it('matches when any location of the file matches', () => {
      const [png, txt] = run('') as [number, number];
      seedLocation(db, png, {
        libraryId,
        path: 'copy.txt',
        metadata: { extension: 'txt', type: 'text', createdAt: null, modifiedAt: null },
      });
      expect(run('type:text')).toEqual([png, txt].sort());
      expect(run('extension:txt')).toEqual([png, txt].sort());
    });

    it('filters by the number of similar entries', () => {
      const one = seedFile(db, { libraryId, path: 's/one.png', hash: 'h-one', metadata: null });
      const two = makeFile('s/two.png');
      const three = makeFile('s/three.png');
      seedLocation(db, two, { libraryId, path: 's/two-b.png', hash: 'h-two-b' });
      seedLocation(db, three, { libraryId, path: 's/three-b.png', hash: 'h-three-b' });
      seedLocation(db, three, { libraryId, path: 's/three-c.png', hash: 'h-three-c' });
      seedLocation(db, one, {
        libraryId,
        path: 's/one-copy.png',
        hash: 'h-one',
      });
      expect(run('similar:*')).toEqual([two, three].sort());
      expect(run('similar:>0')).toEqual([two, three].sort());
      expect(run('similar:>1')).toEqual([three]);
      expect(run('similar:2')).toEqual([three]);
      expect(run('similar:0 dir:s')).toEqual([one]);
      expect(run('not similar:>0 dir:s')).toEqual([one]);
      expect(() => run('similar:abc')).toThrow();
      expect(run('similar')).toEqual([two, three].sort());
      expect(run('not similar dir:s')).toEqual([one]);
    });

    it('filters by the number of other files in a set', () => {
      const a = makeFile('t/a.png');
      const b = makeFile('t/b.png');
      const c = makeFile('t/c.png');
      const d = makeFile('t/d.png');
      const e = makeFile('t/e.png');
      setOps.createSet(db, libraryId, [a, b, c]);
      setOps.createSet(db, libraryId, [c, d]);
      const members = [a, b, c, d].sort();
      expect(run('set dir:t')).toEqual(members);
      expect(run('set:* dir:t')).toEqual(members);
      expect(run('set:>1 dir:t')).toEqual([a, b, c].sort());
      expect(run('set:3 dir:t')).toEqual([c]);
      expect(run('set:0 dir:t')).toEqual([e]);
      expect(run('not set dir:t')).toEqual([e]);
      expect(run('set:<2 dir:t')).toEqual([d, e].sort());
      expect(() => run('set:abc')).toThrow();
    });

    it('filters by directory, subdirectories included', () => {
      const inA = makeFile('photos/2024/a.png');
      const inB = makeFile('photos/b.png');
      const other = makeFile('photosets/c.png');
      const quoted = makeFile('my docs/d.txt');
      expect(run('dir:photos')).toEqual([inA, inB].sort());
      expect(run('dir:photos/')).toEqual([inA, inB].sort());
      expect(run('dir:photos/2024')).toEqual([inA]);
      expect(run('dir:photosets')).toEqual([other]);
      expect(run('dir:"my docs"')).toEqual([quoted]);
      expect(run('not dir:photos dir:photosets')).toEqual([other]);
      expect(run('dir:nothing')).toEqual([]);
    });

    it('rejects malformed directory terms', () => {
      expect(() => run('dir:~photos')).toThrow(/directory path/);
      expect(() => run('dir:>1')).toThrow(/directory path/);
      expect(() => run('dir:../x')).toThrow(/Invalid directory path/);
    });

    it('rejects malformed metadata terms', () => {
      expect(() => run('size')).toThrow(/needs a filter/);
      expect(() => run('size:big')).toThrow(/Invalid size value/);
      expect(() => run('created_at:later')).toThrow(/Invalid created_at/);
      expect(() => run('type?text')).toThrow(/not a tag/);
    });
  });

  describe('commands', () => {
    it('sorts by size, ascending or descending', () => {
      const small = makeFile('a.png', 10);
      const big = makeFile('b.png', 1000);
      expect(search(db, 'sort:size', libraryId).fileIds).toEqual([small, big]);
      expect(search(db, 'sort:-size', libraryId).fileIds).toEqual([big, small]);
    });

    it('matches size and sorts by size through the locations of a file', () => {
      const multi = makeFile('m1.png', 10);
      seedLocation(db, multi, { libraryId, path: 'm2.png', hash: 'm2', size: 5000 });
      const other = makeFile('o.png', 100);
      expect(search(db, 'size:>1KB', libraryId).fileIds).toEqual([multi]);
      expect(search(db, 'size:<50', libraryId).fileIds).toEqual([multi]);
      expect(search(db, 'sort:-size', libraryId).fileIds).toEqual([multi, other]);
      expect(search(db, 'sort:size', libraryId).fileIds).toEqual([other, multi]);
    });

    it('breaks sort ties by file id', () => {
      const a = makeFile('a.png', 10);
      const b = makeFile('b.png', 10);
      const c = makeFile('c.png', 5);
      expect(search(db, 'sort:-size', libraryId).fileIds).toEqual([a, b, c]);
      expect(search(db, 'sort:size', libraryId).fileIds).toEqual([c, a, b]);
    });

    it.each(['size', 'created_at', 'modified_at'])('sorts by %s from an index', (field) => {
      for (const order of [field, `-${field}`]) {
        const { orderBy } = compileSearch(db, `sort:${order}`, libraryId);
        const plan = db
          .prepare(
            `EXPLAIN QUERY PLAN SELECT files.file_id FROM files WHERE files.library_id = ?
             ORDER BY ${[...orderBy, 'files.file_id'].join(', ')} LIMIT 10`,
          )
          .all(libraryId) as { detail: string }[];
        expect(plan[0]!.detail).toContain(`idx_files_sort_${field}`);
      }
    });

    it('counts again after a write, a rollback, and a write inside a transaction', () => {
      const total = () => search(db, 'extension:png', libraryId).total;
      const meta = (path: string) => fileOps.locationMetadata(path, 1, 1);
      expect(total()).toBe(0);
      const a = makeFile('a.png', 10, meta('a.png'));
      expect(total()).toBe(1);
      expect(total()).toBe(1);
      expect(() =>
        db.transaction(() => {
          makeFile('b.png', 10, meta('b.png'));
          expect(total()).toBe(2);
          throw new Error('stop');
        })(),
      ).toThrow('stop');
      expect(total()).toBe(1);
      db.prepare('DELETE FROM files WHERE file_id = ?').run(a);
      expect(total()).toBe(0);
    });

    it('rejects group_by and unknown sort fields', () => {
      expect(() => search(db, 'group_by:type', libraryId)).toThrow(/group_by is not supported/);
      expect(() => search(db, 'sort:name', libraryId)).toThrow(/Unknown sort field/);
    });
  });

  describe('pagination', () => {
    let ids: number[];
    beforeEach(() => {
      const cat = tag('cat');
      ids = [];
      for (let i = 0; i < 5; i++) {
        const fileId = makeFile(`f${i}.png`, 100 - i);
        tagFile(fileId, cat);
        ids.push(fileId);
      }
      makeFile('untagged.png');
    });

    it('returns every match and the total when there is no limit', () => {
      expect(search(db, 'cat', libraryId)).toEqual({ total: 5, fileIds: ids });
    });

    it('returns one page with the total of all matches', () => {
      expect(search(db, 'cat', libraryId, { limit: 2 })).toEqual({
        total: 5,
        fileIds: ids.slice(0, 2),
      });
      expect(search(db, 'cat', libraryId, { limit: 2, offset: 2 })).toEqual({
        total: 5,
        fileIds: ids.slice(2, 4),
      });
      expect(search(db, 'cat', libraryId, { limit: 2, offset: 4 })).toEqual({
        total: 5,
        fileIds: ids.slice(4),
      });
      expect(search(db, 'cat', libraryId, { limit: 2, offset: 10 })).toEqual({
        total: 5,
        fileIds: [],
      });
    });

    it('skips the count when count is false', () => {
      expect(search(db, 'cat', libraryId, { limit: 2, offset: 2, count: false })).toEqual({
        total: null,
        fileIds: ids.slice(2, 4),
      });
    });

    it('does not scan the values of a tag for each file', () => {
      const note = tag('note');
      tagFile(ids[0]!, note);
      textValue(ids[0]!, note, 'blonde hair');
      const statements: string[] = [];
      const prepare = db.prepare.bind(db);
      db.prepare = ((sql: string) => (statements.push(sql), prepare(sql))) as typeof db.prepare;
      expect(search(db, 'note:~blonde', libraryId).fileIds).toEqual([ids[0]]);
      const sql = statements.find((s) => s.includes('ORDER BY'))!;
      const plan = (
        db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(libraryId, note, '%blonde%', -1, 0) as {
          detail: string;
        }[]
      ).map((row) => row.detail);
      expect(plan.some((d) => d.startsWith('LIST SUBQUERY'))).toBe(true);
      expect(plan.some((d) => d.startsWith('CORRELATED'))).toBe(false);
    });

    it('accepts an offset with no limit', () => {
      expect(search(db, 'cat', libraryId, { offset: 3 }).fileIds).toEqual(ids.slice(3));
    });

    it('pages in sort order', () => {
      const reversed = [...ids].reverse();
      expect(search(db, 'cat sort:size', libraryId, { limit: 3 })).toEqual({
        total: 5,
        fileIds: reversed.slice(0, 3),
      });
      expect(search(db, 'cat sort:size', libraryId, { limit: 3, offset: 3 }).fileIds).toEqual(
        reversed.slice(3),
      );
    });

    it('counts every file of the library for an empty query', () => {
      expect(search(db, '', libraryId, { limit: 1 }).total).toBe(6);
      expect(search(db, 'dog', libraryId, { limit: 1 })).toEqual({ total: 0, fileIds: [] });
    });
  });

  describe('parseQuery', () => {
    it('parses an empty query as matching everything', () => {
      expect(parseQuery('')).toEqual({ expr: null, sorts: [], groupBys: [] });
      const a = makeFile('a.png');
      const b = makeFile('b.png');
      expect(run('')).toEqual([a, b].sort());
    });

    it('expands the a:b:c chain sugar into a pair conjunction', () => {
      expect(parseQuery('mario:shorts:blue').expr).toMatchObject({
        type: 'and',
        children: [
          { specifier: { type: 'path', segments: ['mario'] } },
          { specifier: { type: 'path', segments: ['shorts'] } },
        ],
      });
    });

    it('rejects malformed queries', () => {
      for (const bad of [
        'cat?',
        '(cat',
        'cat)',
        'cat:',
        'cat:~',
        '~cat',
        '?dog',
        'a:"b":c',
        'a:~b:c',
        'and cat',
        '"open',
      ]) {
        expect(() => parseQuery(bad), bad).toThrow(SearchSyntaxError);
      }
    });

    it('matches aliases containing punctuation when quoted', () => {
      const alias = tag('has:colon');
      const fileId = makeFile('a.png');
      tagFile(fileId, alias);
      expect(run('"has:colon"')).toEqual([fileId]);
      expect(parseQuery('"has:colon"').expr).toMatchObject({
        specifier: { type: 'path', segments: ['has:colon'] },
      });
    });
  });

  describe('autocomplete', () => {
    const complete = (partial: string, limit?: number, lib: number = libraryId) =>
      autocomplete(db, partial, lib, limit);
    const texts = (partial: string, limit?: number) =>
      complete(partial, limit).completions.map((c) => c.text);
    const tagTexts = (partial: string, limit?: number) =>
      complete(partial, limit)
        .completions.filter((c) => c.kind === 'tag')
        .map((c) => c.text);
    const use = (tagId: number, files: number) => {
      for (let i = 0; i < files; i++) tagFile(makeFile(`use${nextHash}.png`), tagId);
    };

    describe('specifier', () => {
      let cat: number, car: number, carrot: number;
      beforeEach(() => {
        carrot = tag('carrot');
        car = tag('car');
        cat = tag('cat');
        use(cat, 3);
        use(car, 1);
      });

      it('completes tags by alias prefix, most used first', () => {
        const result = complete('ca');
        expect(result.from).toBe(0);
        expect(result.to).toBe(2);
        expect(result.completions).toEqual([
          { text: 'cat', kind: 'tag', tagId: cat, fileCount: 3, parent: null },
          { text: 'car', kind: 'tag', tagId: car, fileCount: 1, parent: null },
          { text: 'carrot', kind: 'tag', tagId: carrot, fileCount: 0, parent: null },
        ]);
      });

      it('carries the tag color when the tag has one', () => {
        tagOps.updateTag(db, car, libraryId, { color: '#ff0000' });
        const byId = new Map(complete('ca').completions.map((c) => [c.tagId, c]));
        expect(byId.get(car)?.color).toBe('#ff0000');
        expect(byId.get(cat)).not.toHaveProperty('color');
      });

      it('matches case-insensitively and on any alias, one completion per tag', () => {
        tagOps.addAlias(db, carrot, 'Karotte', libraryId);
        tagOps.addAlias(db, carrot, 'carota', libraryId);
        expect(tagTexts('CA')).toEqual(['cat', 'car', 'carrot']);
        expect(complete('kar').completions).toMatchObject([{ text: 'Karotte', tagId: carrot }]);
      });

      it('names the primary alias when the match came through a secondary alias', () => {
        tagOps.addAlias(db, carrot, 'Karotte', libraryId);
        expect(complete('kar').completions).toMatchObject([
          { text: 'Karotte', tagId: carrot, primary: 'carrot' },
        ]);
        expect(complete('carro').completions).toMatchObject([
          expect.not.objectContaining({ primary: expect.anything() }),
        ]);
      });

      it('completes only the last term', () => {
        const result = complete('dog and (ca');
        expect(result).toMatchObject({ from: 9, to: 11 });
        expect(tagTexts('dog and (ca')).toEqual(['cat', 'car', 'carrot']);
        expect(complete('cat ')).toMatchObject({ from: 4, to: 4 });
      });

      it('applies the limit', () => {
        expect(tagTexts('ca', 2)).toEqual(['cat', 'car']);
        expect(texts('', 1)).toEqual(['cat']);
      });

      it('offers metadata fields, commands, and keywords that match the prefix', () => {
        tag('sorbet');
        expect(complete('s').completions.slice(0, 4)).toEqual([
          { text: 'size', kind: 'metadata' },
          { text: 'similar', kind: 'metadata' },
          { text: 'set', kind: 'metadata' },
          { text: 'sort:', kind: 'command' },
        ]);
        expect(tagTexts('s')).toEqual(['sorbet']);
        expect(texts('ty')).toEqual(['type']);
        expect(texts('similar:')).toEqual(['*', '>0', '>1', '0']);
        expect(texts('similar:>')).toEqual(['>0', '>1']);
        expect(texts('set:')).toEqual(['*', '>0', '>1', '0']);
        expect(texts('gr')).toEqual(['group_by:']);
        expect(texts('o')).toEqual(['or']);
        expect(texts('cat N')).toEqual(['not']);
        expect(complete('', 50).completions.some((c) => c.kind === 'keyword')).toBe(false);
      });

      it('shows the parent for disambiguation, preferring the primary parent', () => {
        const pet = tag('pet');
        const character = tag('character');
        const nintendo = tag('nintendo');
        const petMario = tag('mario', pet);
        const characterMario = tag('mario', character);
        tagOps.createParentTagValue(db, petMario, nintendo, { primary: true });
        const marios = complete('mar').completions;
        expect(marios).toHaveLength(2);
        expect(marios).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ tagId: petMario, parent: 'nintendo' }),
            expect.objectContaining({ tagId: characterMario, parent: 'character' }),
          ]),
        );
      });

      it('is scoped to the library', () => {
        const otherLib = libOps.createLibrary(db, 'other', '/data/other');
        tagOps.createTag(db, { alias: 'cathedral', libraryId: otherLib });
        expect(tagTexts('cat')).toEqual(['cat']);
        const otherTags = complete('ca', 10, otherLib).completions.filter((c) => c.kind === 'tag');
        expect(otherTags.map((c) => c.text)).toEqual(['cathedral']);
      });
    });

    describe('path segment', () => {
      let pet: number, mario: number, marmot: number, luigi: number;
      beforeEach(() => {
        const animal = tag('animal');
        pet = tag('pet', animal);
        mario = tag('mario', pet);
        marmot = tag('marmot', pet);
        luigi = tag('luigi', mario);
        const character = tag('character');
        tag('mario', character);
        use(marmot, 2);
      });

      it('completes only descendants of the earlier segments', () => {
        const result = complete('pet/ma');
        expect(result).toMatchObject({ from: 4, to: 6 });
        expect(result.completions.map((c) => c.tagId)).toEqual([mario, marmot]);
        expect(result.completions.map((c) => c.text)).toEqual(['mario', 'marmot']);
      });

      it('includes deeper descendants but not the ancestor itself', () => {
        expect(complete('pet/').completions.map((c) => c.tagId)).toEqual([luigi, mario, marmot]);
        expect(complete('animal/pet/lu').completions.map((c) => c.tagId)).toEqual([luigi]);
        expect(complete('animal/l')).toMatchObject({ from: 7 });
        expect(complete('animal/l').completions.map((c) => c.tagId)).toEqual([luigi]);
        expect(complete('animal/p').completions.map((c) => c.tagId)).toEqual([pet]);
      });

      it('returns nothing for an unknown or malformed earlier path', () => {
        expect(complete('nobody/ma').completions).toEqual([]);
        expect(complete('pet//ma').completions).toEqual([]);
        expect(complete('character/pet/ma').completions).toEqual([]);
      });
    });

    describe('value', () => {
      let orange: number;
      beforeEach(() => {
        tag('cat');
        orange = tag('orange');
      });

      it('completes tags after ":"', () => {
        const result = complete('cat:or');
        expect(result).toMatchObject({ from: 4, to: 6 });
        expect(result.completions).toEqual([
          { text: 'orange', kind: 'tag', tagId: orange, fileCount: 0, parent: null },
        ]);
        expect(complete('cat:').completions.map((c) => c.text)).toEqual(['cat', 'orange']);
        tag('not');
        expect(texts('cat:no')).toEqual(['not']);
      });

      it('keeps an explicit "#" prefix', () => {
        expect(complete('cat:#or')).toMatchObject({ from: 5, to: 7 });
        expect(texts('cat:#or')).toEqual(['orange']);
      });

      it('completes a path segment inside a value', () => {
        const color = tag('color');
        const red = tag('red', color);
        expect(complete('cat:color/r')).toMatchObject({ from: 10, to: 11 });
        expect(complete('cat:color/r').completions.map((c) => c.tagId)).toEqual([red]);
      });

      it('offers nothing for comparisons, "~", and "*"', () => {
        expect(complete('cat:>4').completions).toEqual([]);
        expect(complete('cat:~or').completions).toEqual([]);
        expect(complete('cat:*').completions).toEqual([]);
      });

      it('completes location types and extensions after the metadata names', () => {
        makeFile('a.png', 1, {
          extension: 'png',
          type: 'image',
          createdAt: null,
          modifiedAt: null,
        });
        makeFile('b.pdf', 1, {
          extension: 'pdf',
          type: 'document',
          createdAt: null,
          modifiedAt: null,
        });
        const otherLib = libOps.createLibrary(db, 'other', '/data/other');
        seedFile(db, {
          libraryId: otherLib,
          path: 'c.pptx',
          hash: 'other-hash',
          metadata: { extension: 'pptx', type: 'other', createdAt: null, modifiedAt: null },
        });
        expect(complete('type:im')).toMatchObject({
          from: 5,
          completions: [{ text: 'image', kind: 'keyword' }],
        });
        expect(texts('type:')).toEqual(['document', 'image']);
        expect(texts('extension:p')).toEqual(['pdf', 'png']);
        expect(texts('extension:.pn')).toEqual(['png']);
        expect(complete('size:').completions).toEqual([]);
      });
    });

    it('completes directories after "dir:"', () => {
      makeFile('photos/2024/a.png');
      makeFile('photos/2025/b.png');
      makeFile('photos/c.png');
      makeFile('pets/d.png');
      makeFile('my docs/e.txt');
      makeFile('top.png');
      expect(texts('dir:')).toEqual(['"my docs"', 'pets/', 'photos/']);
      expect(complete('dir:ph')).toMatchObject({ from: 4 });
      expect(texts('dir:ph')).toEqual(['photos/']);
      expect(texts('dir:photos/')).toEqual(['photos/2024/', 'photos/2025/']);
      expect(texts('dir:photos/2024')).toEqual(['photos/2024/']);
      expect(texts('dir:photos/x')).toEqual([]);
      expect(texts('dir:"my')).toEqual(['"my docs"']);
      expect(complete('dir:"my')).toMatchObject({ from: 4 });
    });

    it('offers the dir keyword', () => {
      expect(texts('di')).toContain('dir');
    });

    it('completes sort fields after "sort:"', () => {
      tag('size');
      expect(texts('sort:')).toEqual([
        'size',
        'created_at',
        'modified_at',
        '-size',
        '-created_at',
        '-modified_at',
      ]);
      expect(complete('cat sort:-c')).toMatchObject({
        from: 9,
        to: 11,
        completions: [{ text: '-created_at', kind: 'keyword' }],
      });
    });

    it('completes value kinds after "?"', () => {
      tag('cat');
      expect(complete('cat?')).toMatchObject({ from: 4, to: 4 });
      expect(complete('cat?').completions).toEqual([
        { text: 'text', kind: 'valueKind' },
        { text: 'number', kind: 'valueKind' },
        { text: 'tag', kind: 'valueKind' },
        { text: 'anchor', kind: 'valueKind' },
      ]);
      expect(texts('cat?t')).toEqual(['text', 'tag']);
    });

    describe('quoting', () => {
      it('quotes tag text that the tokenizer would split or misread', () => {
        tag('big cat');
        tag('has:colon');
        tag('say "hi" \\o/');
        tag('a/b');
        tag('Not');
        expect(tagTexts('bi')).toEqual(['"big cat"']);
        expect(tagTexts('has')).toEqual(['"has:colon"']);
        expect(tagTexts('say')).toEqual(['"say \\"hi\\" \\\\o/"']);
        expect(tagTexts('a/')).toEqual([]);
        expect(tagTexts('a')).toEqual(['"a/b"']);
        expect(tagTexts('no')).toEqual(['"Not"']);
      });

      it('quotes a tag that the search would read as file information', () => {
        const size = tag('size');
        tag('directory');
        tag('dir');
        tag('set');
        tag('type');
        expect(tagTexts('siz')).toEqual(['"size"']);
        expect(tagTexts('dir')).toEqual(['"dir"', 'directory']);
        expect(tagTexts('se')).toEqual(['"set"']);
        expect(tagTexts('typ')).toEqual(['"type"']);
        const a = makeFile('sized.png');
        tagFile(a, size);
        expect(run(tagTexts('siz')[0]!)).toEqual([a]);
      });

      it('accepts an unterminated quote as a partial quoted word', () => {
        tag('big cat');
        tag('a/b');
        tag('bird');
        expect(complete('dog "bi')).toMatchObject({ from: 4, to: 7 });
        expect(tagTexts('dog "bi')).toEqual(['bird', '"big cat"']);
        expect(tagTexts('"a/')).toEqual(['"a/b"']);
        expect(() => complete('"')).not.toThrow();
        expect(() => complete('cat:"or \\')).not.toThrow();
        expect(complete('"').completions.map((c) => c.text)).toEqual([
          '"a/b"',
          'bird',
          '"big cat"',
        ]);
      });

      it('leaves out path segments that cannot be written unquoted', () => {
        const pet = tag('pet');
        tag('big cat', pet);
        const kitten = tag('kitten', pet);
        expect(complete('pet/').completions.map((c) => c.tagId)).toEqual([kitten]);
      });
    });
  });
});

describe('compileSearch', () => {
  let db: Db;
  let libraryId: number;
  beforeEach(() => {
    db = createTestDb();
    libraryId = libOps.createLibrary(db, 'lib', '/data/lib');
  });
  afterEach(() => db.close());

  it('gives no predicate and no sort for an empty query', () => {
    expect(compileSearch(db, '', libraryId)).toEqual({
      where: null,
      orderBy: [],
      sorts: [],
      sortsFilteredField: false,
    });
  });

  it('compiles a location term to an EXISTS over the locations', () => {
    const compiled = compileSearch(db, 'extension:png', libraryId);
    expect(compiled.where).toEqual({
      sql: `EXISTS (SELECT 1 FROM locations l
          WHERE l.file_id = files.file_id AND l.library_id = ? AND l.extension = ?)`,
      params: [libraryId, 'png'],
    });
  });

  it('compiles the predicate and the sort terms without a tiebreak', () => {
    const cat = tagOps.createTag(db, { alias: 'cat', libraryId });
    const seed = (path: string, hash: string, size: number) =>
      seedFile(db, { libraryId, path, hash, size, metadata: null });
    const small = seed('f0.png', 'h-small', 1);
    const big = seed('f1.png', 'h-big', 9);
    seed('f2.png', 'h-none', 5);
    tagOps.tagFile(db, small, cat, libraryId);
    tagOps.tagFile(db, big, cat, libraryId);

    const compiled = compileSearch(db, 'cat sort:-size', libraryId);
    expect(compiled.orderBy).toEqual(['files.sort_size DESC NULLS LAST']);
    expect(compiled.where).not.toBeNull();
    const rows = db
      .prepare(
        `SELECT file_id FROM files WHERE ${compiled.where!.sql}
         ORDER BY ${compiled.orderBy.join(', ')}`,
      )
      .all(...compiled.where!.params) as { file_id: number }[];
    expect(rows.map((r) => r.file_id)).toEqual([big, small]);
  });

  it('rejects group_by', () => {
    expect(() => compileSearch(db, 'group_by:cat', libraryId)).toThrow(SearchSyntaxError);
  });
});
