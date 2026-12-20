import type { Db } from './index.ts';
import { NotFoundError, ValidationError } from './errors.ts';
import { copyFileData, extensionFromPath, fileHasLocationInLibrary } from './file_operations.ts';
import { getFingerprint } from './fingerprint_operations.ts';
import { inClause } from './library_operations.ts';

const CHUNK = 500;

/** The primary of a file in a library. A file with no `file_merges` row is its own primary. */
export function resolvePrimary(db: Db, libraryId: number, fileId: number): number {
  const row = db
    .prepare('SELECT primary_file_id FROM file_merges WHERE library_id = ? AND file_id = ?')
    .get(libraryId, fileId) as { primary_file_id: number } | undefined;
  return row ? row.primary_file_id : fileId;
}

/** Each id to its primary. Ids that are not members map to themselves. */
export function resolvePrimaries(
  db: Db,
  libraryId: number,
  fileIds: readonly number[],
): Map<number, number> {
  const result = new Map<number, number>();
  for (const id of fileIds) result.set(id, id);
  for (let i = 0; i < fileIds.length; i += CHUNK) {
    const { sql, params } = inClause(fileIds.slice(i, i + CHUNK));
    const rows = db
      .prepare(
        `SELECT file_id, primary_file_id FROM file_merges
         WHERE library_id = ? AND file_id IN (${sql})`,
      )
      .all(libraryId, ...params) as { file_id: number; primary_file_id: number }[];
    for (const row of rows) result.set(row.file_id, row.primary_file_id);
  }
  return result;
}

export function libraryHasMerges(db: Db, libraryId: number): boolean {
  return (
    db.prepare('SELECT 1 FROM file_merges WHERE library_id = ? LIMIT 1').get(libraryId) !==
    undefined
  );
}

function assertDifferent(fromFileId: number, toFileId: number): void {
  if (fromFileId === toFileId) throw new ValidationError('The source and target file are the same');
}

/** Wrapper for the old signature. T02-09 removes it. */
export function copyLibraryFileData(
  db: Db,
  libraryId: number,
  fromFileId: number,
  toFileId: number,
): void {
  void libraryId;
  copyFileData(db, fromFileId, toFileId);
}

/** Moves the tags, values, and exemplars of `libraryId` from one file to another. */
export function moveLibraryFileData(
  db: Db,
  libraryId: number,
  fromFileId: number,
  toFileId: number,
): void {
  assertDifferent(fromFileId, toFileId);
  db.transaction(() => {
    copyLibraryFileData(db, libraryId, fromFileId, toFileId);
    db.prepare(
      `DELETE FROM tag_exemplars
       WHERE file_id = ? AND tag_id IN (SELECT tag_id FROM tags WHERE library_id = ?)`,
    ).run(fromFileId, libraryId);
    //A value that points at a deleted instance is not removed by the cascade (it removes the
    //payload row only), so delete these base rows first. This includes a value of a tag of
    //another library that points at an instance of this library.
    db.prepare(
      `DELETE FROM file_tag_values WHERE value_id IN (
         SELECT p.value_id FROM file_tag_value_tag p
         JOIN tags t ON t.tag_id = p.ref_tag_id
         WHERE p.file_id = ? AND t.library_id = ?)`,
    ).run(fromFileId, libraryId);
    const tagIds = db
      .prepare(
        `SELECT ftr.tag_id FROM file_tag_relationships ftr
         JOIN tags t ON t.tag_id = ftr.tag_id
         WHERE ftr.file_id = ? AND t.library_id = ?`,
      )
      .all(fromFileId, libraryId) as { tag_id: number }[];
    const remove = db.prepare(
      'DELETE FROM file_tag_relationships WHERE file_id = ? AND tag_id = ?',
    );
    const drop = db.prepare('UPDATE tags SET file_count = file_count - 1 WHERE tag_id = ?');
    for (const { tag_id } of tagIds) {
      if (remove.run(fromFileId, tag_id).changes > 0) drop.run(tag_id);
    }
  })();
}

/** The best file to keep as primary: the largest `width * height` (no fingerprint counts as 0),
 *  then the largest location size, then the lowest `file_id`. */
