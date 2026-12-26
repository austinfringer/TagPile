import type { Db } from './index.ts';
import { ValidationError } from './errors.ts';
import { inClause } from './library_operations.ts';
import { deleteSetIfEmpty, setIdsOfFile } from './file_operations.ts';

type Row = Record<string, unknown>;

export type FilesSnapshot = {
  libraryId: number;
  files: {
    fileId: number;
    coverLocationId: number | null;
    locationIds: number[];
    relationships: Row[];
    values: { row: Row; payload: Row | null }[];
    exemplars: Row[];
    previews: Row[];
    sets: { set_id: number; created_at: string }[];
  }[];
  candidates: Row[];
  tags: { tag_id: number; created_at: string }[];
  others: { fileId: number; locationIds: number[] }[];
};

const PAYLOAD_TABLE: Record<string, string> = {
  text: 'file_tag_value_text',
  number: 'file_tag_value_number',
  anchor: 'file_tag_value_anchor',
  tag: 'file_tag_value_tag',
};

function locationIdsOf(db: Db, fileId: number): number[] {
  return (
    db.prepare('SELECT location_id FROM locations WHERE file_id = ?').all(fileId) as {
      location_id: number;
    }[]
  ).map((r) => r.location_id);
}

export function snapshotFiles(
  db: Db,
  libraryId: number,
  fileIds: readonly number[],
): FilesSnapshot {
  const { sql, params } = inClause(fileIds);
  const files = fileIds.map((fileId) => {
    const file = db
      .prepare('SELECT cover_location_id FROM files WHERE file_id = ? AND library_id = ?')
      .get(fileId, libraryId) as { cover_location_id: number | null } | undefined;
    if (!file) throw new ValidationError('Every file must belong to this library');
    const values = (
      db.prepare('SELECT * FROM file_tag_values WHERE file_id = ?').all(fileId) as Row[]
    ).map((row) => {
      const table = PAYLOAD_TABLE[String(row.kind)];
      const payload = table
        ? ((db.prepare(`SELECT * FROM ${table} WHERE value_id = ?`).get(row.value_id) as
            Row | undefined) ?? null)
        : null;
      return { row, payload };
    });
    return {
      fileId,
      coverLocationId: file.cover_location_id,
      locationIds: locationIdsOf(db, fileId),
      relationships: db
        .prepare('SELECT * FROM file_tag_relationships WHERE file_id = ?')
        .all(fileId) as Row[],
      values,
      exemplars: db.prepare('SELECT * FROM tag_exemplars WHERE file_id = ?').all(fileId) as Row[],
      previews: db.prepare('SELECT * FROM folder_previews WHERE file_id = ?').all(fileId) as Row[],
      sets: db
        .prepare(
          `SELECT m.set_id, s.created_at FROM file_set_members m
           JOIN file_sets s ON s.set_id = m.set_id WHERE m.file_id = ?`,
        )
        .all(fileId) as { set_id: number; created_at: string }[],
    };
  });
  const candidates = db
    .prepare(
      `SELECT * FROM similar_candidates
       WHERE library_id = ? AND (file_a IN (${sql}) OR file_b IN (${sql}))`,
    )
    .all(libraryId, ...params, ...params) as Row[];
  const tagIds = new Set(
    files.flatMap((f) => [...f.relationships, ...f.exemplars].map((r) => Number(r.tag_id))),
  );
  const tagCreatedAt = db.prepare('SELECT tag_id, created_at FROM tags WHERE tag_id = ?');
  const tags = [...tagIds].map(
    (tagId) => tagCreatedAt.get(tagId) as { tag_id: number; created_at: string },
  );
  const otherIds = new Set(candidates.flatMap((c) => [Number(c.file_a), Number(c.file_b)]));
  for (const fileId of fileIds) otherIds.delete(fileId);
  const others = [...otherIds].map((fileId) => ({
    fileId,
    locationIds: locationIdsOf(db, fileId),
  }));
  return { libraryId, files, candidates, tags, others };
}

