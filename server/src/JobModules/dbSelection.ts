//The selection walker for jobs with `source: 'database'`. It finds the files in a selected
//directory from the scanned `locations` rows, not from the disk, so an unscanned file is not
//in the selection. The selection query filters the directory contents only.

import * as Path from 'node:path';
import type Database from 'better-sqlite3';
import { childRange } from '../db/folder_paths.ts';
import type { Db } from '../db/index.ts';
import { libraryHasMerges, resolvePrimaries } from '../db/merge_operations.ts';
import { compileSearch, type Compiled, type SqlValue } from '../db/search_operations.ts';
import {
  makeIgnoreMatcher,
  selectedFileLocations,
  selectionRoots,
  type JobSelection,
  type QueuedFile,
} from './selection.ts';

/** The number of locations that one database call reads. */
export const DB_SELECTION_PAGE = 500;

/**
 * One file that the walker found, at one of its present locations. `fileId` is the primary of
 * the file's group (or the file itself when it has no group). `locationFileId` is the file at
 * `path`, which can be a member of the group. The image at `path` describes the group.
 */
export type DbSelectionEntry = {
  source: 'file';
  path: string;
  fileId: number;
  locationFileId: number;
};

type Statement = Database.Statement<SqlValue[]>;
type LocationRow = { path: string; file_id: number; missing: number };

/** A selection directory ('.' is the library root) in the stored form ('' is the root). */
const storedDirectory = (dir: string) => (dir === '.' ? '' : dir);

/**
 * Walks the selected directories in path order, then the selected file IDs. It reads the
 * directories in pages of `pageSize` locations with a keyset on `locations.path`, so it has no
 * size limit. Each step does one database call or gives at most one entry. It skips ignored
 * paths and missing locations, and gives each file one time only. With `eachLocation`, the
 * directory phase gives every present location, so a file with 2 locations comes 2 times.
 * With `resolvePrimaries` (the default), each file ID is its group's primary, so a group comes
 * one time through any of its members.
 */
export class DbSelectionWalker {
  readonly counters = { ignored: 0, skipped: 0, notInLibrary: 0, missing: 0 };
  /** The directories that the walk covers, after the walker removed nested ones. */
  readonly roots: string[];

  private db: Db;
  private libraryId: number;
  private selection: JobSelection;
  private sep: string;
  private pageSize: number;
  private where: Compiled | null;
  private isIgnored: (path: string) => boolean;
  private hasIgnores: boolean;
  private eachLocation: boolean;
  private resolve: boolean;
  /** True when the library has merge groups. Without them, no lookup runs. */
  private hasMerges: boolean;
  /** Maps the file IDs of the current page (or of the file queue) to their primaries. */
  private primaries = new Map<number, number>();
  /** The primary IDs that the walk has given. */
  private seen = new Set<number>();
  private statements = new Map<boolean, Statement>();

  private rootIndex = 0;
  /** The last path read in the current root, or null before its first page. */
  private cursor: string | null = null;
  private page: LocationRow[] = [];
  private pageIndex = 0;
  /** True when the last page of the current root was full, so more rows can follow. */
  private morePages = true;
  private fileQueue: QueuedFile[] | null = null;

  constructor(args: {
    db: Db;
    libraryId: number;
    selection: JobSelection;
    pageSize?: number;
    sep?: string;
    /** Give every location in the directories, not only the first location of each file. */
    eachLocation?: boolean;
    /** Give each group through its primary. When false, `fileId` is `locationFileId`. */
    resolvePrimaries?: boolean;
  }) {
    this.db = args.db;
    this.libraryId = args.libraryId;
    this.selection = args.selection;
    this.sep = args.sep ?? Path.sep;
    this.pageSize = args.pageSize ?? DB_SELECTION_PAGE;
    this.roots = selectionRoots(args.selection.directories);
    const query = args.selection.query;
    this.where =
      query !== null && this.roots.length > 0
        ? compileSearch(args.db, query, args.libraryId).where
        : null;
    this.isIgnored = makeIgnoreMatcher(args.selection.ignorePaths);
    this.hasIgnores = args.selection.ignorePaths.length > 0;
    this.eachLocation = args.eachLocation ?? false;
    this.resolve = args.resolvePrimaries ?? true;
    this.hasMerges = this.resolve && libraryHasMerges(args.db, args.libraryId);
  }

  step(): { entry?: DbSelectionEntry; done: boolean } {
    if (this.rootIndex < this.roots.length) return this.stepDirectory();
    return this.stepFile();
  }

