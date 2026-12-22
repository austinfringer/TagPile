/** Tag export and import: the tag vocabulary of one library as JSON (docs/tag-export.md).
 *  The export holds the tags, their aliases, color, category flag, wiki, and every tag-tag
 *  relationship with its values. It holds nothing that is attached to a file: no file tags,
 *  file values, exemplars, or file counts. */
import type { Db } from './index.ts';
import { ValidationError } from './errors.ts';
import {
  assertSiblingUnique,
  createComponentTagValue,
  createNumberTagValue,
  createParentTagValue,
  createRefTagValue,
  createTextTagValue,
  tagTag,
  validateAliasText,
} from './tagging_operations.ts';
import { remapWikiLinkIds } from './wiki_links.ts';

export const TAG_EXPORT_FORMAT = 'tagpile-tags';
export const TAG_EXPORT_VERSION = 1;
export const MAX_IMPORT_TAGS = 100_000;

export type TagExportValue =
  | { kind: 'parent'; primary: boolean }
  | { kind: 'component'; recursive: boolean; attributed: boolean }
  | { kind: 'text'; text: string }
  | { kind: 'number'; number: number }
  /** `tag` is the export id of the referenced tag. */
  | { kind: 'tag'; tag: number };

/** The instance of tag `tag` (an export id) on the tag that holds this entry. */
export type TagExportRelationship = { tag: number; values: TagExportValue[] };

export type TagExportAlias = { text: string; primary: boolean; shorthand: boolean };

export type TagExportTag = {
  /** The export id. It is the tag id in the source library; `[[id]]` wiki links use it. */
  id: number;
  aliases: TagExportAlias[];
  isCategory: boolean;
  /** The tag's own color; null inherits from the primary parent. */
  color: string | null;
  wikiText: string;
  relationships: TagExportRelationship[];
};

export type TagExport = {
  format: typeof TAG_EXPORT_FORMAT;
  version: typeof TAG_EXPORT_VERSION;
  exportedAt: string;
  library: string;
  tags: TagExportTag[];
};

export type TagImportResult = {
  tagsCreated: number;
  tagsMatched: number;
  aliasesAdded: number;
  relationshipsAdded: number;
  valuesAdded: number;
};

/** All tags of the library, ordered by id. */
export function exportTags(db: Db, libraryId: number, libraryName: string): TagExport {
  const tagRows = db
    .prepare<
      [number],
      { tag_id: number; is_category: number; color: string | null; wiki_text: string }
    >(`SELECT tag_id, is_category, color, wiki_text FROM tags WHERE library_id = ? ORDER BY tag_id`)
    .all(libraryId);
  const aliasRows = db
    .prepare<[number], { tag_id: number; text: string; is_primary: number; is_shorthand: number }>(
      `SELECT tag_id, text, is_primary, is_shorthand FROM aliases
       WHERE library_id = ? ORDER BY is_primary DESC, alias_id`,
    )
    .all(libraryId);
  const relationshipRows = db
    .prepare<[number], { subject_tag_id: number; tag_id: number }>(
      `SELECT r.subject_tag_id, r.tag_id FROM tag_tag_relationships r
       JOIN tags t ON t.tag_id = r.subject_tag_id
       WHERE t.library_id = ? ORDER BY r.subject_tag_id, r.tag_id`,
    )
    .all(libraryId);
  const valueRows = db
    .prepare<
      [number],
      {
        subject_tag_id: number;
        tag_id: number;
        kind: string;
        text_value: string | null;
        num_value: number | null;
        ref_tag_id: number | null;
        is_primary: number | null;
        recursive: number | null;
        attributed: number | null;
      }
    >(
      `SELECT v.subject_tag_id, v.tag_id, v.kind, tx.text_value, n.num_value, rt.ref_tag_id,
         p.is_primary, c.recursive, c.attributed
       FROM tag_tag_values v
       JOIN tags t ON t.tag_id = v.subject_tag_id
       LEFT JOIN tag_tag_value_text tx ON tx.value_id = v.value_id
       LEFT JOIN tag_tag_value_number n ON n.value_id = v.value_id
       LEFT JOIN tag_tag_value_tag rt ON rt.value_id = v.value_id
       LEFT JOIN tag_tag_value_parent p ON p.value_id = v.value_id
       LEFT JOIN tag_tag_value_component c ON c.value_id = v.value_id
       WHERE t.library_id = ? ORDER BY v.value_id`,
    )
    .all(libraryId);

  const tags = new Map<number, TagExportTag>();
  for (const row of tagRows) {
    tags.set(row.tag_id, {
      id: row.tag_id,
      aliases: [],
      isCategory: row.is_category === 1,
      color: row.color,
      wikiText: row.wiki_text,
      relationships: [],
    });
  }
  for (const row of aliasRows) {
    tags.get(row.tag_id)?.aliases.push({
      text: row.text,
      primary: row.is_primary === 1,
      shorthand: row.is_shorthand === 1,
    });
  }
  const relationships = new Map<string, TagExportRelationship>();
  for (const row of relationshipRows) {
    const relationship: TagExportRelationship = { tag: row.tag_id, values: [] };
    relationships.set(`${row.subject_tag_id}:${row.tag_id}`, relationship);
    tags.get(row.subject_tag_id)?.relationships.push(relationship);
  }
  for (const row of valueRows) {
    const relationship = relationships.get(`${row.subject_tag_id}:${row.tag_id}`);
    if (!relationship) continue;
    switch (row.kind) {
      case 'parent':
        relationship.values.push({ kind: 'parent', primary: row.is_primary === 1 });
        break;
      case 'component':
        relationship.values.push({
          kind: 'component',
          recursive: row.recursive === 1,
          attributed: row.attributed === 1,
        });
        break;
      case 'text':
        if (row.text_value !== null)
          relationship.values.push({ kind: 'text', text: row.text_value });
        break;
      case 'number':
        if (row.num_value !== null) {
          relationship.values.push({ kind: 'number', number: row.num_value });
        }
        break;
      case 'tag':
        if (row.ref_tag_id !== null) relationship.values.push({ kind: 'tag', tag: row.ref_tag_id });
        break;
    }
  }
  return {
    format: TAG_EXPORT_FORMAT,
    version: TAG_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    library: libraryName,
    tags: [...tags.values()],
  };
}

