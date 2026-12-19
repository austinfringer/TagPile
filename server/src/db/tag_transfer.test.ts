import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '../test/helpers.ts';
import type { Db } from './index.ts';
import * as libOps from './library_operations.ts';
import * as tagOps from './tagging_operations.ts';
import { ConflictError, ValidationError } from './errors.ts';
import { exportTags, importTags, type TagExport } from './tag_transfer.ts';
import { remapWikiLinkIds } from './wiki_links.ts';

describe('tag export and import', () => {
  let db: Db;
  let libA: number;
  let libB: number;

  beforeEach(() => {
    db = createTestDb();
    libA = libOps.createLibrary(db, 'A', '/data/a');
    libB = libOps.createLibrary(db, 'B', '/data/b');
  });
  afterEach(() => db.close());

  const create = (alias: string, libraryId = libA, extra = {}) =>
    tagOps.createTag(db, { alias, libraryId, ...extra });
  const byName = (libraryId: number, alias: string) =>
    tagOps.searchTagByAlias(db, alias, libraryId)!.tag_id;

  /** A library with a hierarchy, aliases, a component, values, a wiki link and a file. */
  function seed() {
    const people = create('People', libA, { isCategory: true, color: '#112233' });
    const actor = create('Actor', libA, { parentId: people });
    const alice = create('Alice', libA, { parentId: actor });
    tagOps.addAlias(db, alice, 'Ali', libA);
    tagOps.setAliasShorthand(db, alice, 'Ali', libA);
    const extra = create('Extra', libA);
    tagOps.createParentTagValue(db, alice, extra);
    const hat = create('Hat');
    const red = create('Red');
    tagOps.createComponentTagValue(db, alice, hat, { recursive: true, attributed: false });
    tagOps.createTextTagValue(db, alice, hat, 'blue');
    tagOps.createNumberTagValue(db, alice, hat, 3.5);
    tagOps.createRefTagValue(db, alice, hat, red);
    tagOps.updateTag(db, actor, libA, { wikiText: `See [[${hat}|the hat]] and [[Red]].` });
    //File data must not go into the export.
    const fileId = Number(
      db.prepare(`INSERT INTO files (file_hash, size) VALUES ('h1', 1)`).run().lastInsertRowid,
    );
    db.prepare(
      `INSERT INTO locations (file_id, library_id, path, last_seen) VALUES (?, ?, 'a.jpg', 0)`,
    ).run(fileId, libA);
    tagOps.tagFile(db, fileId, alice, libA);
    return { people, actor, alice, extra, hat, red };
  }

  it('exports tags, aliases, relationships and values, but no file data', () => {
    const { alice, hat, red, actor, extra } = seed();
    const data = exportTags(db, libA, 'A');
    expect(data.format).toBe('tagpile-tags');
    expect(data.version).toBe(1);
    expect(data.library).toBe('A');
    expect(data.tags).toHaveLength(6);
    const exported = data.tags.find((t) => t.id === alice)!;
    expect(exported).not.toHaveProperty('fileCount');
    expect(exported.aliases).toEqual([
      { text: 'Alice', primary: true, shorthand: false },
      { text: 'Ali', primary: false, shorthand: true },
    ]);
    const relTo = (id: number) => exported.relationships.find((r) => r.tag === id)!;
    expect(relTo(actor).values).toEqual([{ kind: 'parent', primary: false }]);
    expect(relTo(extra).values).toEqual([{ kind: 'parent', primary: false }]);
    expect(relTo(hat).values).toEqual([
      { kind: 'component', recursive: true, attributed: false },
      { kind: 'text', text: 'blue' },
      { kind: 'number', number: 3.5 },
      { kind: 'tag', tag: red },
    ]);
    expect(relTo(red).values).toEqual([]);
    expect(JSON.stringify(data)).not.toContain('a.jpg');
  });

  it('reads an export back into an empty library with the same structure', () => {
    seed();
    const data = JSON.parse(JSON.stringify(exportTags(db, libA, 'A'))) as TagExport;
    const result = importTags(db, libB, data);
    expect(result).toMatchObject({ tagsCreated: 6, tagsMatched: 0 });

    const again = exportTags(db, libB, 'B');
    //Same shape after the ids are replaced by primary alias names.
    const normalize = (d: TagExport) => {
      const names = new Map(d.tags.map((t) => [t.id, t.aliases[0]!.text]));
      return d.tags
        .map((t) => ({
          ...t,
          id: names.get(t.id),
          wikiText: t.wikiText.replace(/\[\[(\d+)/g, (_m, id) => `[[${names.get(Number(id))}`),
          relationships: t.relationships
            .map((r) => ({
              tag: names.get(r.tag),
              values: r.values.map((v) => (v.kind === 'tag' ? { ...v, tag: names.get(v.tag) } : v)),
            }))
            .sort((x, y) => String(x.tag).localeCompare(String(y.tag))),
        }))
        .sort((x, y) => String(x.id).localeCompare(String(y.id)));
    };
    expect(normalize(again)).toEqual(normalize(data));

    //The closure follows the imported parents, and the wiki link points at the new tag.
    const alice = byName(libB, 'Alice');
    const people = byName(libB, 'People');
    const ancestors = tagOps.getTagDetail(db, alice, libB).ancestors.map((a) => a.tagId);
    expect(ancestors).toContain(people);
    const actor = byName(libB, 'Actor');
    expect(tagOps.getTag(db, actor)!.wiki_text).toBe(
      `See [[${byName(libB, 'Hat')}|the hat]] and [[Red]].`,
    );
    expect(tagOps.getTag(db, people)!.color).toBe('#112233');
    expect(tagOps.getTag(db, people)!.is_category).toBe(1);
    expect(tagOps.getTag(db, alice)!.file_count).toBe(0);
  });

  it('merges into matching tags and adds only what is missing', () => {
    seed();
    const data = exportTags(db, libA, 'A');
    const first = importTags(db, libA, data);
    expect(first).toEqual({
      tagsCreated: 0,
      tagsMatched: 6,
      aliasesAdded: 0,
      relationshipsAdded: 0,
      valuesAdded: 0,
    });

    //A library that has part of the vocabulary.
    const people = create('People', libB, { color: '#000000' });
    create('Actor', libB, { parentId: people });
    const result = importTags(db, libB, data);
    expect(result.tagsMatched).toBe(2);
    expect(result.tagsCreated).toBe(4);
    //A matched tag keeps its own fields.
    expect(tagOps.getTag(db, people)!.color).toBe('#000000');
    expect(tagOps.getTag(db, people)!.is_category).toBe(0);
  });

  it('does not match a tag with the same name in another place', () => {
    const parent = create('Animals', libB);
    create('Cat', libB, { parentId: parent });
    const data: TagExport = {
      format: 'tagpile-tags',
      version: 1,
      exportedAt: '',
      library: 'x',
      tags: [
        {
          id: 1,
          aliases: [{ text: 'Cat', primary: true, shorthand: false }],
          isCategory: false,
          color: null,
          wikiText: '',
          relationships: [],
        },
      ],
    };
    expect(importTags(db, libB, data)).toMatchObject({ tagsCreated: 1, tagsMatched: 0 });
  });

  it('changes nothing when the import fails', () => {
    const animals = create('Animals', libB);
    create('Kitty', libB, { parentId: animals });
    const before = exportTags(db, libB, 'B');
    const data = {
      format: 'tagpile-tags',
      version: 1,
      tags: [
        { id: 1, aliases: [{ text: 'Animals', primary: true }] },
        { id: 2, aliases: [{ text: 'Plants', primary: true }] },
        //Matches nothing under Animals by its name, but its alias clashes with Kitty.
        {
          id: 3,
          aliases: [{ text: 'Cat', primary: true }, { text: 'Kitty' }],
          relationships: [{ tag: 1, values: [{ kind: 'parent', primary: true }] }],
        },
      ],
    };
    expect(() => importTags(db, libB, data)).toThrow(ConflictError);
    expect({ ...exportTags(db, libB, 'B'), exportedAt: '' }).toEqual({
      ...before,
      exportedAt: '',
    });
  });

  it('rejects a malformed export', () => {
    const bad = (tags: unknown, extra = {}) =>
      importTags(db, libB, { format: 'tagpile-tags', version: 1, tags, ...extra });
    expect(() => importTags(db, libB, null)).toThrow(ValidationError);
    expect(() => bad([], { format: 'other' })).toThrow(/format/);
    expect(() => bad([], { version: 2 })).toThrow(/version/);
    expect(() => bad([{ id: 1, aliases: [] }])).toThrow(/aliases/);
    expect(() =>
      bad([
        { id: 1, aliases: [{ text: 'a' }] },
        { id: 1, aliases: [{ text: 'b' }] },
      ]),
    ).toThrow(/more than once/);
    expect(() => bad([{ id: 1, aliases: [{ text: 'a' }], relationships: [{ tag: 9 }] }])).toThrow(
      /unknown tag 9/,
    );
    expect(() =>
      bad([
        {
          id: 1,
          aliases: [{ text: 'a' }],
          relationships: [{ tag: 2, values: [{ kind: 'parent', primary: true }] }],
        },
        {
          id: 2,
          aliases: [{ text: 'b' }],
          relationships: [{ tag: 1, values: [{ kind: 'parent', primary: true }] }],
        },
      ]),
    ).toThrow(/cycle/);
    expect(tagOps.listTags(db, libB, { q: '', limit: 10, offset: 0 }).total).toBe(0);
  });

  it('rewrites only id links outside code', () => {
    const map = new Map([[5, 50]]);
    expect(remapWikiLinkIds('[[5]] [[5|five]] [[6]] [[Five]] `[[5]]`', map)).toBe(
      '[[50]] [[50|five]] [[6]] [[Five]] `[[5]]`',
    );
  });
});