  private stepDirectory(): { entry?: DbSelectionEntry; done: boolean } {
    const root = this.roots[this.rootIndex]!;
    if (this.cursor === null && this.hasIgnores && this.isIgnored(root)) {
      this.counters.ignored++;
      this.nextRoot();
      return { done: false };
    }
    const row = this.page[this.pageIndex];
    if (row) {
      this.pageIndex++;
      return { entry: this.take(root, row), done: false };
    }
    if (!this.morePages) {
      this.nextRoot();
      return { done: false };
    }
    this.loadPage(root);
    return { done: false };
  }

  private nextRoot() {
    this.rootIndex++;
    this.cursor = null;
    this.page = [];
    this.pageIndex = 0;
    this.morePages = true;
  }

  private loadPage(root: string) {
    const range = childRange(storedDirectory(root), this.sep);
    const params: SqlValue[] = [this.libraryId, this.cursor ?? range.lo];
    if (range.hi !== null) params.push(range.hi);
    if (this.where !== null) params.push(...this.where.params);
    params.push(this.pageSize);
    this.page = this.statement(range.hi !== null).all(...params) as LocationRow[];
    this.primaries = this.lookupPrimaries(this.page.map((row) => row.file_id));
    this.pageIndex = 0;
    this.morePages = this.page.length === this.pageSize;
    const last = this.page[this.page.length - 1];
    if (last) this.cursor = last.path;
  }

  /** The page query, with or without an upper bound. A path is never equal to `lo`, so
   *  `path > lo` holds the full range. */
  private statement(bounded: boolean): Statement {
    let statement = this.statements.get(bounded);
    if (statement) return statement;
    const parts = ['l.library_id = ?', 'l.path > ?'];
    if (bounded) parts.push('l.path < ?');
    if (this.where !== null) parts.push(this.where.sql);
    const join = this.where !== null ? 'JOIN files ON files.file_id = l.file_id' : '';
    statement = this.db.prepare<SqlValue[]>(
      `SELECT l.path, l.file_id, l.missing FROM locations l ${join}
       WHERE ${parts.join(' AND ')} ORDER BY l.path LIMIT ?`,
    );
    this.statements.set(bounded, statement);
    return statement;
  }

  /** The primaries of the given file IDs. Without merges in the library, it does no lookup. */
  private lookupPrimaries(fileIds: number[]): Map<number, number> {
    if (!this.hasMerges) return new Map();
    return resolvePrimaries(this.db, this.libraryId, fileIds);
  }

  private primaryOf(fileId: number): number {
    return this.primaries.get(fileId) ?? fileId;
  }

  private take(root: string, row: LocationRow): DbSelectionEntry | undefined {
    if (this.ignoredBelow(root, row.path)) {
      this.counters.ignored++;
      return undefined;
    }
    if (row.missing !== 0) {
      this.counters.missing++;
      return undefined;
    }
    const fileId = this.primaryOf(row.file_id);
    if (this.seen.has(fileId) && !this.eachLocation) return undefined;
    this.seen.add(fileId);
    return { source: 'file', path: row.path, fileId, locationFileId: row.file_id };
  }

  /** True when the path, or a directory between the root and the path, is on the ignore
   *  list. The disk walk checks the same paths, so both walkers ignore the same files. */
  private ignoredBelow(root: string, path: string): boolean {
    if (!this.hasIgnores) return false;
    const sep = this.sep;
    let index = path.indexOf(sep, root === '.' ? 0 : root.length + 1);
    while (index !== -1) {
      if (this.isIgnored(path.slice(0, index))) return true;
      index = path.indexOf(sep, index + 1);
    }
    return this.isIgnored(path);
  }

  private stepFile(): { entry?: DbSelectionEntry; done: boolean } {
    if (this.fileQueue === null) {
      this.fileQueue = selectedFileLocations(
        this.db,
        this.selection.fileIds,
        this.libraryId,
        this.counters,
      );
      this.primaries = this.lookupPrimaries(this.fileQueue.map((file) => file.fileId));
      return { done: false };
    }
    const next = this.fileQueue.shift();
    if (!next) return { done: true };
    const fileId = this.primaryOf(next.fileId);
    if (this.seen.has(fileId)) return { done: false };
    if (this.isIgnored(next.path)) {
      this.counters.ignored++;
      return { done: false };
    }
    this.seen.add(fileId);
    return {
      entry: { source: 'file', path: next.path, fileId, locationFileId: next.fileId },
      done: false,
    };
  }
}