//Parsing

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function fail(where: string, message: string): never {
  throw new ValidationError(`${where}: ${message}`);
}

function parseValue(raw: unknown, where: string, target: number): TagExportValue {
  if (!isObject(raw)) fail(where, 'a value must be an object');
  switch (raw.kind) {
    case 'parent':
      if (typeof raw.primary !== 'boolean') fail(where, 'primary must be a boolean');
      return { kind: 'parent', primary: raw.primary };
    case 'component':
      if (typeof raw.recursive !== 'boolean' || typeof raw.attributed !== 'boolean') {
        fail(where, 'recursive and attributed must be booleans');
      }
      return { kind: 'component', recursive: raw.recursive, attributed: raw.attributed };
    case 'text':
      if (typeof raw.text !== 'string' || raw.text === '') {
        fail(where, 'text must be a non-empty string');
      }
      return { kind: 'text', text: raw.text };
    case 'number':
      if (typeof raw.number !== 'number' || !Number.isFinite(raw.number)) {
        fail(where, 'number must be a finite number');
      }
      return { kind: 'number', number: raw.number };
    case 'tag':
      if (!isId(raw.tag)) fail(where, 'tag must be a positive integer');
      if (raw.tag === target) fail(where, 'a tag value cannot point at its own relationship');
      return { kind: 'tag', tag: raw.tag };
    default:
      fail(where, "kind must be one of 'parent', 'component', 'text', 'number', 'tag'");
  }
}

