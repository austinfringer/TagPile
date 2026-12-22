//Folder view data. Folders come from the prefixes of `locations.path`: there is no folder
//table, so a folder with no locations below it does not exist. Every function takes a
//directory in the stored form and does a range scan `path >= lo AND path < hi` on the
//(library_id, path) index. Missing locations count. Paths in the results are in the API form.
//
//Each location is one entry: a file with 2 locations in a folder shows 2 times and counts 2
//times. A search query filters the locations by their file, recursively, so a folder with no
//matching location below it does not show.

import Path from 'node:path';
import { getFileSummaries, type FileSummary } from './file_operations.ts';
import { baseName, childRange, toApiPath } from './folder_paths.ts';
import type { Db } from './index.ts';
import { groupBySets, libraryHasSets, setIdsByFile, setNames } from './set_operations.ts';
import {
  compileSearch,
  type CompiledSearch,
  type SortCommand,
  type SqlValue,
} from './search_operations.ts';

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
  /** The number of distinct content hashes of the file of this location. */
  variantCount: number;
};

/** The direct files of a folder that belong to one set (2 or more different files in the
 *  folder). The members are the files in the folder, then the other matching files of the set
 *  (each with its own shown location). The first member is the cover. */
export type SetEntry = {
  kind: 'set';
  setId: number;
  name: string;
  /** `set:<id>`, a key that no file or directory path has. */
  path: string;
  members: FileEntry[];
};

export type FolderEntry = DirectoryEntry | FileEntry | SetEntry;

