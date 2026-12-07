//Folder view data. Folders come from the prefixes of `locations.path`: there is no folder
//table, so a folder with no locations below it does not exist. Every function takes a
//directory in the stored form and does a range scan `path >= lo AND path < hi` on the
//(library_id, path) index. Missing locations count. Paths in the results are in the API form.
//
//Each location is one entry: a file with 2 locations in a folder shows 2 times and counts 2
//times. A search query filters the locations by their file, recursively, so a folder with no
//matching location below it does not show.

import Path from 'node:path';
import { PREVIEWABLE_EXTENSIONS } from '../services/previewService.ts';
import { getFileSummaries, type FileSummary } from './file_operations.ts';
import { baseName, childRange, toApiPath } from './folder_paths.ts';
import type { Db } from './index.ts';
import { compileSearch, type CompiledSearch, type SqlValue } from './search_operations.ts';

const inClause = (values: readonly string[]) => ({
  sql: values.map(() => '?').join(', '),
  params: [...values],
});

/** The number of default preview files of a folder. */
export const DEFAULT_PREVIEW_COUNT = 4;

export type DirectoryEntry = {
  kind: 'directory';
  path: string;
  name: string;
  /** Matching locations below the directory, recursive. */
  fileCount: number;
  /** Matching missing locations below the directory, recursive. */
  missingCount: number;
  /** All the pinned files, or else up to 4 default preview files. */
  previewFileIds: number[];
  /** True when `previewFileIds` holds the pins. */
  pinned: boolean;
};

export type FileEntry = {
  kind: 'file';
  locationId: number;
  path: string;
  name: string;
  /** True when this location is missing. */
  missing: boolean;
  /** The file summary, with `path`, `name` and `missing` of this location. */
  file: FileSummary;
};

export type FolderEntry = DirectoryEntry | FileEntry;

export type FolderListing = {
  /** Directories plus direct files, ignoring limit and offset. */
  total: number;
  /** Directories by name first, then files. */
  entries: FolderEntry[];
};

export type FolderInfo = {
  path: string;
  /** The last segment of the path, '' for the root. */
  name: string;
  fileCount: number;
  directFileCount: number;
  directoryCount: number;
  missingCount: number;
  /** The sum of the file sizes of the locations (a file with 2 locations counts 2 times). */
  totalSize: number;
  /** The earliest `created_at` of the locations (epoch ms), or null. */
  earliestCreated: number | null;
  /** The latest `modified_at` of the locations (epoch ms), or null. */
  latestModified: number | null;
  pinnedFileIds: number[];
  previewFileIds: number[];
};

export type ListFolderOptions = { query?: string; limit?: number; offset?: number };

/** The FROM and WHERE parts that select the locations below `dir` that match the query.
 *  `@sep` and `@offset` are named parameters; the other parameters are positional. */
type Scope = {
  /** `locations l JOIN files ... WHERE ...`, without the word FROM. */
  from: string;
  params: SqlValue[];
  named: { sep: string; offset: number };
  compiled: CompiledSearch;
};

function scopeOf(
  db: Db,
  libraryId: number,
  dir: string,
  query: string,
  sep: string,
  compiled: CompiledSearch = compileSearch(db, query, libraryId),
): Scope {
  const range = childRange(dir, sep);
  const parts = ['l.library_id = ?', 'l.path >= ?'];
  const params: SqlValue[] = [libraryId, range.lo];
  if (range.hi !== null) {
    parts.push('l.path < ?');
    params.push(range.hi);
  }
  if (compiled.where !== null) {
    parts.push(compiled.where.sql);
    params.push(...compiled.where.params);
  }
  return {
    from: `locations l JOIN files ON files.file_id = l.file_id WHERE ${parts.join(' AND ')}`,
    params,
    named: { sep, offset: range.offset },
    compiled,
  };
}

//`rest` is the part of the path below the directory. It holds a separator only when the
//location is in a subdirectory, and its first segment is that subdirectory.
const REST = 'substr(l.path, @offset)';
const SEGMENT = `substr(${REST}, 1, instr(${REST}, @sep) - 1)`;
const IN_SUBDIRECTORY = `instr(${REST}, @sep) > 0`;
const DIRECT = `instr(${REST}, @sep) = 0`;

const joinDir = (dir: string, name: string, sep: string) => (dir === '' ? name : dir + sep + name);

type DirRow = { name: string; file_count: number; missing_count: number };