function parseTag(raw: unknown, index: number): TagExportTag {
  const where = `tags[${index}]`;
  if (!isObject(raw)) fail(where, 'a tag must be an object');
  if (!isId(raw.id)) fail(where, 'id must be a positive integer');
  const id = raw.id;
  if (!Array.isArray(raw.aliases) || raw.aliases.length === 0) {
    fail(where, 'aliases must be a non-empty array');
  }
  const aliases: TagExportAlias[] = [];
  for (const alias of raw.aliases as unknown[]) {
    if (!isObject(alias)) fail(where, 'an alias must be an object');
    let text: string;
    try {
      text = validateAliasText(alias.text);
    } catch (err) {
      fail(where, (err as Error).message);
    }
    if (aliases.some((a) => a.text === text)) continue;
    aliases.push({ text, primary: alias.primary === true, shorthand: alias.shorthand === true });
  }
  //Exactly one primary alias, and at most one shorthand: the first one flagged wins.
  const primaryIndex = Math.max(
    0,
    aliases.findIndex((a) => a.primary),
  );
  aliases.forEach((a, i) => (a.primary = i === primaryIndex));
  const shorthandIndex = aliases.findIndex((a) => a.shorthand);
  aliases.forEach((a, i) => (a.shorthand = i === shorthandIndex));
  aliases.unshift(...aliases.splice(primaryIndex, 1));

  if (raw.isCategory !== undefined && typeof raw.isCategory !== 'boolean') {
    fail(where, 'isCategory must be a boolean');
  }
  if (raw.color !== undefined && raw.color !== null && typeof raw.color !== 'string') {
    fail(where, 'color must be a string or null');
  }
  if (raw.wikiText !== undefined && typeof raw.wikiText !== 'string') {
    fail(where, 'wikiText must be a string');
  }
  if (raw.relationships !== undefined && !Array.isArray(raw.relationships)) {
    fail(where, 'relationships must be an array');
  }
  const relationships: TagExportRelationship[] = [];
  for (const rel of (raw.relationships ?? []) as unknown[]) {
    if (!isObject(rel)) fail(where, 'a relationship must be an object');
    if (!isId(rel.tag)) fail(where, 'relationship tag must be a positive integer');
    if (rel.tag === id) fail(where, 'a tag cannot have a relationship to itself');
    if (relationships.some((r) => r.tag === rel.tag)) {
      fail(where, `more than one relationship to tag ${rel.tag}`);
    }
    if (rel.values !== undefined && !Array.isArray(rel.values)) {
      fail(where, 'relationship values must be an array');
    }
    const target = rel.tag;
    const values = ((rel.values ?? []) as unknown[]).map((v) => parseValue(v, where, target));
    if (values.filter((v) => v.kind === 'parent').length > 1) {
      fail(where, 'a relationship has at most one parent value');
    }
    if (values.filter((v) => v.kind === 'component').length > 1) {
      fail(where, 'a relationship has at most one component value');
    }
    relationships.push({ tag: target, values });
  }
  return {
    id,
    aliases,
    isCategory: raw.isCategory === true,
    color: typeof raw.color === 'string' && raw.color.trim() !== '' ? raw.color.trim() : null,
    wikiText: typeof raw.wikiText === 'string' ? raw.wikiText : '',
    relationships,
  };
}

/** Checks the shape of an export and that every reference names a tag of the export.
 *  Throws ValidationError. */
export function parseTagExport(raw: unknown): TagExportTag[] {
  if (!isObject(raw)) throw new ValidationError('The tag export must be a JSON object');
  if (raw.format !== TAG_EXPORT_FORMAT) {
    throw new ValidationError(`format must be "${TAG_EXPORT_FORMAT}"`);
  }
  if (raw.version !== TAG_EXPORT_VERSION) {
    throw new ValidationError(`Unsupported tag export version: ${String(raw.version)}`);
  }
  if (!Array.isArray(raw.tags)) throw new ValidationError('tags must be an array');
  if (raw.tags.length > MAX_IMPORT_TAGS) {
    throw new ValidationError(`An import holds at most ${MAX_IMPORT_TAGS} tags`);
  }
  const tags = (raw.tags as unknown[]).map(parseTag);
  const ids = new Set<number>();
  for (const tag of tags) {
    if (ids.has(tag.id)) throw new ValidationError(`Tag id ${tag.id} is used more than once`);
    ids.add(tag.id);
  }
  for (const tag of tags) {
    for (const rel of tag.relationships) {
      if (!ids.has(rel.tag)) {
        throw new ValidationError(`Tag ${tag.id} has a relationship to unknown tag ${rel.tag}`);
      }
      for (const value of rel.values) {
        if (value.kind === 'tag' && !ids.has(value.tag)) {
          throw new ValidationError(
            `Tag ${tag.id} has a value that points at unknown tag ${value.tag}`,
          );
        }
      }
    }
  }
  return tags;
}

//Import

/** The export id of the tag's primary parent: the parent value marked primary, else the
 *  first parent. Null for a root. */
function primaryParentOf(tag: TagExportTag): number | null {
  const parents = tag.relationships.filter((r) => r.values.some((v) => v.kind === 'parent'));
  const primary = parents.find((r) => r.values.some((v) => v.kind === 'parent' && v.primary));
  return (primary ?? parents[0])?.tag ?? null;
}

