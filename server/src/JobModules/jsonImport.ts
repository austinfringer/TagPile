import type { Job, JobCallbacks, JobModule, JobStatus } from '../services/jobManager.ts';
import type { Db } from '../db/index.ts';
import * as fileOps from '../db/file_operations.ts';
import * as libOps from '../db/library_operations.ts';
import * as taggingOps from '../db/tagging_operations.ts';
import { ConflictError, NotFoundError, ValidationError } from '../db/errors.ts';
import { DbSelectionWalker } from './dbSelection.ts';
import { parseSelection } from './selection.ts';
import type { JobSelection, ScanFs, SelectionSupport } from './selection.ts';
import * as fs from 'node:fs';
import * as Path from 'node:path';

export type JsonImportPathOptions = {
  path: string; //Dot-notation path into the JSON document, e.g. "author.name"
  tagId?: number; //Non-direct mode: the existing tag that receives the values
  direct?: boolean; //Direct mode: the extracted values are tag names themselves
  tagName?: string; //Presentation only: name of tagId, for the jobs UI
  createIfMissing?: boolean; //Direct mode: create unknown tags
  parentTagId?: number; //Direct + createIfMissing: parent for the created tags
  color?: string | null; //Direct + createIfMissing: color for the created tags; null inherits
  parentName?: string; //Presentation only: name of parentTagId, for the jobs UI
};

export type JsonImportOptions = {
  libraryId: number; //Library this import is for
  selection: JobSelection;
  paths: JsonImportPathOptions[];
};

/** The create options. Each path has its own; the top level of the options holds the legacy
 *  values, which apply to each direct path that has none. */
const CREATE_KEYS = ['createIfMissing', 'parentTagId', 'parentName', 'color'] as const;

const isInteger = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Splits "author.name" into ["author", "name"]; rejects empty segments. */
function parseDotPath(path: unknown): string {
  if (typeof path !== 'string' || path.trim() === '') {
    throw new Error('path must be a non-empty dot-notation string');
  }
  const trimmed = path.trim();
  if (trimmed.split('.').some((segment) => segment.trim() === '')) {
    throw new Error('path must not have empty segments');
  }
  return trimmed;
}

function parseCreateOptions(record: Record<string, unknown>, direct: boolean) {
  const { createIfMissing, parentTagId, parentName } = record;
  let { color } = record;
  if (parentName !== undefined && typeof parentName !== 'string') {
    throw new Error('parentName must be a string');
  }
  if (createIfMissing !== undefined && typeof createIfMissing !== 'boolean') {
    throw new Error('createIfMissing must be a boolean');
  }
  if (parentTagId !== undefined && !isInteger(parentTagId)) {
    throw new Error('parentTagId must be an integer');
  }
  if (color !== undefined && color !== null && typeof color !== 'string') {
    throw new Error('color must be a string or null');
  }
  if (typeof color === 'string') {
    color = color.trim() === '' ? null : color.trim();
  }
  if (!direct && (createIfMissing || parentTagId !== undefined || color != null)) {
    throw new Error('createIfMissing, parentTagId, and color require direct mode');
  }
  if (!createIfMissing && (parentTagId !== undefined || color != null)) {
    throw new Error('parentTagId and color require createIfMissing');
  }
  if (!createIfMissing) return {};
  return {
    createIfMissing: true,
    ...(parentTagId !== undefined ? { parentTagId } : {}),
    ...(parentName !== undefined ? { parentName } : {}),
    color: (color ?? null) as string | null,
  };
}

function parsePathOptions(
  raw: unknown,
  legacy: Record<string, unknown> = {},
): JsonImportPathOptions {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('each JSON path must be an object');
  }
  const record = raw as Record<string, unknown>;
  const { path, tagId, direct, tagName } = record;
  if (tagName !== undefined && typeof tagName !== 'string') {
    throw new Error('tagName must be a string');
  }
  if (direct !== undefined && typeof direct !== 'boolean') {
    throw new Error('direct must be a boolean');
  }
  if (direct) {
    if (tagId !== undefined) {
      throw new Error('tagId must be omitted in direct mode');
    }
  } else if (!isInteger(tagId)) {
    throw new Error('tagId must be an integer in non-direct mode');
  }
  const hasOwn = CREATE_KEYS.some((key) => record[key] !== undefined);
  //A legacy top-level create option applies only to the direct paths.
  const create = hasOwn
    ? parseCreateOptions(record, direct === true)
    : direct
      ? parseCreateOptions(legacy, true)
      : {};
  return {
    path: parseDotPath(path),
    ...(tagId !== undefined ? { tagId } : {}),
    ...(tagName !== undefined ? { tagName } : {}),
    direct,
    ...create,
  };
}

