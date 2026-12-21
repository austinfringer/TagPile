import type { Db } from './index.ts';
import { NotFoundError, ValidationError } from './errors.ts';
import { copyFileData, createFile, deleteFile, getShownLocations } from './file_operations.ts';
import { inClause } from './library_operations.ts';
import { hammingDistance } from '../services/fingerprint/phash.ts';

export type CandidateRow = { fileA: number; fileB: number; distance: number };

export type MergeOptions = {
  coverLocationId?: number;
  /** `'largest'` keeps the file whose shown location has the largest size (lowest id on a tie).
   *  The survivor keeps its own cover. It does not combine with `coverLocationId`. */
  survivor?: 'largest';
  /** Kept for later logging. It needs no column. */
  distance?: number | null;
  /** Kept for later logging. It needs no column. */
  userId?: string | null;
};

function order(a: number, b: number): [number, number] {
  return a < b ? [a, b] : [b, a];
}

/** Distance between the shown locations of two files, or null when either has no pHash. */
function shownDistance(db: Db, fileA: number, fileB: number): number | null {
  const shown = getShownLocations(db, [fileA, fileB]);
  const a = shown.get(fileA);
  const b = shown.get(fileB);
  if (!a || !b) return null;
  if (a.phash_hi === null || a.phash_lo === null) return null;
  if (b.phash_hi === null || b.phash_lo === null) return null;
  return hammingDistance({ hi: a.phash_hi, lo: a.phash_lo }, { hi: b.phash_hi, lo: b.phash_lo });
}

/** Moves the candidate rows of `from` to `to`. Drops a row that pairs `to` with itself. When
 *  `to` has the pair already, `rejected` wins over `pending`. A moved row gets the distance
 *  between the shown locations of `to` and the other file, because the old distance was for
 *  `from`. When a pHash is missing, the row keeps its old distance. */
function moveCandidates(db: Db, libraryId: number, from: number, to: number): void {
  const rows = db
    .prepare(
      `SELECT file_a, file_b, distance, status, created_at FROM similar_candidates
       WHERE library_id = ? AND (file_a = ? OR file_b = ?)`,
    )
    .all(libraryId, from, from) as {
    file_a: number;
    file_b: number;
    distance: number;
    status: 'pending' | 'rejected';
    created_at: string;
  }[];
  db.prepare(
    'DELETE FROM similar_candidates WHERE library_id = ? AND (file_a = ? OR file_b = ?)',
  ).run(libraryId, from, from);
  const insert = db.prepare(
    `INSERT INTO similar_candidates (library_id, file_a, file_b, distance, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (library_id, file_a, file_b) DO UPDATE SET
       status = CASE WHEN excluded.status = 'rejected' THEN 'rejected' ELSE status END`,
  );
  for (const row of rows) {
    const other = row.file_a === from ? row.file_b : row.file_a;
    if (other === to) continue;
    const [a, b] = order(to, other);
    const distance = shownDistance(db, to, other) ?? row.distance;
    insert.run(libraryId, a, b, distance, row.status, row.created_at);
  }
}

/** Merges files of one library into one. Returns the survivor's id. Throws ValidationError for
 *  fewer than 2 distinct ids, a file of another library, or a cover location of none of the files. */
export function mergeFiles(
  db: Db,
  libraryId: number,
  fileIds: readonly number[],
  options: MergeOptions = {},
): number {
  const ids = [...new Set(fileIds)];
  if (ids.length < 2) throw new ValidationError('Choose at least 2 different files to merge');
  return db.transaction(() => {
    const { sql, params } = inClause(ids);
    const found = db
      .prepare(`SELECT file_id FROM files WHERE library_id = ? AND file_id IN (${sql})`)
      .all(libraryId, ...params);
    if (found.length !== ids.length) {
      throw new ValidationError('Every file must belong to this library');
    }

    let survivor: number;
    if (options.coverLocationId !== undefined) {
      const loc = db
        .prepare('SELECT file_id FROM locations WHERE location_id = ?')
        .get(options.coverLocationId) as { file_id: number } | undefined;
      if (!loc || !ids.includes(loc.file_id)) {
        throw new ValidationError('The cover location is not a location of these files');
      }
      survivor = loc.file_id;
    } else if (options.survivor === 'largest') {
      const shown = getShownLocations(db, ids);
      survivor = ids.reduce((best, id) => {
        const size = shown.get(id)?.size ?? -1;
        const bestSize = shown.get(best)?.size ?? -1;
        return size > bestSize || (size === bestSize && id < best) ? id : best;
      });
    } else {
      const counts = db
        .prepare(
          `SELECT f.file_id AS id,
                  (SELECT COUNT(*) FROM file_tag_relationships r WHERE r.file_id = f.file_id) AS n
           FROM files f WHERE f.file_id IN (${sql})
           ORDER BY n DESC, f.file_id ASC LIMIT 1`,
        )
        .get(...params) as { id: number };
      survivor = counts.id;
    }

    //The cover is set first, so moved candidates compare with the new canonical picture.
    if (options.coverLocationId !== undefined) {
      db.prepare('UPDATE files SET cover_location_id = ? WHERE file_id = ?').run(
        options.coverLocationId,
        survivor,
      );
    }
    for (const other of ids) {
      if (other === survivor) continue;
      copyFileData(db, other, survivor);
      db.prepare('UPDATE locations SET file_id = ? WHERE file_id = ?').run(survivor, other);
      moveCandidates(db, libraryId, other, survivor);
      deleteFile(db, other);
    }
    return survivor;
  })();
}

/** Moves the cluster of a location (same file, same content_hash) to a new file with a copy of
 *  the tags. Records a rejected candidate between the two files. Returns the new file id.
 *  Throws ValidationError when the cluster is the whole file, NotFoundError for an unknown location. */