export function chooseDefaultPrimary(db: Db, fileIds: readonly number[]): number {
  if (fileIds.length === 0) throw new ValidationError('No files to choose from');
  const sizeOf = db.prepare('SELECT MAX(size) AS size FROM locations WHERE file_id = ?');
  let best: { id: number; area: number; size: number } | null = null;
  for (const id of fileIds) {
    const fp = getFingerprint(db, id);
    const area = fp ? fp.width * fp.height : 0;
    const size = (sizeOf.get(id) as { size: number } | undefined)?.size ?? 0;
    if (
      !best ||
      area > best.area ||
      (area === best.area && (size > best.size || (size === best.size && id < best.id)))
    ) {
      best = { id, area, size };
    }
  }
  return best!.id;
}

function deleteCandidatesInGroup(db: Db, libraryId: number, primaryId: number): void {
  const ids = [
    primaryId,
    ...(
      db
        .prepare('SELECT file_id FROM file_merges WHERE library_id = ? AND primary_file_id = ?')
        .all(libraryId, primaryId) as { file_id: number }[]
    ).map((r) => r.file_id),
  ];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const a = inClause(ids.slice(i, i + CHUNK));
    for (let j = 0; j < ids.length; j += CHUNK) {
      const b = inClause(ids.slice(j, j + CHUNK));
      db.prepare(
        `DELETE FROM similar_candidates
         WHERE library_id = ? AND status = 'pending'
           AND file_a IN (${a.sql}) AND file_b IN (${b.sql})`,
      ).run(libraryId, ...a.params, ...b.params);
    }
  }
}

/** Merges the groups of the files into one group and returns its primary. Every file needs a
 *  location in the library. `opts.distance` goes on each new member row. */
