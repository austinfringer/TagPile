import type { Db } from './index.ts';

const MAX_DEPTH = 64;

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