function insertRow(db: Db, table: string, row: Row, override: Row = {}): number {
  const data = { ...row, ...override };
  const columns = Object.keys(data);
  return Number(
    db
      .prepare(
        `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      )
      .run(...columns.map((c) => data[c] as never)).lastInsertRowid,
  );
}

export function restoreFiles(db: Db, snapshot: FilesSnapshot): number {
  return db.transaction(() => {
    const { libraryId } = snapshot;
    const ids = snapshot.files.map((f) => f.fileId);
    const { sql, params } = inClause(ids);
    const alive = db
      .prepare(`SELECT file_id FROM files WHERE library_id = ? AND file_id IN (${sql})`)
      .all(libraryId, ...params) as { file_id: number }[];
    if (alive.length !== 1) throw new ValidationError('The merge cannot be undone any more');
    const survivor = alive[0]!.file_id;
    const onFile = db.prepare('SELECT 1 FROM locations WHERE location_id = ? AND file_id = ?');
    if (snapshot.files.some((f) => f.locationIds.some((id) => !onFile.get(id, survivor)))) {
      throw new ValidationError('The merge cannot be undone any more');
    }

    const touched = new Set<number>(
      (
        db.prepare(`SELECT tag_id FROM file_tag_relationships WHERE file_id = ?`).all(survivor) as {
          tag_id: number;
        }[]
      ).map((r) => r.tag_id),
    );
    for (const file of snapshot.files) {
      for (const r of file.relationships) touched.add(Number(r.tag_id));
    }

    db.prepare('DELETE FROM file_tag_relationships WHERE file_id = ?').run(survivor);
    db.prepare('DELETE FROM tag_exemplars WHERE file_id = ?').run(survivor);
    db.prepare('DELETE FROM folder_previews WHERE file_id = ?').run(survivor);
    const survivorSets = setIdsOfFile(db, survivor);
    db.prepare('DELETE FROM file_set_members WHERE file_id = ?').run(survivor);
    db.prepare(
      `DELETE FROM similar_candidates WHERE library_id = ? AND (file_a IN (${sql}) OR file_b IN (${sql}))`,
    ).run(libraryId, ...params, ...params);

    const tagAlive = db.prepare('SELECT 1 FROM tags WHERE tag_id = ? AND created_at = ?');
    const liveTags = new Set(
      snapshot.tags.filter((t) => tagAlive.get(t.tag_id, t.created_at)).map((t) => t.tag_id),
    );
    const live = (tagId: unknown) => liveTags.has(Number(tagId));

    const userAlive = db.prepare('SELECT 1 FROM users WHERE id = ?');
    const rejoin = db.prepare(
      `INSERT INTO file_set_members (set_id, file_id)
       SELECT set_id, ? FROM file_sets WHERE set_id = ? AND created_at = ?`,
    );
    for (const file of snapshot.files) {
      if (file.fileId !== survivor) {
        insertRow(db, 'files', { file_id: file.fileId, library_id: libraryId });
      }
      const move = db.prepare('UPDATE locations SET file_id = ? WHERE location_id = ?');
      for (const id of file.locationIds) move.run(file.fileId, id);
      db.prepare(
        `UPDATE files SET cover_location_id =
           (SELECT location_id FROM locations WHERE location_id = ? AND file_id = ?)
         WHERE file_id = ?`,
      ).run(file.coverLocationId, file.fileId, file.fileId);

      for (const r of file.relationships) {
        if (live(r.tag_id)) insertRow(db, 'file_tag_relationships', r);
      }
      for (const { row, payload } of file.values) {
        if (!live(row.tag_id) || (row.kind === 'tag' && !live(payload?.ref_tag_id))) continue;
        const valueId = insertRow(db, 'file_tag_values', row, { value_id: null });
        const table = PAYLOAD_TABLE[String(row.kind)];
        if (table && payload) insertRow(db, table, payload, { value_id: valueId });
      }
      for (const e of file.exemplars) {
        if (!live(e.tag_id)) continue;
        const createdBy = userAlive.get(e.created_by) ? e.created_by : null;
        insertRow(db, 'tag_exemplars', e, { created_by: createdBy });
      }
      for (const p of file.previews) insertRow(db, 'folder_previews', p);
      for (const s of file.sets) rejoin.run(file.fileId, s.set_id, s.created_at);
    }
    for (const setId of survivorSets) deleteSetIfEmpty(db, setId);
    const goneFiles = new Set(
      snapshot.others
        .filter((f) => !f.locationIds.some((id) => onFile.get(id, f.fileId)))
        .map((f) => f.fileId),
    );
    for (const c of snapshot.candidates) {
      if (goneFiles.has(Number(c.file_a)) || goneFiles.has(Number(c.file_b))) continue;
      insertRow(db, 'similar_candidates', c);
    }

    const recount = db.prepare(
      `UPDATE tags SET file_count =
         (SELECT COUNT(*) FROM file_tag_relationships r WHERE r.tag_id = tags.tag_id)
       WHERE tag_id = ?`,
    );
    for (const tagId of touched) recount.run(tagId);
    return survivor;
  })();
}