export type FolderListing = {
  /** Directories plus direct files, ignoring limit and offset. */
  total: number;
  /** Directories first, then files, each by the `sort:` commands and then by name. */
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

/** The lowercase extensions that can have a preview: `PreviewService.extensions`. Default
 *  folder previews come only from these files. */
export type PreviewOptions = { previewExtensions: readonly string[] };

export type ListFolderOptions = PreviewOptions & {
  /** Collapse the direct files that share a set into set entries. */
  sets?: boolean;
  query?: string;
  limit?: number;
  offset?: number;
};
export type FolderInfoOptions = PreviewOptions & { query?: string };

/** The FROM and WHERE parts that select the locations below `dir` that match the query.
 *  `@sep` and `@offset` are named parameters; the other parameters are positional. */
type Scope = {
  /** `locations l JOIN files ... WHERE ...`, without the word FROM. */
  from: string;
  params: SqlValue[];
  /** `locations l WHERE ...` with the library and the directory range only: no join, no
   *  query terms. It reads the covering index alone. */
  plainFrom: string;
  plainParams: SqlValue[];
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
  const plainFrom = `locations l WHERE ${parts.join(' AND ')}`;
  const plainParams = [...params];
  const fileJoin = 'JOIN files ON files.file_id = l.file_id';
  if (compiled.where !== null) {
    parts.push(compiled.where.sql);
    params.push(...compiled.where.params);
  }
  return {
    from: `locations l ${fileJoin} WHERE ${parts.join(' AND ')}`,
    params,
    plainFrom,
    plainParams,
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

type DirCounts = { file_count: number; missing_count: number };

/** SQLite's NOCASE folds ASCII letters only. */
const foldAscii = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
/** Sorts names in place by NOCASE, then by the exact name. It folds each name one time:
 *  folding in the comparator costs more than the sort for a large directory. */
function sortByName(names: string[]) {
  const keyed = names.map((name) => ({ name, key: foldAscii(name) }));
  keyed.sort((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (let i = 0; i < keyed.length; i++) names[i] = keyed[i]!.name;
}

/** The sort keys of one subdirectory: the sum of the file sizes, the latest `modified_at`
 *  and the earliest `created_at` of the matching locations below it. */
type DirKeys = {
  total_size: number;
  latest_modified: number | null;
  earliest_created: number | null;
};

const keyOf = (keys: DirKeys, field: SortCommand['field']): number | null =>
  field === 'size'
    ? keys.total_size
    : field === 'modified_at'
      ? keys.latest_modified
      : keys.earliest_created;

/** Sorts names in place by the `sort:` commands, then by name. A null key sorts last in
 *  both directions, as it does for files. */
function sortByKeys(names: string[], keys: Map<string, DirKeys>, sorts: readonly SortCommand[]) {
  sortByName(names);
  const rank = new Map(names.map((name, i) => [name, i]));
  names.sort((a, b) => {
    for (const { field, descending } of sorts) {
      const x = keyOf(keys.get(a)!, field);
      const y = keyOf(keys.get(b)!, field);
      if (x === y) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      return descending ? y - x : x - y;
    }
    return rank.get(a)! - rank.get(b)!;
  });
}

type DirectoryScan = {
  /** The subdirectory names, in listing order. */
  names: string[];
  /** The matching locations that are direct children of the directory. */
  directFiles: number;
  /** Counts for the names that the scan already has counts for. */
  counts: Map<string, DirCounts>;
};

/** The skip scan checks its progress after this number of subdirectories. */
export const SKIP_WINDOW = 256;
/** One skip costs about the same time as reading this number of index rows. When the
 *  subdirectories of a window hold fewer rows than this on average, the scan reads the
 *  rest of the range in one grouped pass. */
const ROWS_PER_SKIP = 40;

/** The counts of the locations in the subtree of the stored directory `child`. It reads the
 *  covering index only. */
function subtreeCounts(db: Db, libraryId: number, child: string, sep: string): DirCounts {
  const { lo, hi } = childRange(child, sep);
  return db
    .prepare(
      `SELECT COUNT(*) AS file_count, COALESCE(SUM(missing), 0) AS missing_count
       FROM locations WHERE library_id = ? AND path >= ? AND path < ?`,
    )
    .get(libraryId, lo, hi) as DirCounts;
}

type GroupRow = { name: string | null } & DirCounts & Partial<DirKeys>;

/** Adds grouped rows (a null name holds the direct files) to a scan. */
function addGroups(scan: DirectoryScan, rows: readonly GroupRow[]) {
  for (const row of rows) {
    if (row.name === null) scan.directFiles += row.file_count;
    else {
      scan.names.push(row.name);
      scan.counts.set(row.name, row);
    }
  }
}

/** The subdirectories and the direct file count of a directory. A query with terms or with
 *  `sort:` commands groups the matching locations in one pass; with `sort:` commands the pass
 *  also gets the sort keys, and the names are in sort order. Without either, the scan first skips: it finds the first
 *  location of a subdirectory, then jumps to the end of that subtree, so it does not read the
 *  rows of the subtrees. This is fast for a few large subdirectories. For many small
 *  subdirectories one statement for each skip costs more than reading the rows, so after each
 *  window of skips the scan counts the rows it skipped, and when they are few it reads the
 *  rest of the range in one grouped pass. */
function scanDirectory(db: Db, libraryId: number, dir: string, scope: Scope): DirectoryScan {
  const { sep, offset } = scope.named;
  const scan: DirectoryScan = { names: [], directFiles: 0, counts: new Map() };
  const group = (from: string, where: string) =>
    `SELECT CASE WHEN ${IN_SUBDIRECTORY} THEN ${SEGMENT} END AS name,
       COUNT(*) AS file_count, COALESCE(SUM(l.missing), 0) AS missing_count
     FROM ${from} ${where} GROUP BY name`;
  const { sorts } = scope.compiled;
  if (sorts.length > 0) {
    //The scan reads the size of each location.
    const rows = db
      .prepare(
        `SELECT CASE WHEN ${IN_SUBDIRECTORY} THEN ${SEGMENT} END AS name,
           COUNT(*) AS file_count, COALESCE(SUM(l.missing), 0) AS missing_count,
           COALESCE(SUM(l.size), 0) AS total_size,
           MAX(l.modified_at) AS latest_modified, MIN(l.created_at) AS earliest_created
         FROM ${scope.from} GROUP BY name`,
      )
      .all(...scope.params, scope.named) as (GroupRow & DirKeys)[];
    addGroups(scan, rows);
    sortByKeys(scan.names, new Map(rows.map((row) => [row.name ?? '', row])), sorts);
    return scan;
  }
  if (scope.compiled.where !== null) {
    addGroups(
      scan,
      db.prepare(group(scope.from, '')).all(...scope.params, scope.named) as GroupRow[],
    );
    sortByName(scan.names);
    return scan;
  }

  const { lo, hi } = childRange(dir, sep);
  const upper = hi === null ? '' : 'AND l.path < @hi';
  const bounds = hi === null ? {} : { hi };
  const next = db.prepare(
    `SELECT l.path, ${SEGMENT} AS name FROM locations l
     WHERE l.library_id = @lib AND l.path >= @from ${upper}
       AND ${IN_SUBDIRECTORY}
     ORDER BY l.path LIMIT 1`,
  );
  const countTo = db.prepare(
    'SELECT COUNT(*) AS n FROM locations WHERE library_id = @lib AND path >= @from AND path < @to',
  );
  const countFrom = db.prepare(
    'SELECT COUNT(*) AS n FROM locations WHERE library_id = @lib AND path >= @from',
  );
  const count = (from: string, to: string | null) =>
    (to === null
      ? (countFrom.get({ lib: libraryId, from }) as { n: number })
      : (countTo.get({ lib: libraryId, from, to }) as { n: number })
    ).n;

  let cursor = lo;
  let windowStart = cursor;
  let skips = 0;
  for (;;) {
    const row = next.get({ lib: libraryId, from: cursor, offset, sep, ...bounds }) as
      { path: string; name: string } | undefined;
    //The rows from the cursor up to the first subdirectory row are direct files.
    scan.directFiles += count(cursor, row?.path ?? hi);
    if (!row) break;
    scan.names.push(row.name);
    cursor = childRange(joinDir(dir, row.name, sep), sep).hi!;
    if (++skips % SKIP_WINDOW !== 0) continue;
    if (count(windowStart, cursor) >= SKIP_WINDOW * ROWS_PER_SKIP) {
      windowStart = cursor;
      continue;
    }
    //The cursor is at the end of a subtree, so no subdirectory is split between the parts.
    const rows = db
      .prepare(group('locations l', `WHERE l.library_id = @lib AND l.path >= @from ${upper}`))
      .all({ lib: libraryId, from: cursor, offset, sep, ...bounds }) as GroupRow[];
    addGroups(scan, rows);
    break;
  }
  sortByName(scan.names);
  return scan;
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

/** Up to 4 direct-child files of `dir` that are present, have a previewable extension and
 *  match the query, by path. The scan follows the index order, so it stops at the 4th match. */
function defaultPreviews(
  db: Db,
  libraryId: number,
  dir: string,
  compiled: CompiledSearch,
  previewExtensions: readonly string[],
  sep: string,
): number[] {
  if (previewExtensions.length === 0) return [];
  const PREVIEWABLE = inClause(previewExtensions);
  const scope = scopeOf(db, libraryId, dir, '', sep, compiled);
  //With no query terms the join is not needed, and the covering index holds every column.
  const plain = compiled.where === null;
  const rows = db
    .prepare(
      `SELECT l.file_id FROM ${plain ? scope.plainFrom : scope.from}
         AND ${DIRECT} AND l.missing = 0 AND l.extension IN (${PREVIEWABLE.sql})
       ORDER BY l.path LIMIT ${DEFAULT_PREVIEW_COUNT}`,
    )
    .all(...(plain ? scope.plainParams : scope.params), ...PREVIEWABLE.params, scope.named) as {
    file_id: number;
  }[];
  return rows.map((r) => r.file_id);
}

/** True when one file has 2 or more matching locations directly in the folder. */
function hasRepeatedDirectFile(db: Db, scope: Scope): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM ${scope.from} AND ${DIRECT} GROUP BY l.file_id HAVING COUNT(*) > 1 LIMIT 1`,
      )
      .get(...scope.params, scope.named) !== undefined
  );
}

/** One page of the entries of the stored directory `dir`: subdirectories, then direct files.
 *  Both go by the query's `sort:` commands, then by name (directories) or path (files). A
 *  directory sorts by the sum of its file sizes (`size`), its latest `modified_at`, or its
 *  earliest `created_at`, over the matching locations below it. Each directory on the page gets its
 *  preview files. Throws SearchSyntaxError for a bad query. */
export function listFolder(
  db: Db,
  libraryId: number,
  dir: string,
  { query = '', limit = 100, offset = 0, previewExtensions, sets = false }: ListFolderOptions,
  sep: string = Path.sep,
): FolderListing {
  const scope = scopeOf(db, libraryId, dir, query, sep);
  const { names, directFiles, counts } = scanDirectory(db, libraryId, dir, scope);

  const dirPage = names.slice(offset, offset + limit);
  const fileLimit = limit - dirPage.length;
  const fileOffset = Math.max(0, offset - names.length);

  const dirPaths = dirPage.map((name) => joinDir(dir, name, sep));
  const pins = pinnedFiles(db, libraryId, dirPaths);
  const entries: FolderEntry[] = dirPage.map((name, i): DirectoryEntry => {
    const stored = dirPaths[i]!;
    const pinned = pins.get(stored);
    const count = counts.get(name) ?? subtreeCounts(db, libraryId, stored, sep);
    return {
      kind: 'directory',
      path: toApiPath(stored, sep),
      name,
      fileCount: count.file_count,
      missingCount: count.missing_count,
      previewFileIds:
        pinned ?? defaultPreviews(db, libraryId, stored, scope.compiled, previewExtensions, sep),
      pinned: pinned !== undefined,
    };
  });

  //With sets in the library, the page needs all the direct files: a set shows as one entry.
  //A file with several locations in this folder (merged duplicates) also shows as one entry.
  const withSets =
    sets && directFiles > 0 && (libraryHasSets(db, libraryId) || hasRepeatedDirectFile(db, scope));
  let fileTotal = directFiles;
  if (fileLimit > 0 && (withSets ? directFiles > 0 : fileOffset < directFiles)) {
    const { orderBy, orderParams } = scope.compiled;
    const plain = scope.compiled.where === null && orderBy.length === 0;
    const paged = withSets ? '' : ' LIMIT ? OFFSET ?';
    const found = db
      .prepare(
        `SELECT l.location_id, l.file_id, l.path, l.missing
         FROM ${plain ? scope.plainFrom : scope.from} AND ${DIRECT}
         ORDER BY ${[...orderBy, 'l.path'].join(', ')}${paged}`,
      )
      .all(
        ...(plain ? scope.plainParams : scope.params),
        ...orderParams,
        ...(withSets ? [] : [fileLimit, fileOffset]),
        scope.named,
      ) as {
      location_id: number;
      file_id: number;
      path: string;
      missing: number;
    }[];
    const seen = new Set<number>();
    const rows = withSets
      ? found.filter((r) => !seen.has(r.file_id) && seen.add(r.file_id))
      : found;
    const grouped = withSets
      ? groupBySets(
          rows,
          (r) => r.file_id,
          setIdsByFile(
            db,
            rows.map((r) => r.file_id),
          ),
        )
      : rows.map((row) => ({ kind: 'item' as const, item: row }));
    if (withSets) fileTotal = grouped.length;
    const shown = withSets ? grouped.slice(fileOffset, fileOffset + fileLimit) : grouped;
    //A set shows all its matching files, also those with no location in this folder. These
    //files show with their own shown location. This does not follow the file system: it
    //keeps the variants in one element.
    const { where } = scope.compiled;
    const matching = db.prepare(
      `SELECT files.file_id FROM file_set_members m JOIN files ON files.file_id = m.file_id
       WHERE m.set_id = ? AND files.library_id = ?${where === null ? '' : ` AND ${where.sql}`}
       ORDER BY files.file_id`,
    );
    const outside = new Map<number, number[]>();
    for (const g of shown) {
      if (g.kind !== 'set') continue;
      const inside = new Set(g.items.map((r) => r.file_id));
      const ids = (
        matching.all(g.setId, libraryId, ...(where?.params ?? [])) as { file_id: number }[]
      )
        .map((r) => r.file_id)
        .filter((id) => !inside.has(id));
      outside.set(g.setId, ids);
    }
    const summaries = new Map(
      getFileSummaries(
        db,
        [
          ...shown.flatMap((g) =>
            g.kind === 'item' ? [g.item.file_id] : g.items.map((r) => r.file_id),
          ),
          ...[...outside.values()].flat(),
        ],
        libraryId,
      ).map((s) => [s.fileId, s]),
    );
    const toEntry = (row: (typeof rows)[number]): FileEntry | null => {
      const summary = summaries.get(row.file_id);
      if (!summary) return null;
      const path = toApiPath(row.path, sep);
      const name = baseName(row.path, sep);
      const missing = row.missing !== 0;
      return {
        kind: 'file',
        locationId: row.location_id,
        path,
        name,
        missing,
        file: { ...summary, path, name, missing },
        variantCount: summary.variantCount,
      };
    };
    const labels = setNames(
      db,
      shown.flatMap((g) => (g.kind === 'set' ? [g.setId] : [])),
    );
    for (const g of shown) {
      if (g.kind === 'item') {
        const entry = toEntry(g.item);
        if (entry) entries.push(entry);
        continue;
      }
      const members = g.items.flatMap((row) => toEntry(row) ?? []);
      for (const id of outside.get(g.setId) ?? []) {
        const file = summaries.get(id);
        if (!file) continue;
        members.push({
          kind: 'file',
          locationId: file.coverLocationId,
          path: file.path,
          name: file.name,
          missing: file.missing,
          file,
          variantCount: file.variantCount,
        });
      }
      if (members.length > 0) {
        entries.push({
          kind: 'set',
          setId: g.setId,
          name: labels.get(g.setId) ?? '',
          path: `set:${g.setId}`,
          members,
        });
      }
    }
  }

  return { total: names.length + fileTotal, entries };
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
  { query = '', previewExtensions }: FolderInfoOptions,
  sep: string = Path.sep,
): FolderInfo {
  const scope = scopeOf(db, libraryId, dir, query, sep);
  const row = db
    .prepare(
      `SELECT COUNT(*) AS file_count,
         COALESCE(SUM(${DIRECT}), 0) AS direct_file_count,
         COUNT(DISTINCT CASE WHEN ${IN_SUBDIRECTORY} THEN ${SEGMENT} END) AS directory_count,
         COALESCE(SUM(l.missing), 0) AS missing_count,
         COALESCE(SUM(l.size), 0) AS total_size,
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
        : defaultPreviews(db, libraryId, dir, scope.compiled, previewExtensions, sep),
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
