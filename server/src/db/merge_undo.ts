import type { Db } from './index.ts';
import { ValidationError } from './errors.ts';
import { inClause } from './library_operations.ts';

//Undo of a merge. `snapshotFiles` records the files before the merge. `restoreFiles` puts the
//files back after it: the folded-in files return with their own tags, values, exemplars, and
//locations, and the survivor loses the data it took from them.
//A change to the survivor after the merge (a new tag, for example) is lost by the undo, so
//callers use this for an undo right after the merge.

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
    sets: Row[];
  }[];
  candidates: Row[];
};

const PAYLOAD_TABLE: Record<string, string> = {
  text: 'file_tag_value_text',
  number: 'file_tag_value_number',
  anchor: 'file_tag_value_anchor',
  tag: 'file_tag_value_tag',
};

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
      locationIds: (
        db.prepare('SELECT location_id FROM locations WHERE file_id = ?').all(fileId) as {
          location_id: number;
        }[]
      ).map((r) => r.location_id),
      relationships: db
        .prepare('SELECT * FROM file_tag_relationships WHERE file_id = ?')
        .all(fileId) as Row[],
      values,
      exemplars: db.prepare('SELECT * FROM tag_exemplars WHERE file_id = ?').all(fileId) as Row[],
      previews: db.prepare('SELECT * FROM folder_previews WHERE file_id = ?').all(fileId) as Row[],
      sets: db.prepare('SELECT * FROM file_set_members WHERE file_id = ?').all(fileId) as Row[],
    };
  });
  const candidates = db
    .prepare(
      `SELECT * FROM similar_candidates
       WHERE library_id = ? AND (file_a IN (${sql}) OR file_b IN (${sql}))`,
    )
    .all(libraryId, ...params, ...params) as Row[];
  return { libraryId, files, candidates };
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

/** Restores the files of a snapshot. Exactly one of them must still exist (the survivor).
 *  Throws ValidationError otherwise. */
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

    //Clear the data of the survivor. Values and the payloads go with the relationships.
    db.prepare('DELETE FROM file_tag_relationships WHERE file_id = ?').run(survivor);
    db.prepare('DELETE FROM tag_exemplars WHERE file_id = ?').run(survivor);
    db.prepare('DELETE FROM folder_previews WHERE file_id = ?').run(survivor);
    db.prepare('DELETE FROM file_set_members WHERE file_id = ?').run(survivor);
    db.prepare(
      `DELETE FROM similar_candidates WHERE library_id = ? AND (file_a IN (${sql}) OR file_b IN (${sql}))`,
    ).run(libraryId, ...params, ...params);

    for (const file of snapshot.files) {
      if (file.fileId !== survivor) {
        insertRow(db, 'files', { file_id: file.fileId, library_id: libraryId });
      }
      //Move the locations back.
      const move = db.prepare('UPDATE locations SET file_id = ? WHERE location_id = ?');
      for (const id of file.locationIds) move.run(file.fileId, id);
      db.prepare(
        `UPDATE files SET cover_location_id =
           (SELECT location_id FROM locations WHERE location_id = ? AND file_id = ?)
         WHERE file_id = ?`,
      ).run(file.coverLocationId, file.fileId, file.fileId);

      for (const r of file.relationships) insertRow(db, 'file_tag_relationships', r);
      for (const { row, payload } of file.values) {
        const valueId = insertRow(db, 'file_tag_values', row, { value_id: null });
        const table = PAYLOAD_TABLE[String(row.kind)];
        if (table && payload) insertRow(db, table, payload, { value_id: valueId });
      }
      for (const e of file.exemplars) insertRow(db, 'tag_exemplars', e);
      for (const p of file.previews) insertRow(db, 'folder_previews', p);
      for (const m of file.sets) insertRow(db, 'file_set_members', m);
    }
    for (const c of snapshot.candidates) insertRow(db, 'similar_candidates', c);

    //Counts follow the instances.
    const recount = db.prepare(
      `UPDATE tags SET file_count =
         (SELECT COUNT(*) FROM file_tag_relationships r WHERE r.tag_id = tags.tag_id)
       WHERE tag_id = ?`,
    );
    for (const tagId of touched) recount.run(tagId);
    return survivor;
  })();
}
