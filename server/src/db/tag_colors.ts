//Color inheritance. A tag with no color of its own (`tags.color IS NULL`) shows the color of
//its parent: the primary parent, else the parent with the oldest parent value. That parent
//can inherit too, so the walk goes up until it finds a color or a root. The color resolves
//at read time, so a change to a parent shows on all its inheriting descendants at once.

import type { Db } from './index.ts';

/** Deepest walk up the parent chain; the parent graph has no cycles, this is a safety stop. */
const MAX_DEPTH = 64;

/** The resolved color of each tag in `tagIds`. A tag maps to null when no tag on its parent
 *  chain has a color (the client then uses the default color). */
export function resolveTagColors(db: Db, tagIds: Iterable<number>): Map<number, string | null> {
  const ids = [...new Set(tagIds)];
  const out = new Map<number, string | null>();
  if (ids.length === 0) return out;
  const rows = db
    .prepare(
      `WITH RECURSIVE chain(start, id, color, depth) AS (
         SELECT t.tag_id, t.tag_id, t.color, 0
         FROM tags t WHERE t.tag_id IN (SELECT value FROM json_each(?))
         UNION ALL
         SELECT c.start, pt.tag_id, pt.color, c.depth + 1
         FROM chain c
         JOIN tags pt ON pt.tag_id = (
           SELECT v.tag_id FROM tag_tag_values v
           JOIN tag_tag_value_parent p ON p.value_id = v.value_id
           WHERE v.subject_tag_id = c.id AND v.kind = 'parent'
           ORDER BY p.is_primary DESC, v.value_id LIMIT 1)
         WHERE c.color IS NULL AND c.depth < ?
       )
       SELECT start, color FROM chain WHERE color IS NOT NULL`,
    )
    .all(JSON.stringify(ids), MAX_DEPTH) as { start: number; color: string }[];
  for (const id of ids) out.set(id, null);
  for (const row of rows) out.set(row.start, row.color);
  return out;
}

/** Replaces `color` with the resolved color and sets `colorInherited` when the tag has no
 *  color of its own. Returns new objects; the input is not changed. */
export function withInheritedColors<T extends { tagId: number; color: string | null }>(
  db: Db,
  items: readonly T[],
): (T & { colorInherited: boolean })[] {
  const need = items.filter((item) => item.color === null).map((item) => item.tagId);
  const resolved = resolveTagColors(db, need);
  return items.map((item) =>
    item.color === null
      ? { ...item, color: resolved.get(item.tagId) ?? null, colorInherited: true }
      : { ...item, colorInherited: false },
  );
}
