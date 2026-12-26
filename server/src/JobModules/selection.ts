import * as Path from 'node:path';
import type { Db } from '../db/index.ts';
import * as fileOps from '../db/file_operations.ts';
import { parseQuery, SearchSyntaxError } from '../db/search_operations.ts';
import { isPositiveInt } from '../routes/util.ts';

export interface ScanStats {
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
  birthtimeMs: number;
  mtimeMs: number;
}

export interface ScanFs {
  lstatSync(path: string): ScanStats;
  readdirSync(path: string): string[];
  existsSync(path: string): boolean;
  readFileSync(path: string): Buffer;
  openSync(path: string, flags: number): number;
  readSync(fd: number, buffer: Buffer, offset: number, length: number, position: number): number;
  closeSync(fd: number): void;
}

export function isSafeSubpath(subpath: string): boolean {
  if (Path.isAbsolute(subpath)) return false;
  const normalized = Path.normalize(subpath);
  return normalized !== '..' && !normalized.startsWith('..' + Path.sep);
}

export function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

export function makeIgnoreMatcher(ignorePaths: string[]): (path: string) => boolean {
  const matchers = ignorePaths
    .map((p) => p.trim())
    .filter((p) => p !== '')
    .map((p) => globToRegExp(p.replace(/\\/g, '/')));
  if (matchers.length === 0) return () => false;
  return (path: string) => {
    const normalized = path.replace(/\\/g, '/');
    const name = normalized.split('/').pop() ?? normalized;
    return matchers.some((re) => re.test(normalized) || re.test(name));
  };
}

export type JobSelection = {
  directories: string[];
  fileIds: number[];
  ignorePaths: string[];
  query: string | null;
};
export type SelectionSupport = {
  directories: boolean;
  files: boolean;
  source: 'disk' | 'database';
};

export type SelectionEntry =
  | { source: 'directory'; path: string; stat: ScanStats }
  | { source: 'file'; path: string; fileId: number };

export const MAX_SELECTED_FILES = 10_000;