export function detachLocation(db: Db, libraryId: number, locationId: number): number {
  return db.transaction(() => {
    const loc = db
      .prepare(
        'SELECT file_id, content_hash, size FROM locations WHERE location_id = ? AND library_id = ?',
      )
      .get(locationId, libraryId) as
      { file_id: number; content_hash: string; size: number } | undefined;
    if (!loc) throw new NotFoundError('Location not found');
    const counts = db
      .prepare(
        `SELECT COUNT(*) AS total, SUM(content_hash = ?) AS cluster
         FROM locations WHERE file_id = ?`,
      )
      .get(loc.content_hash, loc.file_id) as { total: number; cluster: number };
    if (counts.cluster === counts.total) {
      throw new ValidationError('The file has only one version, so there is nothing to detach');
    }

    const oldId = loc.file_id;
    const newId = createFile(db, libraryId);
    copyFileData(db, oldId, newId);
    db.prepare('UPDATE locations SET file_id = ? WHERE file_id = ? AND content_hash = ?').run(
      newId,
      oldId,
      loc.content_hash,
    );
    db.prepare(
      `UPDATE files SET cover_location_id = NULL
       WHERE file_id = ? AND cover_location_id IN (SELECT location_id FROM locations WHERE file_id = ?)`,
    ).run(oldId, newId);

    const distance = shownDistance(db, oldId, newId) ?? 0;
    const [x, y] = order(oldId, newId);
    db.prepare(
      `INSERT INTO similar_candidates (library_id, file_a, file_b, distance, status, created_at)
       VALUES (?, ?, ?, ?, 'rejected', ?)
       ON CONFLICT (library_id, file_a, file_b) DO UPDATE SET status = 'rejected'`,
    ).run(libraryId, x, y, distance, new Date().toISOString());
    return newId;
  })();
}

/** Sets the cover. Throws ValidationError when the location is not a location of the file. */
export function setCover(db: Db, libraryId: number, fileId: number, locationId: number): void {
  const row = db
    .prepare('SELECT 1 FROM locations WHERE location_id = ? AND file_id = ? AND library_id = ?')
    .get(locationId, fileId, libraryId);
  if (!row) throw new ValidationError('The location is not a location of this file');
  db.prepare('UPDATE files SET cover_location_id = ? WHERE file_id = ?').run(locationId, fileId);
}

/** Orders the pair. Ignores a pair that exists (pending or rejected). Returns true when it
 *  adds a row. */
export function addCandidate(
  db: Db,
  libraryId: number,
  fileA: number,
  fileB: number,
  distance: number,
): boolean {
  const [a, b] = order(fileA, fileB);
  return (
    db
      .prepare(
        `INSERT OR IGNORE INTO similar_candidates
           (library_id, file_a, file_b, distance, status, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?)`,
      )
      .run(libraryId, a, b, distance, new Date().toISOString()).changes > 0
  );
}

export function rejectCandidate(db: Db, libraryId: number, fileA: number, fileB: number): void {
  const [a, b] = order(fileA, fileB);
  const info = db
    .prepare(
      `UPDATE similar_candidates SET status = 'rejected'
       WHERE library_id = ? AND file_a = ? AND file_b = ? AND status = 'pending'`,
    )
    .run(libraryId, a, b);
  if (info.changes === 0) throw new NotFoundError('Candidate not found');
}

/** Sets a rejected pair back to pending. Throws NotFoundError when the pair is not rejected. */
export function unrejectCandidate(db: Db, libraryId: number, fileA: number, fileB: number): void {
  const [a, b] = order(fileA, fileB);
  const info = db
    .prepare(
      `UPDATE similar_candidates SET status = 'pending'
       WHERE library_id = ? AND file_a = ? AND file_b = ? AND status = 'rejected'`,
    )
    .run(libraryId, a, b);
  if (info.changes === 0) throw new NotFoundError('Candidate not found');
}

export function candidateStatus(
  db: Db,
  libraryId: number,
  fileA: number,
  fileB: number,
): 'pending' | 'rejected' | null {
  const [a, b] = order(fileA, fileB);
  const row = db
    .prepare(
      'SELECT status FROM similar_candidates WHERE library_id = ? AND file_a = ? AND file_b = ?',
    )
    .get(libraryId, a, b) as { status: 'pending' | 'rejected' } | undefined;
  return row ? row.status : null;
}

/** Lists pending candidates by distance. `exclude` is a list of pairs to leave out, for a
 *  reviewer who skipped them. The total leaves them out too. */
export function listPendingCandidates(
  db: Db,
  libraryId: number,
  limit: number,
  offset: number,
  exclude: readonly (readonly [number, number])[] = [],
): { total: number; rows: CandidateRow[] } {
  const pairs = exclude.map(([x, y]) => order(x, y));
  const skip = pairs.length
    ? ` AND (file_a, file_b) NOT IN (VALUES ${pairs.map(() => '(?, ?)').join(', ')})`
    : '';
  const skipParams = pairs.flat();
  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM similar_candidates
         WHERE library_id = ? AND status = 'pending'${skip}`,
      )
      .get(libraryId, ...skipParams) as { n: number }
  ).n;
  const rows = db
    .prepare(
      `SELECT file_a, file_b, distance FROM similar_candidates
       WHERE library_id = ? AND status = 'pending'${skip}
       ORDER BY distance, file_a, file_b LIMIT ? OFFSET ?`,
    )
    .all(libraryId, ...skipParams, limit, offset) as {
    file_a: number;
    file_b: number;
    distance: number;
  }[];
  return {
    total,
    rows: rows.map((r) => ({ fileA: r.file_a, fileB: r.file_b, distance: r.distance })),
  };
}
