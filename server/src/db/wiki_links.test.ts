import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '../test/helpers.ts';
import type { Db } from './index.ts';
import * as libOps from './library_operations.ts';
import * as tagOps from './tagging_operations.ts';
import { wikiLinkTargets } from './wiki_links.ts';

describe('wiki links', () => {
  let db: Db;
  let lib: number;
  beforeEach(() => {
    db = createTestDb();
    lib = libOps.createLibrary(db, 'lib', '/data/lib');
  });
  afterEach(() => db.close());

  const tag = (alias: string, library = lib) => tagOps.createTag(db, { alias, libraryId: library });
  const links = (subject: number) =>
    db
      .prepare<[number], { tag_id: number }>(
        'SELECT tag_id FROM tag_tag_relationships WHERE subject_tag_id = ? ORDER BY tag_id',
      )
      .all(subject)
      .map((row) => row.tag_id);
  const setWiki = (tagId: number, wikiText: string) =>
    tagOps.updateTag(db, tagId, lib, { wikiText });

  it('finds the link targets and skips code', () => {
    expect(wikiLinkTargets('A [[3|Mario]] and [[ pet ]]. `[[no]]`\n```\n[[none]]\n```')).toEqual([
      '3',
      'pet',
    ]);
    expect(wikiLinkTargets('escaped \\[\\[x\\]\\]')).toEqual([]);
  });

  it('adds a relationship for each link, by id or alias, and keeps it on a second save', () => {
    const a = tag('A');
    const b = tag('Bee');
    const c = tag('Cat');
    setWiki(a, `See [[${b}|the bee]] and [[cat]] and [[nobody]] and [[${a}|me]].`);
    expect(links(a)).toEqual([b, c]);
    setWiki(a, `See [[${b}|the bee]] and [[cat]] and more text.`);
    expect(links(a)).toEqual([b, c]);
  });

  it('removes a relationship when its link leaves the wiki', () => {
    const a = tag('A');
    const b = tag('B');
    setWiki(a, '[[B]]');
    expect(links(a)).toEqual([b]);
    setWiki(a, 'No links now.');
    expect(links(a)).toEqual([]);
  });

  it('keeps a relationship that has a value, and one that was there before the link', () => {
    const a = tag('A');
    const parent = tag('Parent');
    const part = tag('Part');
    const valued = tag('Valued');
    const plain = tag('Plain');
    tagOps.createParentTagValue(db, a, parent);
    tagOps.createComponentTagValue(db, a, part);
    setWiki(a, '[[Parent]] [[Part]] [[Valued]] [[Plain]]');
    tagOps.createTextTagValue(db, a, valued, 'note');
    setWiki(a, '');
    expect(links(a)).toEqual([parent, part, valued]);
    expect(links(a)).not.toContain(plain);
  });

  it('ignores a tag of another library and an alias that two tags share', () => {
    const other = libOps.createLibrary(db, 'other', '/data/other');
    const foreign = tag('Foreign', other);
    const a = tag('A');
    const p1 = tag('P1');
    const p2 = tag('P2');
    tagOps.createTag(db, { alias: 'twin', libraryId: lib, parentId: p1 });
    tagOps.createTag(db, { alias: 'twin', libraryId: lib, parentId: p2 });
    setWiki(a, `[[${foreign}]] [[twin]]`);
    expect(links(a)).toEqual([]);
  });

  it('links on create', () => {
    const b = tag('B');
    const a = tagOps.createTag(db, { alias: 'A', libraryId: lib, wikiText: 'About [[B]].' });
    expect(links(a)).toEqual([b]);
  });
});
