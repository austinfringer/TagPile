import type { Db } from './index.ts';

const LINK_RE = /\[\[([^\][\n]+)\]\]/g;
const CODE_RE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g;

export function wikiLinkTargets(markdown: string): string[] {
  const text = markdown.replace(CODE_RE, ' ');
  const targets: string[] = [];
  for (const match of text.matchAll(LINK_RE)) {
    const inner = match[1]!;
    const pipe = inner.indexOf('|');
    const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
    if (target) targets.push(target);
  }
  return targets;
}

export function remapWikiLinkIds(markdown: string, ids: ReadonlyMap<number, number>): string {
  const remap = (text: string) =>
    text.replace(LINK_RE, (whole, inner: string) => {
      const pipe = inner.indexOf('|');
      const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
      const next = /^[1-9]\d*$/.test(target) ? ids.get(Number(target)) : undefined;
      if (next === undefined) return whole;
      return `[[${next}${pipe >= 0 ? inner.slice(pipe) : ''}]]`;
    });
  let out = '';
  let last = 0;
  for (const code of markdown.matchAll(CODE_RE)) {
    out += remap(markdown.slice(last, code.index)) + code[0];
    last = code.index + code[0].length;
  }
  return out + remap(markdown.slice(last));
}

export function resolveWikiLinks(
  db: Db,
  libraryId: number,
  markdown: string,
  selfId: number,
): Set<number> {
  const byId = db.prepare<[number, number], { tag_id: number }>(
    'SELECT tag_id FROM tags WHERE tag_id = ? AND library_id = ?',
  );
  const byAlias = db.prepare<[number, string], { tag_id: number }>(
    'SELECT DISTINCT tag_id FROM aliases WHERE library_id = ? AND lower(text) = lower(?) LIMIT 2',
  );
  const ids = new Set<number>();
  for (const target of new Set(wikiLinkTargets(markdown))) {
    let id: number | undefined;
    if (/^[1-9]\d*$/.test(target)) id = byId.get(Number(target), libraryId)?.tag_id;
    if (id === undefined) {
      const rows = byAlias.all(libraryId, target);
      if (rows.length === 1) id = rows[0]!.tag_id;
    }
    if (id !== undefined && id !== selfId) ids.add(id);
  }
  return ids;
}

export function syncWikiLinks(
  db: Db,
  tagId: number,
  libraryId: number,
  before: string,
  after: string,
): void {
  const old = resolveWikiLinks(db, libraryId, before, tagId);
  const next = resolveWikiLinks(db, libraryId, after, tagId);
  const insert = db.prepare(
    'INSERT OR IGNORE INTO tag_tag_relationships (subject_tag_id, tag_id) VALUES (?, ?)',
  );
  const removeBare = db.prepare(
    `DELETE FROM tag_tag_relationships
      WHERE subject_tag_id = ? AND tag_id = ?
        AND NOT EXISTS (SELECT 1 FROM tag_tag_values v
                         WHERE v.subject_tag_id = tag_tag_relationships.subject_tag_id
                           AND v.tag_id = tag_tag_relationships.tag_id)
        AND NOT EXISTS (SELECT 1 FROM tag_tag_value_tag t
                         WHERE t.subject_tag_id = tag_tag_relationships.subject_tag_id
                           AND t.ref_tag_id = tag_tag_relationships.tag_id)`,
  );
  for (const id of next) if (!old.has(id)) insert.run(tagId, id);
  for (const id of old) if (!next.has(id)) removeBare.run(tagId, id);
}
