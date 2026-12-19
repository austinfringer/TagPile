// Exemplars: a file marked as an example (positive) or a non-example (negative) of one tag.
// Rules: the data is per tag, so per library; nothing goes on `files`. A write checks that the
// tag is in the library and that the file has a location in the library. A read goes through
// `getFileSummaries`, so a file with no location in the library is never returned.
import type { Db } from './index.ts';
import { NotFoundError, ValidationError } from './errors.ts';
import { fileHasLocationInLibrary, getFileSummaries, type FileSummary } from './file_operations.ts';
import { requireTagInLibrary } from './tagging_operations.ts';

export type ExemplarPolarity = 'positive' | 'negative';
export const EXEMPLAR_POLARITIES: readonly ExemplarPolarity[] = ['positive', 'negative'];
export const MAX_EXEMPLAR_DESCRIPTION = 10_000;

export type ExemplarRecord = {
  tag_id: number;
  file_id: number;
  polarity: ExemplarPolarity;
  description: string;
  position: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type Exemplar = {
  fileId: number;
  polarity: ExemplarPolarity;
  description: string;
  position: number;
  createdAt: string;
  updatedAt: string;
  file: FileSummary;
};

export function isExemplarPolarity(value: unknown): value is ExemplarPolarity {
  return value === 'positive' || value === 'negative';
}

function toExemplars(db: Db, rows: readonly ExemplarRecord[], libraryId: number): Exemplar[] {
  const summaries = new Map(
    getFileSummaries(
      db,
      rows.map((r) => r.file_id),
      libraryId,
    ).map((s) => [s.fileId, s]),
  );
  const result: Exemplar[] = [];
  for (const row of rows) {
    const file = summaries.get(row.file_id);
    if (!file) continue;
    result.push({
      fileId: row.file_id,
      polarity: row.polarity,
      description: row.description,
      position: row.position,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      file,
    });
  }
  return result;
}

export function listExemplars(db: Db, tagId: number, libraryId: number): Exemplar[] {
  requireTagInLibrary(db, tagId, libraryId);
  const rows = db
    .prepare(
      `SELECT * FROM tag_exemplars WHERE tag_id = ?
       ORDER BY polarity = 'negative', position, file_id`,
    )
    .all(tagId) as ExemplarRecord[];
  return toExemplars(db, rows, libraryId);
}

export function getExemplar(
  db: Db,
  tagId: number,
  fileId: number,
  libraryId: number,
): Exemplar | null {
  requireTagInLibrary(db, tagId, libraryId);
  const row = db
    .prepare('SELECT * FROM tag_exemplars WHERE tag_id = ? AND file_id = ?')
    .get(tagId, fileId) as ExemplarRecord | undefined;
  if (!row) return null;
  return toExemplars(db, [row], libraryId)[0] ?? null;
}

function nextPosition(db: Db, tagId: number, polarity: ExemplarPolarity): number {
  const row = db
    .prepare('SELECT MAX(position) AS m FROM tag_exemplars WHERE tag_id = ? AND polarity = ?')
    .get(tagId, polarity) as { m: number | null };
  return row.m === null ? 0 : row.m + 1;
}

export function setExemplar(
  db: Db,
  tagId: number,
  fileId: number,
  libraryId: number,
  input: { polarity: ExemplarPolarity; description?: string },
  userId: string | null,
): { created: boolean } {
  requireTagInLibrary(db, tagId, libraryId);
  if (!fileHasLocationInLibrary(db, fileId, libraryId)) {
    throw new NotFoundError(`File ${fileId} not found in library ${libraryId}`);
  }
  if (!isExemplarPolarity(input.polarity)) {
    throw new ValidationError("polarity must be 'positive' or 'negative'");
  }
  if (
    input.description !== undefined &&
    (typeof input.description !== 'string' || input.description.length > MAX_EXEMPLAR_DESCRIPTION)
  ) {
    throw new ValidationError(
      `description must be a string of at most ${MAX_EXEMPLAR_DESCRIPTION} characters`,
    );
  }
  return db.transaction(() => {
    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT * FROM tag_exemplars WHERE tag_id = ? AND file_id = ?')
      .get(tagId, fileId) as ExemplarRecord | undefined;
    if (!existing) {
      db.prepare(
        `INSERT INTO tag_exemplars
           (tag_id, file_id, polarity, description, position, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        tagId,
        fileId,
        input.polarity,
        input.description ?? '',
        nextPosition(db, tagId, input.polarity),
        userId,
        now,
        now,
      );
      return { created: true };
    }
    const position =
      existing.polarity === input.polarity
        ? existing.position
        : nextPosition(db, tagId, input.polarity);
    db.prepare(
      `UPDATE tag_exemplars SET polarity = ?, position = ?, description = ?, updated_at = ?
       WHERE tag_id = ? AND file_id = ?`,
    ).run(
      input.polarity,
      position,
      input.description !== undefined ? input.description : existing.description,
      now,
      tagId,
      fileId,
    );
    return { created: false };
  })();
}

export function removeExemplar(db: Db, tagId: number, fileId: number, libraryId: number): void {
  requireTagInLibrary(db, tagId, libraryId);
  const result = db
    .prepare('DELETE FROM tag_exemplars WHERE tag_id = ? AND file_id = ?')
    .run(tagId, fileId);
  if (result.changes === 0) throw new NotFoundError('Exemplar not found');
}

export function reorderExemplars(
  db: Db,
  tagId: number,
  libraryId: number,
  polarity: ExemplarPolarity,
  fileIds: readonly number[],
): void {
  requireTagInLibrary(db, tagId, libraryId);
  if (!isExemplarPolarity(polarity)) throw new ValidationError('Invalid polarity');
  if (new Set(fileIds).size !== fileIds.length) throw new ValidationError('Duplicate file id');
  const current = (
    db
      .prepare(
        `SELECT file_id FROM tag_exemplars WHERE tag_id = ? AND polarity = ?
         ORDER BY position, file_id`,
      )
      .all(tagId, polarity) as { file_id: number }[]
  ).map((r) => r.file_id);
  const known = new Set(current);
  for (const id of fileIds) {
    if (!known.has(id)) throw new ValidationError(`File ${id} is not in this gallery`);
  }
  const listed = new Set(fileIds);
  const order = [...fileIds, ...current.filter((id) => !listed.has(id))];
  const update = db.prepare(
    'UPDATE tag_exemplars SET position = ? WHERE tag_id = ? AND file_id = ?',
  );
  db.transaction(() => {
    order.forEach((id, index) => update.run(index, tagId, id));
  })();
}

/** fileId -> (tagId -> polarity), for the tags of `libraryId` only. */
export function getExemplarStates(
  db: Db,
  fileIds: readonly number[],
  libraryId: number,
): Map<number, Map<number, ExemplarPolarity>> {
  const states = new Map<number, Map<number, ExemplarPolarity>>();
  if (fileIds.length === 0) return states;
  const rows = db
    .prepare(
      `SELECT e.file_id, e.tag_id, e.polarity FROM tag_exemplars e
       JOIN tags t ON t.tag_id = e.tag_id AND t.library_id = ?
       WHERE e.file_id IN (SELECT value FROM json_each(?))`,
    )
    .all(libraryId, JSON.stringify(fileIds)) as {
    file_id: number;
    tag_id: number;
    polarity: ExemplarPolarity;
  }[];
  for (const row of rows) {
    let byTag = states.get(row.file_id);
    if (!byTag) states.set(row.file_id, (byTag = new Map()));
    byTag.set(row.tag_id, row.polarity);
  }
  return states;
}
