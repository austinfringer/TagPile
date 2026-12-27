import type { Db } from './index.ts';
import { NotFoundError, ValidationError } from './errors.ts';
import {
  deleteSetIfEmpty,
  filesInLibrary,
  getFileSummaries,
  type FileSummary,
} from './file_operations.ts';
import { inClause } from './library_operations.ts';
import { countFiles, DEEP_OFFSET, search } from './search_operations.ts';

export const MAX_SET_NAME = 200;
export const MAX_SET_FILES = 500;

export type FileSet = { setId: number; name: string; fileIds: number[] };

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
    deleteSetIfEmpty(db, setId);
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

export function groupBySets<T>(
  items: readonly T[],
  fileIdOf: (item: T) => number,
  setsOf: Map<number, number[]>,
): Grouped<T>[] {
  const files = new Map<number, Set<number>>();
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

export function searchEntries(
  db: Db,
  libraryId: number,
  query: string,
  { limit, offset, count = true }: { limit: number; offset: number; count?: boolean },
): { total: number | null; entries: SearchEntry[] } {
  const members = search(db, query, libraryId, { count: false, inSets: true }).fileIds;
  const setsOf = setIdsByFile(db, members);
  const sets = groupBySets(members, (id) => id, setsOf).filter((e) => e.kind === 'set');
  const grouped = new Set(sets.flatMap((e) => e.items));
  const opened = new Map<number, Grouped<number>[]>();
  for (const entry of sets) {
    const cover = entry.items[0]!;
    const list = opened.get(cover);
    if (list) list.push(entry);
    else opened.set(cover, [entry]);
  }

  const hidden = grouped.size - opened.size;
  const read = (options: { limit: number; offset: number; fromEnd?: boolean }) =>
    search(db, query, libraryId, { ...options, count: false }).fileIds.flatMap(
      (item): Grouped<number>[] =>
        opened.get(item) ?? (grouped.has(item) ? [] : [{ kind: 'item', item }]),
    );
  const total =
    count || offset >= DEEP_OFFSET
      ? countFiles(db, query, libraryId) - grouped.size + sets.length
      : null;

  let page: Grouped<number>[];
  if (total !== null && offset >= total) {
    page = [];
  } else if (total !== null && offset >= DEEP_OFFSET && offset > total / 2) {
    const rest = total - offset;
    const size = Math.min(limit, rest);
    page =
      sets.length === 0
        ? read({ limit: size, offset: rest - size, fromEnd: true })
        : read({ limit: rest + hidden, offset: 0, fromEnd: true })
            .slice(-rest)
            .slice(0, size);
  } else {
    page =
      sets.length === 0
        ? read({ limit, offset })
        : read({ limit: offset + limit + hidden, offset: 0 }).slice(offset, offset + limit);
  }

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
  return { total: count ? total : null, entries };
}