export function normalizeDirectory(dir: string): string {
  return Path.normalize(dir === '' ? '.' : dir).replace(/[\\/]+$/, '') || '.';
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

function uniqueInOrder<T>(values: T[]): T[] {
  return [...new Set(values)];
}

export function parseSelection(
  raw: Record<string, unknown>,
  support: SelectionSupport,
  jobLabel: string,
): JobSelection {
  const { selection, subpath, ignorePaths } = raw;
  if (selection !== undefined && (subpath !== undefined || ignorePaths !== undefined)) {
    throw new Error('selection cannot be combined with subpath or ignorePaths');
  }

  let directoriesRaw: unknown;
  let fileIdsRaw: unknown;
  let ignorePathsRaw: unknown;
  let queryRaw: unknown;
  if (selection === undefined) {
    if (subpath !== undefined && (typeof subpath !== 'string' || !isSafeSubpath(subpath))) {
      throw new Error('subpath must be a relative path inside the library root');
    }
    if (ignorePaths !== undefined && !isStringArray(ignorePaths)) {
      throw new Error('ignorePaths must be an array of strings');
    }
    directoriesRaw = [typeof subpath === 'string' && subpath !== '' ? subpath : '.'];
    fileIdsRaw = [];
    ignorePathsRaw = ignorePaths ?? [];
  } else {
    if (typeof selection !== 'object' || selection === null || Array.isArray(selection)) {
      throw new Error('selection must be an object');
    }
    const record = selection as Record<string, unknown>;
    directoriesRaw = record.directories ?? [];
    fileIdsRaw = record.fileIds ?? [];
    ignorePathsRaw = record.ignorePaths ?? [];
    queryRaw = record.query ?? null;

    if (!isStringArray(directoriesRaw) || directoriesRaw.some((dir) => !isSafeSubpath(dir))) {
      throw new Error('selection.directories must be relative paths inside the library root');
    }
    if (!Array.isArray(fileIdsRaw) || fileIdsRaw.some((id) => !isPositiveInt(id))) {
      throw new Error('selection.fileIds must be positive integers');
    }
    if (!isStringArray(ignorePathsRaw)) {
      throw new Error('selection.ignorePaths must be an array of strings');
    }
    if (queryRaw !== null && typeof queryRaw !== 'string') {
      throw new Error('selection.query must be a string');
    }
  }

  const directories = uniqueInOrder((directoriesRaw as string[]).map(normalizeDirectory));
  const fileIds = uniqueInOrder(fileIdsRaw as number[]);
  const ignoreList = (ignorePathsRaw as string[]).map((pattern) => pattern.trim()).filter(Boolean);

  if (fileIds.length > MAX_SELECTED_FILES) {
    throw new Error(`selection may hold at most ${MAX_SELECTED_FILES} files`);
  }
  if (directories.length === 0 && fileIds.length === 0) {
    throw new Error('selection is empty');
  }
  if (directories.length > 0 && !support.directories) {
    throw new Error(`${jobLabel} does not support directory selections`);
  }
  if (fileIds.length > 0 && !support.files) {
    throw new Error(`${jobLabel} does not support file selections`);
  }
  const queryText = typeof queryRaw === 'string' ? queryRaw.trim() : '';
  let query: string | null = null;
  if (queryText !== '' && directories.length > 0) {
    if (support.source !== 'database') {
      throw new Error(`${jobLabel} does not support a query`);
    }
    try {
      if (parseQuery(queryText).groupBys.length > 0) {
        throw new SearchSyntaxError('group_by is not supported in a selection');
      }
    } catch (error) {
      if (error instanceof SearchSyntaxError) {
        throw new Error(`selection.query: ${error.message}`, { cause: error });
      }
      throw error;
    }
    query = queryText;
  }
  return { directories, fileIds, ignorePaths: ignoreList, query };
}

type PendingStat = { path: string; stat: ScanStats };
export type QueuedFile = { fileId: number; path: string; locationId: number };

export function selectionRoots(directories: readonly string[]): string[] {
  return directories.filter(
    (dir, _, all) =>
      !all.some((other) => other !== dir && (other === '.' || dir.startsWith(other + Path.sep))),
  );
}

export function selectedFileLocations(
  db: Db,
  fileIds: readonly number[],
  libraryId: number,
  counters: { notInLibrary: number; missing: number },
): QueuedFile[] {
  const locations = fileOps.getLocationsInLibrary(db, fileIds, libraryId);
  const queue: QueuedFile[] = [];
  for (const fileId of fileIds) {
    const fileLocations = locations.get(fileId);
    if (!fileLocations || fileLocations.length === 0) {
      counters.notInLibrary++;
      continue;
    }
    const location = fileLocations.find((candidate) => candidate.missing === 0);
    if (!location) {
      counters.missing++;
      continue;
    }
    queue.push({ fileId, path: location.path, locationId: location.location_id });
  }
  return queue;
}

export class SelectionWalker {
  readonly counters = { ignored: 0, skipped: 0, notInLibrary: 0, missing: 0 };
  readonly roots: string[];

  private db: Db;
  private libraryId: number;
  private rootPath: string;
  private selection: JobSelection;
  private fs: ScanFs;
  private stack: string[];
  private pendingStat: PendingStat | null = null;
  private fileQueue: QueuedFile[] | null = null;
  private isIgnored: (path: string) => boolean;

  constructor(args: {
    db: Db;
    libraryId: number;
    rootPath: string;
    selection: JobSelection;
    fs: ScanFs;
  }) {
    this.db = args.db;
    this.libraryId = args.libraryId;
    this.rootPath = args.rootPath;
    this.selection = args.selection;
    this.fs = args.fs;
    this.roots = selectionRoots(args.selection.directories);
    this.stack = [...this.roots].reverse();
    this.isIgnored = makeIgnoreMatcher(args.selection.ignorePaths);
  }

  step(): { entry?: SelectionEntry; done: boolean } {
    if (this.pendingStat) {
      return this.stepPendingStat();
    }
    if (this.stack.length > 0) {
      return this.stepPath();
    }
    return this.stepFile();
  }

  private stepPath(): { entry?: SelectionEntry; done: boolean } {
    const path = this.stack.pop();
    if (path === undefined) return { done: false };
    if (this.isIgnored(path)) {
      this.counters.ignored++;
      return { done: false };
    }
    const stat = this.statIfPresent(path);
    if (stat) this.pendingStat = { path, stat };
    return { done: false };
  }

  private statIfPresent(path: string): ScanStats | null {
    try {
      return this.fs.lstatSync(Path.join(this.rootPath, path));
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if ((code === 'ENOENT' || code === 'ENOTDIR') && this.fs.existsSync(this.rootPath)) {
        return null;
      }
      throw error;
    }
  }

  private stepPendingStat(): { entry?: SelectionEntry; done: boolean } {
    const { path, stat } = this.pendingStat!;
    this.pendingStat = null;
    if (stat.isDirectory()) {
      const entries = this.fs.readdirSync(Path.join(this.rootPath, path));
      this.stack.push(...entries.map((entry) => Path.join(path, entry)));
      return { done: false };
    }
    if (stat.isFile()) {
      return { entry: { source: 'directory', path, stat }, done: false };
    }
    this.counters.skipped++;
    return { done: false };
  }

  private stepFile(): { entry?: SelectionEntry; done: boolean } {
    const queue = this.fileQueue ?? this.loadFileQueue();
    const next = queue.shift();
    if (!next) return { done: true };
    if (this.isIgnored(next.path)) {
      this.counters.ignored++;
      return { done: false };
    }
    return { entry: { source: 'file', path: next.path, fileId: next.fileId }, done: false };
  }

  private loadFileQueue(): QueuedFile[] {
    this.fileQueue = selectedFileLocations(
      this.db,
      this.selection.fileIds,
      this.libraryId,
      this.counters,
    );
    return this.fileQueue;
  }
}