export function mergeFiles(
  db: Db,
  libraryId: number,
  fileIds: readonly number[],
  opts: { primaryFileId?: number; distance?: number | null; userId?: string | null } = {},
): number {
  return db.transaction(() => {
    for (const id of fileIds) {
      if (!fileHasLocationInLibrary(db, id, libraryId)) {
        throw new NotFoundError(`File ${id} is not in this library`);
      }
    }
    const resolved = resolvePrimaries(db, libraryId, fileIds);
    const set = [...new Set(fileIds.map((id) => resolved.get(id)!))];
    let wanted: number | undefined;
    if (opts.primaryFileId !== undefined) {
      if (!fileHasLocationInLibrary(db, opts.primaryFileId, libraryId)) {
        throw new NotFoundError(`File ${opts.primaryFileId} is not in this library`);
      }
      wanted = resolvePrimary(db, libraryId, opts.primaryFileId);
      if (!set.includes(wanted)) throw new ValidationError('The primary is not in the files');
    }
    if (set.length === 0) throw new ValidationError('No files to merge');
    if (set.length === 1) return set[0]!;
    const primary = wanted ?? chooseDefaultPrimary(db, set);
    const now = new Date().toISOString();
    const repoint = db.prepare(
      'UPDATE file_merges SET primary_file_id = ? WHERE library_id = ? AND primary_file_id = ?',
    );
    const insert = db.prepare(
      `INSERT INTO file_merges (library_id, file_id, primary_file_id, distance, merged_by, merged_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const other of set) {
      if (other === primary) continue;
      moveLibraryFileData(db, libraryId, other, primary);
      repoint.run(primary, libraryId, other);
      insert.run(libraryId, other, primary, opts.distance ?? null, opts.userId ?? null, now);
    }
    deleteCandidatesInGroup(db, libraryId, primary);
    return primary;
  })();
}

type MergeRow = {
  primary_file_id: number;
  distance: number | null;
  merged_by: string | null;
  merged_at: string;
};

function memberRow(db: Db, libraryId: number, fileId: number): MergeRow {
  const row = db
    .prepare(
      `SELECT primary_file_id, distance, merged_by, merged_at FROM file_merges
       WHERE library_id = ? AND file_id = ?`,
    )
    .get(libraryId, fileId) as MergeRow | undefined;
  if (!row) throw new ValidationError('The file is not a member of a group');
  return row;
}

/** Makes a member the primary of its group. The old primary becomes a member. */
export function setPrimary(db: Db, libraryId: number, fileId: number): void {
  db.transaction(() => {
    const row = memberRow(db, libraryId, fileId);
    const old = row.primary_file_id;
    moveLibraryFileData(db, libraryId, old, fileId);
    db.prepare('DELETE FROM file_merges WHERE library_id = ? AND file_id = ?').run(
      libraryId,
      fileId,
    );
    db.prepare(
      'UPDATE file_merges SET primary_file_id = ? WHERE library_id = ? AND primary_file_id = ?',
    ).run(fileId, libraryId, old);
    db.prepare(
      `INSERT INTO file_merges (library_id, file_id, primary_file_id, distance, merged_by, merged_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(libraryId, old, fileId, row.distance, row.merged_by, row.merged_at);
  })();
}

/** Removes a member from its group. It gets a copy of the data of the primary, and the pair is
 *  rejected so that the job does not propose it again. */
export function detachFile(
  db: Db,
  libraryId: number,
  fileId: number,
  userId: string | null = null,
): void {
  void userId;
  db.transaction(() => {
    const row = memberRow(db, libraryId, fileId);
    copyLibraryFileData(db, libraryId, row.primary_file_id, fileId);
    db.prepare('DELETE FROM file_merges WHERE library_id = ? AND file_id = ?').run(
      libraryId,
      fileId,
    );
    const a = Math.min(fileId, row.primary_file_id);
    const b = Math.max(fileId, row.primary_file_id);
    db.prepare(
      `INSERT OR REPLACE INTO similar_candidates
         (library_id, file_a, file_b, distance, status, created_at)
       VALUES (?, ?, ?, ?, 'rejected', ?)`,
    ).run(libraryId, a, b, row.distance ?? 0, new Date().toISOString());
  })();
}

/** For each group whose primary is in `doomedFileIds`, makes the best member that is not doomed
 *  (and still has a location in the library) the primary, and moves the data to it. Deletes the
 *  rows of a group with no member left. Works in all libraries. */
export function promoteForDeletion(db: Db, doomedFileIds: readonly number[]): void {
  if (doomedFileIds.length === 0) return;
  db.transaction(() => {
    const doomed = new Set(doomedFileIds);
    const groups = new Map<string, { libraryId: number; primaryId: number }>();
    for (let i = 0; i < doomedFileIds.length; i += CHUNK) {
      const { sql, params } = inClause(doomedFileIds.slice(i, i + CHUNK));
      const rows = db
        .prepare(
          `SELECT DISTINCT library_id, primary_file_id FROM file_merges
           WHERE primary_file_id IN (${sql})`,
        )
        .all(...params) as { library_id: number; primary_file_id: number }[];
      for (const r of rows) {
        groups.set(`${r.library_id}:${r.primary_file_id}`, {
          libraryId: r.library_id,
          primaryId: r.primary_file_id,
        });
      }
    }
    for (const { libraryId, primaryId } of groups.values()) {
      const members = (
        db
          .prepare(
            'SELECT file_id FROM file_merges WHERE library_id = ? AND primary_file_id = ? ORDER BY file_id',
          )
          .all(libraryId, primaryId) as { file_id: number }[]
      ).map((r) => r.file_id);
      //A survivor must have a location here, or the group would have a primary that no view shows.
      const survivors = members.filter(
        (id) => !doomed.has(id) && fileHasLocationInLibrary(db, id, libraryId),
      );
      if (survivors.length === 0) {
        db.prepare('DELETE FROM file_merges WHERE library_id = ? AND primary_file_id = ?').run(
          libraryId,
          primaryId,
        );
        continue;
      }
      const newPrimary = chooseDefaultPrimary(db, survivors);
      moveLibraryFileData(db, libraryId, primaryId, newPrimary);
      db.prepare('DELETE FROM file_merges WHERE library_id = ? AND file_id = ?').run(
        libraryId,
        newPrimary,
      );
      db.prepare(
        'UPDATE file_merges SET primary_file_id = ? WHERE library_id = ? AND primary_file_id = ?',
      ).run(newPrimary, libraryId, primaryId);
      const gone = members.filter((id) => doomed.has(id));
      for (let i = 0; i < gone.length; i += CHUNK) {
        const { sql, params } = inClause(gone.slice(i, i + CHUNK));
        db.prepare(`DELETE FROM file_merges WHERE library_id = ? AND file_id IN (${sql})`).run(
          libraryId,
          ...params,
        );
      }
    }
  })();
}

export type FileGroupMember = {
  fileId: number;
  isPrimary: boolean;
  width: number | null;
  height: number | null;
  size: number;
  extension: string | null;
  distance: number | null;
  locations: { locationId: number; path: string; missing: boolean }[];
};
export type FileGroup = { primaryFileId: number; members: FileGroupMember[] };

/** The group of a file (member or primary), or null when it has no members. The primary comes
 *  first, then the members by `file_id`. Locations are of this library only. */
export function getGroup(db: Db, libraryId: number, fileId: number): FileGroup | null {
  const primary = resolvePrimary(db, libraryId, fileId);
  const merged = db
    .prepare(
      `SELECT file_id, distance FROM file_merges
       WHERE library_id = ? AND primary_file_id = ? ORDER BY file_id`,
    )
    .all(libraryId, primary) as { file_id: number; distance: number | null }[];
  if (merged.length === 0) return null;
  const entries = [{ file_id: primary, distance: null as number | null }, ...merged];
  const members = entries.map((e): FileGroupMember => {
    const file = db
      .prepare('SELECT MAX(size) AS size FROM locations WHERE file_id = ?')
      .get(e.file_id) as { size: number } | undefined;
    const fp = getFingerprint(db, e.file_id);
    const locs = db
      .prepare(
        `SELECT location_id, path, missing, extension FROM locations
         WHERE file_id = ? AND library_id = ? ORDER BY location_id`,
      )
      .all(e.file_id, libraryId) as {
      location_id: number;
      path: string;
      missing: number;
      extension: string | null;
    }[];
    const first = locs[0];
    return {
      fileId: e.file_id,
      isPrimary: e.file_id === primary,
      width: fp?.width ?? null,
      height: fp?.height ?? null,
      size: file?.size ?? 0,
      extension: first ? (first.extension ?? extensionFromPath(first.path)) : null,
      distance: e.distance,
      locations: locs.map((l) => ({
        locationId: l.location_id,
        path: l.path,
        missing: Boolean(l.missing),
      })),
    };
  });
  return { primaryFileId: primary, members };
}

/** The number of members of each primary. Every requested id is in the result; an id with no
 *  members maps to 0. */
export function getMemberCounts(
  db: Db,
  libraryId: number,
  primaryIds: readonly number[],
): Map<number, number> {
  const result = new Map<number, number>();
  for (const id of primaryIds) result.set(id, 0);
  for (let i = 0; i < primaryIds.length; i += CHUNK) {
    const { sql, params } = inClause(primaryIds.slice(i, i + CHUNK));
    const rows = db
      .prepare(
        `SELECT primary_file_id, COUNT(*) AS n FROM file_merges
         WHERE library_id = ? AND primary_file_id IN (${sql}) GROUP BY primary_file_id`,
      )
      .all(libraryId, ...params) as { primary_file_id: number; n: number }[];
    for (const r of rows) result.set(r.primary_file_id, r.n);
  }
  return result;
}

export type CandidateRow = { fileA: number; fileB: number; distance: number };

function order(a: number, b: number): [number, number] {
  return a < b ? [a, b] : [b, a];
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

export function isRejected(db: Db, libraryId: number, fileA: number, fileB: number): boolean {
  const [a, b] = order(fileA, fileB);
  return (
    db
      .prepare(
        `SELECT 1 FROM similar_candidates
         WHERE library_id = ? AND file_a = ? AND file_b = ? AND status = 'rejected'`,
      )
      .get(libraryId, a, b) !== undefined
  );
}

/** Keys `${a}:${b}` with a < b. */
export function getRejectedPairs(db: Db, libraryId: number): Set<string> {
  const rows = db
    .prepare(
      `SELECT file_a, file_b FROM similar_candidates WHERE library_id = ? AND status = 'rejected'`,
    )
    .all(libraryId) as { file_a: number; file_b: number }[];
  return new Set(rows.map((r) => `${r.file_a}:${r.file_b}`));
}

export function listPendingCandidates(
  db: Db,
  libraryId: number,
  limit: number,
  offset: number,
): { total: number; rows: CandidateRow[] } {
  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM similar_candidates WHERE library_id = ? AND status = 'pending'`,
      )
      .get(libraryId) as { n: number }
  ).n;
  const rows = db
    .prepare(
      `SELECT file_a, file_b, distance FROM similar_candidates
       WHERE library_id = ? AND status = 'pending'
       ORDER BY distance, file_a, file_b LIMIT ? OFFSET ?`,
    )
    .all(libraryId, limit, offset) as { file_a: number; file_b: number; distance: number }[];
  return {
    total,
    rows: rows.map((r) => ({ fileA: r.file_a, fileB: r.file_b, distance: r.distance })),
  };
}