function directoryRows(db: Db, scope: Scope): DirRow[] {
  return db
    .prepare(
      `SELECT ${SEGMENT} AS name, COUNT(*) AS file_count, SUM(l.missing) AS missing_count
       FROM ${scope.from} AND ${IN_SUBDIRECTORY}
       GROUP BY name ORDER BY name COLLATE NOCASE, name`,
    )
    .all(...scope.params, scope.named) as DirRow[];
}

/** The pinned files of each stored directory path that still have a location in the library,
 *  in the order they were pinned. */
function pinnedFiles(db: Db, libraryId: number, dirs: readonly string[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (dirs.length === 0) return out;
  const { sql, params } = inClause(dirs);
  //The EXISTS refers to the pin row, not to a file row: the pins are few.
  const rows = db
    .prepare(
      `SELECT fp.path, fp.file_id FROM folder_previews fp
       WHERE fp.library_id = ? AND fp.path IN (${sql})
         AND EXISTS (SELECT 1 FROM locations x WHERE x.file_id = fp.file_id AND x.library_id = ?)
       ORDER BY fp.rowid`,
    )
    .all(libraryId, ...params, libraryId) as { path: string; file_id: number }[];
  for (const row of rows) {
    const list = out.get(row.path);
    if (list) list.push(row.file_id);
    else out.set(row.path, [row.file_id]);
  }
  return out;
}

const PREVIEWABLE = inClause(PREVIEWABLE_EXTENSIONS);

/** Up to 4 direct-child files of `dir` that are present, have a previewable extension and
 *  match the query, by path. The scan follows the index order, so it stops at the 4th match. */
function defaultPreviews(
  db: Db,
  libraryId: number,
  dir: string,
  compiled: CompiledSearch,
  sep: string,
): number[] {
  const scope = scopeOf(db, libraryId, dir, '', sep, compiled);
  const rows = db
    .prepare(
      `SELECT l.file_id FROM ${scope.from}
         AND ${DIRECT} AND l.missing = 0 AND l.extension IN (${PREVIEWABLE.sql})
       ORDER BY l.path LIMIT ${DEFAULT_PREVIEW_COUNT}`,
    )
    .all(...scope.params, ...PREVIEWABLE.params, scope.named) as { file_id: number }[];
  return rows.map((r) => r.file_id);
}

/** One page of the entries of the stored directory `dir`: subdirectories by name, then direct
 *  files (by the query's `sort:` commands, then by path). Each directory on the page gets its
 *  preview files. Throws SearchSyntaxError for a bad query. */
export function listFolder(
  db: Db,
  libraryId: number,
  dir: string,
  { query = '', limit = 100, offset = 0 }: ListFolderOptions = {},
  sep: string = Path.sep,
): FolderListing {
  const scope = scopeOf(db, libraryId, dir, query, sep);
  const dirs = directoryRows(db, scope);
  const directFiles = (
    db
      .prepare(`SELECT COUNT(*) AS total FROM ${scope.from} AND ${DIRECT}`)
      .get(...scope.params, scope.named) as { total: number }
  ).total;

  const dirPage = dirs.slice(offset, offset + limit);
  const fileLimit = limit - dirPage.length;
  const fileOffset = Math.max(0, offset - dirs.length);

  const dirPaths = dirPage.map((d) => joinDir(dir, d.name, sep));
  const pins = pinnedFiles(db, libraryId, dirPaths);
  const entries: FolderEntry[] = dirPage.map((d, i): DirectoryEntry => {
    const stored = dirPaths[i]!;
    const pinned = pins.get(stored);
    return {
      kind: 'directory',
      path: toApiPath(stored, sep),
      name: d.name,
      fileCount: d.file_count,
      missingCount: d.missing_count,
      previewFileIds: pinned ?? defaultPreviews(db, libraryId, stored, scope.compiled, sep),
      pinned: pinned !== undefined,
    };
  });

  if (fileLimit > 0 && fileOffset < directFiles) {
    const { orderBy, orderParams } = scope.compiled;
    const rows = db
      .prepare(
        `SELECT l.location_id, l.file_id, l.path, l.missing FROM ${scope.from} AND ${DIRECT}
         ORDER BY ${[...orderBy, 'l.path'].join(', ')} LIMIT ? OFFSET ?`,
      )
      .all(...scope.params, ...orderParams, fileLimit, fileOffset, scope.named) as {
      location_id: number;
      file_id: number;
      path: string;
      missing: number;
    }[];
    const summaries = new Map(
      getFileSummaries(
        db,
        rows.map((r) => r.file_id),
        libraryId,
      ).map((s) => [s.fileId, s]),
    );
    for (const row of rows) {
      const summary = summaries.get(row.file_id);
      if (!summary) continue;
      const path = toApiPath(row.path, sep);
      const name = baseName(row.path, sep);
      const missing = row.missing !== 0;
      entries.push({
        kind: 'file',
        locationId: row.location_id,
        path,
        name,
        missing,
        file: { ...summary, path, name, missing },
      });
    }
  }

  return { total: dirs.length + directFiles, entries };
}

/** True for the root, and for a stored directory with at least one location below it. */
export function folderExists(
  db: Db,
  libraryId: number,
  dir: string,
  sep: string = Path.sep,
): boolean {
  if (dir === '') return true;
  const { lo, hi } = childRange(dir, sep);
  return (
    db
      .prepare('SELECT 1 FROM locations WHERE library_id = ? AND path >= ? AND path < ? LIMIT 1')
      .get(libraryId, lo, hi) !== undefined
  );
}

/** The totals of the matching locations below the stored directory `dir`, and its previews.
 *  Throws SearchSyntaxError for a bad query. */
export function folderInfo(
  db: Db,
  libraryId: number,
  dir: string,
  query = '',
  sep: string = Path.sep,
): FolderInfo {
  const scope = scopeOf(db, libraryId, dir, query, sep);
  const row = db
    .prepare(
      `SELECT COUNT(*) AS file_count,
         COALESCE(SUM(${DIRECT}), 0) AS direct_file_count,
         COUNT(DISTINCT CASE WHEN ${IN_SUBDIRECTORY} THEN ${SEGMENT} END) AS directory_count,
         COALESCE(SUM(l.missing), 0) AS missing_count,
         COALESCE(SUM(files.size), 0) AS total_size,
         MIN(l.created_at) AS earliest_created,
         MAX(l.modified_at) AS latest_modified
       FROM ${scope.from}`,
    )
    .get(...scope.params, scope.named) as {
    file_count: number;
    direct_file_count: number;
    directory_count: number;
    missing_count: number;
    total_size: number;
    earliest_created: number | null;
    latest_modified: number | null;
  };
  const pinnedFileIds = pinnedFiles(db, libraryId, [dir]).get(dir) ?? [];
  return {
    path: toApiPath(dir, sep),
    name: baseName(dir, sep),
    fileCount: row.file_count,
    directFileCount: row.direct_file_count,
    directoryCount: row.directory_count,
    missingCount: row.missing_count,
    totalSize: row.total_size,
    earliestCreated: row.earliest_created,
    latestModified: row.latest_modified,
    pinnedFileIds,
    previewFileIds:
      pinnedFileIds.length > 0
        ? pinnedFileIds
        : defaultPreviews(db, libraryId, dir, scope.compiled, sep),
  };
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');

/** The names of the subdirectories of the stored directory `dir` that start with `prefix`
 *  (case-insensitive for ASCII letters), by name. It ignores search queries: the path bar
 *  uses it for completion. */
export function childDirectoryNames(
  db: Db,
  libraryId: number,
  dir: string,
  prefix: string,
  limit: number,
  sep: string = Path.sep,
): string[] {
  const scope = scopeOf(db, libraryId, dir, '', sep);
  const rows = db
    .prepare(
      `SELECT DISTINCT ${SEGMENT} AS name FROM ${scope.from} AND ${IN_SUBDIRECTORY}
         AND ${SEGMENT} LIKE ? ESCAPE '\\'
       ORDER BY name COLLATE NOCASE, name LIMIT ?`,
    )
    .all(...scope.params, `${escapeLike(prefix)}%`, limit, scope.named) as { name: string }[];
  return rows.map((r) => r.name);
}

/** Replaces the pinned preview files of the stored directory `dir`. The caller checks that
 *  each file has a location in the library. */
export function setFolderPreviews(
  db: Db,
  libraryId: number,
  dir: string,
  fileIds: readonly number[],
): void {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO folder_previews (library_id, path, file_id, created_at)
     VALUES (?, ?, ?, ?)`,
  );
  db.transaction(() => {
    clearFolderPreviews(db, libraryId, dir);
    const now = new Date().toISOString();
    for (const fileId of fileIds) insert.run(libraryId, dir, fileId, now);
  })();
}

/** Removes the pinned preview files of the stored directory `dir`. */
export function clearFolderPreviews(db: Db, libraryId: number, dir: string): void {
  db.prepare('DELETE FROM folder_previews WHERE library_id = ? AND path = ?').run(libraryId, dir);
}