/** Orders the tags so that each primary parent comes before its children. Throws
 *  ValidationError when the primary parents make a cycle. */
function parentFirstOrder(tags: TagExportTag[]): TagExportTag[] {
  const byId = new Map(tags.map((t) => [t.id, t]));
  const state = new Map<number, 'visiting' | 'done'>();
  const order: TagExportTag[] = [];
  for (const start of tags) {
    //An explicit stack: a deep hierarchy must not overflow the call stack.
    const chain: TagExportTag[] = [];
    let tag: TagExportTag | undefined = start;
    while (tag && state.get(tag.id) !== 'done') {
      if (state.get(tag.id) === 'visiting') {
        throw new ValidationError(`The parents of tag ${tag.id} make a cycle`);
      }
      state.set(tag.id, 'visiting');
      chain.push(tag);
      const parentId = primaryParentOf(tag);
      tag = parentId === null ? undefined : byId.get(parentId);
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      state.set(chain[i]!.id, 'done');
      order.push(chain[i]!);
    }
  }
  return order;
}

/** Adds the tags of an export to the library, in one transaction: an error changes nothing.
 *
 *  A tag of the export matches a tag of the library when the library tag has the primary
 *  alias of the export tag among its aliases and sits in the same place: under the matched
 *  primary parent, or among the roots when the export tag has no parent. Alias text is
 *  unique among siblings, so at most one tag matches. A matched tag keeps its color,
 *  category flag, and wiki; it gets the aliases, relationships, and values that it does
 *  not have. Every other tag is created with all of its data. Wiki links of the form
 *  `[[id]]` and `[[id|label]]` are rewritten to the new ids. */