/** Walks `data` along dot-notation segments. Returns undefined when any segment misses. */
export function getByDotPath(data: unknown, path: string): unknown {
  let current = data;
  for (const segment of path.split('.')) {
    if (typeof current !== 'object' || current === null || Array.isArray(current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/** The file part of a path without its last extension; "notes" for "a/b.md", "a" for ".env". */
function stemOf(name: string): string {
  const ext = Path.extname(name);
  return ext === '' ? name : name.slice(0, -ext.length);
}

export default class JsonImportModule implements JobModule<JsonImportOptions> {
  name = 'json-import';
  selection: SelectionSupport = { directories: true, files: true, source: 'database' };
  private fs: ScanFs;

  constructor({ fs: scanFs = fs }: { fs?: ScanFs } = {}) {
    this.fs = scanFs;
  }

  parseOptions(raw: unknown): JsonImportOptions {
    if (typeof raw !== 'object' || raw === null) {
      throw new Error('JSON import options must be an object');
    }
    const record = raw as Record<string, unknown>;
    const { libraryId } = record;

    if (!isInteger(libraryId)) {
      throw new Error('libraryId must be an integer');
    }
    const selection = parseSelection(record, this.selection, 'JSON import');

    let paths: JsonImportPathOptions[];
    if (record.paths !== undefined) {
      if (!Array.isArray(record.paths) || record.paths.length === 0) {
        throw new Error('paths must be a non-empty array');
      }
      if (['path', 'tagId', 'tagName', 'direct'].some((key) => key in record)) {
        throw new Error('single-path options cannot be combined with paths');
      }
      const hasDirect = record.paths.some(
        (path) => (path as Record<string, unknown> | null)?.direct === true,
      );
      //Validate the legacy top-level create options one time, against the whole job.
      parseCreateOptions(record, hasDirect);
      paths = record.paths.map((path) => parsePathOptions(path, record));
    } else {
      paths = [parsePathOptions(record)];
    }

    return { libraryId, selection, paths };
  }

  createJob(options: JsonImportOptions, db: Db, callbacks: JobCallbacks) {
    return new JsonImportJob(options, db, callbacks, this.fs) as Job;
  }
}

type PathStats = {
  path: string;
  tagId?: number;
  tagName?: string;
  direct: boolean;
  applications: number;
  tagsCreated: number;
  misses: number;
};

type MissEvent = {
  json: string;
  path: string;
  reason: string;
};

type Counters = {
  state: string;
  message: string;
  jsonFilesFound: number; //Sidecar JSON files seen on disk
  filesTagged: number; //Distinct data files that received at least one tag
  valuesApplied: number; //Values written (non-direct) or names applied (direct)
  duplicateValues: number; //Non-direct: values the file already had for the tag
  tagsCreated: number; //Direct + createIfMissing: brand new tags
  invalidJson: number; //Sidecars that did not parse
  skippedUnknownTargets: number; //Sibling candidates with no known location
  skippedValues: number; //Values that were objects, nested arrays, or a missing path
  missingTagNames: number; //Direct: a name that matched no tag and was not created
  createFailures: number; //Direct + createIfMissing: tag creation rejected by the db
  entriesIgnored: number; //Files/dirs skipped by the ignore list
  filesWithoutSidecar: number; //Selected files with no sidecar on disk
  filesNotInLibrary: number; //Selected files with no usable location in the library
  pathStats: PathStats[];
  misses: MissEvent[];
  imports: { json: string; targets: string[] }[];
  errors: { path: string; reason: string }[];
};

class JsonImportJob implements Job {
  private db: Db;
  private options: JsonImportOptions;
  private callbacks: JobCallbacks;
  private fs: ScanFs;

  private walker: DbSelectionWalker;
  private libraryRecord: libOps.LibraryRecord;
  private complete: boolean;
  private applied = new Set<string>();
  /** Sidecars that importSidecar applied to all their targets. */
  private importedSidecars = new Set<string>();
  /** Sidecars read at least one time, so that the counters count each sidecar one time. */
  private readSidecars = new Set<string>();
  private taggedFiles = new Set<number>();
  /** Direct-mode name → tagId cache, one map for each path, because each path has its own
   *  create options. `null` marks a name that this path must not look up again. */
  private knownTagNames = new Map<number, Map<string, number | null>>();

  private counters: Counters = {
    state: 'running',
    message: 'running...',
    jsonFilesFound: 0,
    filesTagged: 0,
    valuesApplied: 0,
    duplicateValues: 0,
    tagsCreated: 0,
    invalidJson: 0,
    skippedUnknownTargets: 0,
    skippedValues: 0,
    missingTagNames: 0,
    createFailures: 0,
    entriesIgnored: 0,
    filesWithoutSidecar: 0,
    filesNotInLibrary: 0,
    pathStats: [],
    misses: [],
    imports: [],
    errors: [],
  };

  constructor(options: JsonImportOptions, db: Db, callbacks: JobCallbacks, scanFs: ScanFs) {
    this.db = db;
    this.options = options;
    this.fs = scanFs;
    this.callbacks = callbacks;

    const record = libOps.getLibraryById(this.db, this.options.libraryId);
    if (!record) {
      throw new Error('Library not found');
    }
    this.libraryRecord = record;
    //Resolving these now fails job creation (400) instead of failing mid-run.
    for (const path of options.paths) {
      if (path.tagId !== undefined) {
        taggingOps.requireTagInLibrary(db, path.tagId, options.libraryId);
      }
      if (path.parentTagId !== undefined) {
        taggingOps.requireTagInLibrary(db, path.parentTagId, options.libraryId);
      }
    }

    this.walker = new DbSelectionWalker({
      db,
      libraryId: options.libraryId,
      selection: options.selection,
      //Two sidecars with the same content are one file, but each one describes other files.
      eachLocation: true,
    });
    this.complete = false;
    this.counters.pathStats = options.paths.map((path) => ({
      path: path.path,
      ...(path.tagId !== undefined ? { tagId: path.tagId } : {}),
      ...(path.tagName !== undefined ? { tagName: path.tagName } : {}),
      direct: path.direct === true,
      applications: 0,
      tagsCreated: 0,
      misses: 0,
    }));
  }

  execute() {
    try {
      const { entry, done } = this.walker.step();
      if (done) {
        if (!this.complete) {
          this.complete = true;
          this.syncWalkerCounters();
          this.counters.state = 'complete';
          this.counters.filesTagged = this.taggedFiles.size;
          this.callbacks.jobComplete();
        }
        return;
      }
      if (entry) this.importForFile(entry.path, entry.fileId);
    } catch (error) {
      console.error('Error during JSON import:', error);
      this.counters.message = 'Error during import';
      this.counters.state = 'error';
      this.callbacks.jobFailed(error);
    }
    this.callbacks.stepComplete();
  }

  private static MAX_EVENTS = 100;

  private recordEvent<T>(list: T[], event: T) {
    if (list.length < JsonImportJob.MAX_EVENTS) {
      list.push(event);
    }
  }

  private syncWalkerCounters() {
    this.counters.entriesIgnored = this.walker.counters.ignored;
    this.counters.filesNotInLibrary =
      this.walker.counters.notInLibrary + this.walker.counters.missing;
  }

  private absolute(rel: string): string {
    return Path.join(this.libraryRecord.root_path, rel);
  }

  /** True for a regular file. A symbolic link is not a target. */
  private isExistingFile(rel: string): boolean {
    if (!this.fs.existsSync(this.absolute(rel))) return false;
    return this.fs.lstatSync(this.absolute(rel)).isFile();
  }

  /**
   * Finds the data files a sidecar describes. Convention one: `photo.jpg.json` points at
   * `photo.jpg` and wins alone. Convention two: `photo.json` points at every non-JSON
   * sibling named `photo.<ext>`.
   */
  private sidecarTargets(jsonPath: string): string[] {
    const base = jsonPath.slice(0, -'.json'.length);
    if (Path.extname(base) !== '' && this.isExistingFile(base)) {
      return [base];
    }
    const dir = Path.dirname(jsonPath);
    const stem = Path.basename(base);
    const names = this.fs.readdirSync(this.absolute(dir));
    return names
      .filter((name) => {
        if (name.toLowerCase().endsWith('.json')) return false;
        if (Path.extname(name) === '') return false;
        if (stemOf(name) !== stem) return false;
        return this.isExistingFile(Path.join(dir, name));
      })
      .map((name) => Path.join(dir, name))
      .sort();
  }

  private readSidecar(jsonPath: string): { data: unknown } | null {
    const firstRead = !this.readSidecars.has(jsonPath);
    this.readSidecars.add(jsonPath);
    if (firstRead) this.counters.jsonFilesFound++;
    //Filesystem errors propagate to execute() and fail the job, like the scan; only a parse
    //failure is counted and skipped.
    const text = this.fs.readFileSync(this.absolute(jsonPath)).toString('utf-8');
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      if (firstRead) {
        this.counters.invalidJson++;
        this.recordEvent(this.counters.errors, { path: jsonPath, reason: 'Invalid JSON' });
      }
      return null;
    }
    return { data };
  }

  private importSidecar(jsonPath: string) {
    if (this.importedSidecars.has(jsonPath)) return;
    this.importedSidecars.add(jsonPath);
    const sidecar = this.readSidecar(jsonPath);
    if (sidecar === null) return;

    const targets = this.sidecarTargets(jsonPath);
    if (targets.length === 0) {
      this.counters.skippedUnknownTargets++;
      return;
    }

    const fileIds: number[] = [];
    for (const target of targets) {
      const location = fileOps.checkPathExists(this.db, target, this.options.libraryId);
      if (!location || location.missing !== 0) {
        this.counters.skippedUnknownTargets++;
      } else {
        fileIds.push(location.file_id);
      }
    }
    if (fileIds.length === 0) return;

    this.applySidecar(jsonPath, sidecar.data, fileIds, targets);
  }

  private importForFile(path: string, fileId: number) {
    if (path.toLowerCase().endsWith('.json')) {
      this.importSidecar(path);
      return;
    }
    const candidates = [
      path + '.json',
      Path.join(Path.dirname(path), stemOf(Path.basename(path)) + '.json'),
    ];
    const sidecar = candidates.find((candidate) => this.isExistingFile(candidate));
    if (!sidecar) {
      this.counters.filesWithoutSidecar++;
      return;
    }
    //importSidecar already applied this sidecar to each of its targets.
    if (this.importedSidecars.has(sidecar)) return;
    const result = this.readSidecar(sidecar);
    if (result === null) return;
    this.applySidecar(sidecar, result.data, [fileId], [path]);
  }

  private appliedKey(jsonPath: string, fileId: number): string {
    return `${jsonPath}${String.fromCharCode(0)}${fileId}`;
  }

  private applySidecar(jsonPath: string, data: unknown, fileIds: number[], targets: string[]) {
    const remaining = fileIds.filter(
      (fileId) => !this.applied.has(this.appliedKey(jsonPath, fileId)),
    );
    for (const fileId of remaining) {
      this.applied.add(this.appliedKey(jsonPath, fileId));
    }
    if (remaining.length === 0) return;

    let appliedAny = false;
    for (let i = 0; i < this.options.paths.length; i++) {
      const rule = this.options.paths[i]!;
      const stats = this.counters.pathStats[i]!;
      const raw = getByDotPath(data, rule.path);
      if (raw === undefined) {
        this.recordMiss(jsonPath, rule.path, stats, 'Path not found');
        continue;
      }
      const entries = Array.isArray(raw) ? raw : [raw];
      if (!entries.some((entry) => this.isUsableEntry(rule, entry))) {
        this.counters.skippedValues += entries.length;
        this.recordMiss(jsonPath, rule.path, stats, 'No usable value at path');
        continue;
      }

      this.db.transaction(() => {
        for (const fileId of remaining) {
          if (rule.direct) {
            this.applyDirect(fileId, entries, rule, i, stats);
          } else {
            this.applyTagged(fileId, entries, rule, stats);
          }
          this.taggedFiles.add(fileId);
          appliedAny = true;
        }
      })();
    }
    if (appliedAny) {
      this.recordEvent(this.counters.imports, { json: jsonPath, targets });
    }
    this.counters.filesTagged = this.taggedFiles.size;
  }

  private isUsableEntry(rule: JsonImportPathOptions, entry: unknown): boolean {
    if (rule.direct) return this.nameFromEntry(entry) !== null;
    return (
      entry === null ||
      (typeof entry === 'string' && entry !== '') ||
      (typeof entry === 'number' && Number.isFinite(entry)) ||
      typeof entry === 'boolean'
    );
  }

  private recordMiss(jsonPath: string, path: string, stats: PathStats, reason: string) {
    stats.misses++;
    this.recordEvent(this.counters.misses, { json: jsonPath, path, reason });
  }

  /** Writes one value unless the file already has the same value for the tag: a repeated
   *  import must not add the value again. */
  private applyValue(fileId: number, tagId: number, value: string | number, stats: PathStats) {
    const { libraryId } = this.options;
    if (taggingOps.hasFileValue(this.db, fileId, tagId, value)) {
      this.counters.duplicateValues++;
      return;
    }
    if (typeof value === 'number') {
      taggingOps.createNumberFileValue(this.db, fileId, tagId, value, libraryId);
    } else {
      taggingOps.createTextFileValue(this.db, fileId, tagId, value, libraryId);
    }
    this.counters.valuesApplied++;
    stats.applications++;
  }

  /** Non-direct mode: tag the file and write one value per scalar entry. */
  private applyTagged(
    fileId: number,
    entries: unknown[],
    rule: JsonImportPathOptions,
    stats: PathStats,
  ) {
    const tagId = rule.tagId as number;
    taggingOps.tagFile(this.db, fileId, tagId, this.options.libraryId);
    for (const entry of entries) {
      if (typeof entry === 'string' && entry !== '') {
        this.applyValue(fileId, tagId, entry, stats);
      } else if (typeof entry === 'number' && Number.isFinite(entry)) {
        this.applyValue(fileId, tagId, entry, stats);
      } else if (typeof entry === 'boolean') {
        this.applyValue(fileId, tagId, String(entry), stats);
      } else if (entry === null) {
        //Null applies the tag with no value; tagFile above already did that.
      } else {
        this.counters.skippedValues++;
      }
    }
  }

  /** Direct mode: each entry is a tag name; resolve it (alias-aware), maybe create, apply. */
  private applyDirect(
    fileId: number,
    entries: unknown[],
    rule: JsonImportPathOptions,
    ruleIndex: number,
    stats: PathStats,
  ) {
    for (const entry of entries) {
      const name = this.nameFromEntry(entry);
      if (name === null) {
        this.counters.skippedValues++;
        continue;
      }
      const tagId = this.tagIdForName(name, rule, ruleIndex, stats);
      if (tagId === null) continue;
      taggingOps.tagFile(this.db, fileId, tagId, this.options.libraryId);
      this.counters.valuesApplied++;
      stats.applications++;
    }
  }

  private nameFromEntry(entry: unknown): string | null {
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      return trimmed === '' || trimmed === '*' ? null : trimmed;
    }
    if (typeof entry === 'number' && Number.isFinite(entry)) return String(entry);
    if (typeof entry === 'boolean') return String(entry);
    return null;
  }

  /** Resolves a direct-mode name to a tag id, honoring aliases and the create options.
   *  `null` means skip this name without further work. */
  private tagIdForName(
    name: string,
    rule: JsonImportPathOptions,
    ruleIndex: number,
    stats: PathStats,
  ): number | null {
    let known = this.knownTagNames.get(ruleIndex);
    if (!known) {
      known = new Map();
      this.knownTagNames.set(ruleIndex, known);
    }
    const cached = known.get(name);
    if (cached !== undefined) return cached;

    let tagId = taggingOps.searchTagByAlias(this.db, name, this.options.libraryId)?.tag_id ?? null;
    if (tagId === null && rule.createIfMissing) {
      try {
        //A null color inherits the color of the parent.
        tagId = taggingOps.createTag(this.db, {
          alias: name,
          libraryId: this.options.libraryId,
          color: rule.color ?? null,
          parentId: rule.parentTagId,
        });
        this.counters.tagsCreated++;
        stats.tagsCreated++;
      } catch (error) {
        if (error instanceof ConflictError || error instanceof ValidationError) {
          this.counters.createFailures++;
          known.set(name, null);
          return null;
        }
        if (error instanceof NotFoundError) {
          this.counters.createFailures++;
          known.set(name, null);
          return null;
        }
        throw error;
      }
    } else if (tagId === null) {
      this.counters.missingTagNames++;
    }
    known.set(name, tagId);
    return tagId;
  }

  halt() {
    this.counters.state = 'halted';
  }

  status() {
    this.syncWalkerCounters();
    return { ...this.counters, filesTagged: this.taggedFiles.size } as JobStatus;
  }
}
