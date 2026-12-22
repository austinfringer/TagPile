// Sets: a set links files of one library that are variants of one original. A file keeps its
// own tags, and can be in many sets. The list views collapse the matching members of a set
// into one entry (`groupBySets`). A set with fewer than two matching files does not show.
import type { Db } from './index.ts';
import { NotFoundError, ValidationError } from './errors.ts';
import { filesInLibrary, getFileSummaries, type FileSummary } from './file_operations.ts';
import { inClause } from './library_operations.ts';

export const MAX_SET_NAME = 200;
export const MAX_SET_FILES = 500;

export type FileSet = { setId: number; name: string; fileIds: number[] };

/** True when the library has a set with at least 2 files. Without one, a list view skips grouping. */
export function libraryHasSets(db: Db, libraryId: number): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM file_sets s WHERE s.library_id = ?
           AND (SELECT COUNT(*) FROM file_set_members m WHERE m.set_id = s.set_id) > 1 LIMIT 1`,
      )
      .get(libraryId) !== undefined
  );
}

function requireFiles(db: Db, libraryId: number, fileIds: readonly number[]): void {
  const found = filesInLibrary(db, fileIds, libraryId);
  if (!fileIds.every((id) => found.has(id))) {
    throw new ValidationError('Every file must have a location in this library');
  }
}

function requireSet(db: Db, libraryId: number, setId: number): void {
  const row = db
    .prepare('SELECT 1 FROM file_sets WHERE set_id = ? AND library_id = ?')
    .get(setId, libraryId);
  if (!row) throw new NotFoundError('Set not found');
}

function cleanName(name: string | undefined): string {
  const value = (name ?? '').trim();
  if (value.length > MAX_SET_NAME) {
    throw new ValidationError(`A set name has at most ${MAX_SET_NAME} characters`);
  }
  return value;
}

/** Creates a set of 2 or more files. Returns the set id. */
export function createSet(
  db: Db,
  libraryId: number,
  fileIds: readonly number[],
  name?: string,
): number {
  const ids = [...new Set(fileIds)];
  if (ids.length < 2 || ids.length > MAX_SET_FILES) {
    throw new ValidationError(`A set needs 2 to ${MAX_SET_FILES} different files`);
  }
  const clean = cleanName(name);
  return db.transaction(() => {
    requireFiles(db, libraryId, ids);
    const setId = Number(
      db.prepare('INSERT INTO file_sets (library_id, name) VALUES (?, ?)').run(libraryId, clean)
        .lastInsertRowid,
    );
    const insert = db.prepare('INSERT INTO file_set_members (set_id, file_id) VALUES (?, ?)');
    for (const id of ids) insert.run(setId, id);
    return setId;
  })();
}

export function addToSet(db: Db, libraryId: number, setId: number, fileIds: readonly number[]) {
  const ids = [...new Set(fileIds)];
  if (ids.length === 0) throw new ValidationError('Choose at least 1 file');
  db.transaction(() => {
    requireSet(db, libraryId, setId);
    requireFiles(db, libraryId, ids);
    const count = db
      .prepare('SELECT COUNT(*) AS n FROM file_set_members WHERE set_id = ?')
      .get(setId) as { n: number };
    if (count.n + ids.length > MAX_SET_FILES) {
      throw new ValidationError(`A set has at most ${MAX_SET_FILES} files`);
    }
    const insert = db.prepare(
      'INSERT OR IGNORE INTO file_set_members (set_id, file_id) VALUES (?, ?)',
    );
    for (const id of ids) insert.run(setId, id);
  })();
}

/** Removes files from a set. A set with no file left is deleted. */
export function removeFromSet(
  db: Db,
  libraryId: number,
  setId: number,
  fileIds: readonly number[],
): void {
  db.transaction(() => {
    requireSet(db, libraryId, setId);
    const remove = db.prepare('DELETE FROM file_set_members WHERE set_id = ? AND file_id = ?');
    for (const id of fileIds) remove.run(setId, id);
    db.prepare(
      `DELETE FROM file_sets WHERE set_id = ?
         AND NOT EXISTS (SELECT 1 FROM file_set_members WHERE set_id = ?)`,
    ).run(setId, setId);
  })();
}

export function renameSet(db: Db, libraryId: number, setId: number, name: string): void {
  const clean = cleanName(name);
  const changed = db
    .prepare('UPDATE file_sets SET name = ? WHERE set_id = ? AND library_id = ?')
    .run(clean, setId, libraryId).changes;
  if (changed === 0) throw new NotFoundError('Set not found');
}

export function deleteSet(db: Db, libraryId: number, setId: number): void {
  const changed = db
    .prepare('DELETE FROM file_sets WHERE set_id = ? AND library_id = ?')
    .run(setId, libraryId).changes;
  if (changed === 0) throw new NotFoundError('Set not found');
}

/** The sets that hold a file, with the ids of all their files. */
export function setsOfFile(db: Db, libraryId: number, fileId: number): FileSet[] {
  const sets = db
    .prepare(
      `SELECT s.set_id, s.name FROM file_sets s
       JOIN file_set_members m ON m.set_id = s.set_id
       WHERE s.library_id = ? AND m.file_id = ? ORDER BY s.set_id`,
    )
    .all(libraryId, fileId) as { set_id: number; name: string }[];
  const members = db.prepare(
    'SELECT file_id FROM file_set_members WHERE set_id = ? ORDER BY file_id',
  );
  return sets.map((s) => ({
    setId: s.set_id,
    name: s.name,
    fileIds: (members.all(s.set_id) as { file_id: number }[]).map((r) => r.file_id),
  }));
}

/** A set with its files as summaries. */
export function getSet(
  db: Db,
  libraryId: number,
  setId: number,
): { setId: number; name: string; files: FileSummary[] } {
  const row = db
    .prepare('SELECT set_id, name FROM file_sets WHERE set_id = ? AND library_id = ?')
    .get(setId, libraryId) as { set_id: number; name: string } | undefined;
  if (!row) throw new NotFoundError('Set not found');
  const ids = (
    db
      .prepare('SELECT file_id FROM file_set_members WHERE set_id = ? ORDER BY file_id')
      .all(setId) as {
      file_id: number;
    }[]
  ).map((r) => r.file_id);
  return { setId, name: row.name, files: getFileSummaries(db, ids, libraryId) };
}

/** For each file id, the ids of the sets that hold it. */
export function setIdsByFile(db: Db, fileIds: readonly number[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const unique = [...new Set(fileIds)];
  for (let i = 0; i < unique.length; i += 500) {
    const { sql, params } = inClause(unique.slice(i, i + 500));
    const rows = db
      .prepare(
        `SELECT file_id, set_id FROM file_set_members WHERE file_id IN (${sql}) ORDER BY set_id`,
      )
      .all(...params) as { file_id: number; set_id: number }[];
    for (const r of rows) {
      const list = out.get(r.file_id);
      if (list) list.push(r.set_id);
      else out.set(r.file_id, [r.set_id]);
    }
  }
  return out;
}

export function setNames(db: Db, setIds: readonly number[]): Map<number, string> {
  const out = new Map<number, string>();
  const unique = [...new Set(setIds)];
  for (let i = 0; i < unique.length; i += 500) {
    const { sql, params } = inClause(unique.slice(i, i + 500));
    const rows = db
      .prepare(`SELECT set_id, name FROM file_sets WHERE set_id IN (${sql})`)
      .all(...params) as { set_id: number; name: string }[];
    for (const r of rows) out.set(r.set_id, r.name);
  }
  return out;
}

export type Grouped<T> = { kind: 'item'; item: T } | { kind: 'set'; setId: number; items: T[] };

/** Collapses ordered items into entries. A set with 2 or more different matching files becomes
 *  one entry at the place of its first item, and its items keep their order. An item that is in
 *  such a set shows only inside it (inside each such set, if it is in many). Any other item
 *  stays a plain entry. */
export function groupBySets<T>(
  items: readonly T[],
  fileIdOf: (item: T) => number,
  setsOf: Map<number, number[]>,
): Grouped<T>[] {
  const files = new Map<number, Set<number>>(); //set id -> distinct matching file ids
  for (const item of items) {
    const fileId = fileIdOf(item);
    for (const setId of setsOf.get(fileId) ?? []) {
      const set = files.get(setId);
      if (set) set.add(fileId);
      else files.set(setId, new Set([fileId]));
    }
  }
  const qualifies = (setId: number) => (files.get(setId)?.size ?? 0) >= 2;
  const entries: Grouped<T>[] = [];
  const open = new Map<number, T[]>();
  for (const item of items) {
    const sets = (setsOf.get(fileIdOf(item)) ?? []).filter(qualifies);
    if (sets.length === 0) {
      entries.push({ kind: 'item', item });
      continue;
    }
    for (const setId of sets) {
      const list = open.get(setId);
      if (list) list.push(item);
      else {
        const created = [item];
        open.set(setId, created);
        entries.push({ kind: 'set', setId, items: created });
      }
    }
  }
  return entries;
}

export type SearchEntry =
  | { kind: 'file'; file: FileSummary }
  | { kind: 'set'; setId: number; name: string; files: FileSummary[] };

/** One page of the entries of ordered matching file ids, with the sets collapsed.
 *  `total` is the number of entries on all pages. */
export function collapseFileIds(
  db: Db,
  libraryId: number,
  fileIds: readonly number[],
  { limit, offset }: { limit: number; offset: number },
): { total: number; entries: SearchEntry[] } {
  const grouped = groupBySets(fileIds, (id) => id, setIdsByFile(db, fileIds));
  const page = grouped.slice(offset, offset + limit);
  const pageIds = page.flatMap((e) => (e.kind === 'item' ? [e.item] : e.items));
  const summaries = new Map(getFileSummaries(db, pageIds, libraryId).map((s) => [s.fileId, s]));
  const names = setNames(
    db,
    page.flatMap((e) => (e.kind === 'set' ? [e.setId] : [])),
  );
  const entries: SearchEntry[] = [];
  for (const entry of page) {
    if (entry.kind === 'item') {
      const file = summaries.get(entry.item);
      if (file) entries.push({ kind: 'file', file });
      continue;
    }
    const files = entry.items.flatMap((id) => summaries.get(id) ?? []);
    if (files.length > 0) {
      entries.push({ kind: 'set', setId: entry.setId, name: names.get(entry.setId) ?? '', files });
    }
  }
  return { total: grouped.length, entries };
}