export function importTags(db: Db, libraryId: number, raw: unknown): TagImportResult {
  const tags = parseTagExport(raw);
  const result: TagImportResult = {
    tagsCreated: 0,
    tagsMatched: 0,
    aliasesAdded: 0,
    relationshipsAdded: 0,
    valuesAdded: 0,
  };

  const matchUnderParent = db.prepare<[number, string, number], { tag_id: number }>(
    `SELECT a.tag_id FROM aliases a
     JOIN tag_tag_values v ON v.subject_tag_id = a.tag_id AND v.kind = 'parent' AND v.tag_id = ?
     WHERE a.text = ? AND a.library_id = ? LIMIT 1`,
  );
  const matchAmongRoots = db.prepare<[string, number], { tag_id: number }>(
    `SELECT a.tag_id FROM aliases a
     WHERE a.text = ? AND a.library_id = ?
       AND NOT EXISTS (
         SELECT 1 FROM tag_tag_values v WHERE v.subject_tag_id = a.tag_id AND v.kind = 'parent'
       )
     LIMIT 1`,
  );
  const insertTag = db.prepare(
    `INSERT INTO tags (library_id, is_category, color, wiki_text, created_at, updated_at)
     VALUES (?, ?, ?, '', ?, ?)`,
  );
  const insertAlias = db.prepare(
    `INSERT INTO aliases (tag_id, library_id, text, is_primary, is_shorthand) VALUES (?, ?, ?, ?, ?)`,
  );
  const insertSelfAncestor = db.prepare(
    `INSERT INTO tag_ancestors (ancestor_id, descendant_id) VALUES (?, ?)`,
  );
  const aliasTexts = db.prepare<[number], { text: string; is_shorthand: number }>(
    `SELECT text, is_shorthand FROM aliases WHERE tag_id = ?`,
  );
  const relationshipExists = db.prepare(
    `SELECT 1 FROM tag_tag_relationships WHERE subject_tag_id = ? AND tag_id = ?`,
  );
  const valuesOf = db.prepare<
    [number, number],
    {
      kind: string;
      text_value: string | null;
      num_value: number | null;
      ref_tag_id: number | null;
    }
  >(
    `SELECT v.kind, tx.text_value, n.num_value, rt.ref_tag_id
     FROM tag_tag_values v
     LEFT JOIN tag_tag_value_text tx ON tx.value_id = v.value_id
     LEFT JOIN tag_tag_value_number n ON n.value_id = v.value_id
     LEFT JOIN tag_tag_value_tag rt ON rt.value_id = v.value_id
     WHERE v.subject_tag_id = ? AND v.tag_id = ?`,
  );
  const hasPrimaryParent = db.prepare(
    `SELECT 1 FROM tag_tag_value_parent WHERE subject_tag_id = ? AND is_primary = 1`,
  );
  const setWiki = db.prepare(`UPDATE tags SET wiki_text = ? WHERE tag_id = ?`);

  db.transaction(() => {
    const idMap = new Map<number, number>();
    const created = new Set<number>();

    //1. Match or create each tag with its aliases. The parent edges come in step 2, so
    //   the sibling checks run there and in step 4.
    for (const tag of parentFirstOrder(tags)) {
      const primary = tag.aliases[0]!.text;
      const parentExportId = primaryParentOf(tag);
      const parentId = parentExportId === null ? null : idMap.get(parentExportId)!;
      const match =
        parentId === null
          ? matchAmongRoots.get(primary, libraryId)
          : created.has(parentId)
            ? undefined
            : matchUnderParent.get(parentId, primary, libraryId);
      if (match) {
        idMap.set(tag.id, match.tag_id);
        result.tagsMatched++;
        const existing = aliasTexts.all(match.tag_id);
        const hasShorthand = existing.some((a) => a.is_shorthand === 1);
        for (const alias of tag.aliases) {
          if (existing.some((a) => a.text === alias.text)) continue;
          insertAlias.run(
            match.tag_id,
            libraryId,
            alias.text,
            0,
            alias.shorthand && !hasShorthand ? 1 : 0,
          );
          result.aliasesAdded++;
        }
        continue;
      }
      const at = new Date().toISOString();
      const newId = Number(
        insertTag.run(libraryId, tag.isCategory ? 1 : 0, tag.color, at, at).lastInsertRowid,
      );
      insertSelfAncestor.run(newId, newId);
      for (const alias of tag.aliases) {
        insertAlias.run(
          newId,
          libraryId,
          alias.text,
          alias.primary ? 1 : 0,
          alias.shorthand ? 1 : 0,
        );
      }
      idMap.set(tag.id, newId);
      created.add(newId);
      result.tagsCreated++;
    }

    //2. Relationships and values. Each one is added when the library does not have it.
    for (const tag of tags) {
      const subject = idMap.get(tag.id)!;
      for (const rel of tag.relationships) {
        const target = idMap.get(rel.tag)!;
        if (subject === target) continue;
        if (!relationshipExists.get(subject, target)) {
          tagTag(db, subject, target);
          result.relationshipsAdded++;
        }
        for (const value of rel.values) {
          const existing = valuesOf.all(subject, target);
          switch (value.kind) {
            case 'parent':
              if (existing.some((v) => v.kind === 'parent')) break;
              createParentTagValue(db, subject, target, {
                primary: value.primary && !hasPrimaryParent.get(subject),
              });
              result.valuesAdded++;
              break;
            case 'component':
              if (existing.some((v) => v.kind === 'component')) break;
              createComponentTagValue(db, subject, target, {
                recursive: value.recursive,
                attributed: value.attributed,
              });
              result.valuesAdded++;
              break;
            case 'text':
              if (existing.some((v) => v.kind === 'text' && v.text_value === value.text)) break;
              createTextTagValue(db, subject, target, value.text);
              result.valuesAdded++;
              break;
            case 'number':
              if (existing.some((v) => v.kind === 'number' && v.num_value === value.number)) break;
              createNumberTagValue(db, subject, target, value.number);
              result.valuesAdded++;
              break;
            case 'tag': {
              const ref = idMap.get(value.tag)!;
              if (ref === target || ref === subject) break;
              if (existing.some((v) => v.kind === 'tag' && v.ref_tag_id === ref)) break;
              if (!relationshipExists.get(subject, ref)) result.relationshipsAdded++;
              createRefTagValue(db, subject, target, ref);
              result.valuesAdded++;
              break;
            }
          }
        }
      }
    }

    //3. Wikis of the created tags, with the `[[id]]` links moved to the new ids. The
    //   relationships of the links came in step 2, so no link sync runs here.
    for (const tag of tags) {
      const newId = idMap.get(tag.id)!;
      if (created.has(newId) && tag.wikiText) {
        setWiki.run(remapWikiLinkIds(tag.wikiText, idMap), newId);
      }
    }

    //4. Alias text stays unique among siblings, also for the tags that stayed roots.
    for (const tag of tags) {
      const id = idMap.get(tag.id)!;
      assertSiblingUnique(
        db,
        id,
        aliasTexts.all(id).map((a) => a.text),
      );
    }
  })();
  return result;
}
