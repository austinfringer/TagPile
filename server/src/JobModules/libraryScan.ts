import type { Job, JobCallbacks, JobModule, JobStatus } from '../services/jobManager.ts';
import type { Db } from '../db/index.ts';
import * as fileOps from '../db/file_operations.ts';
import * as libOps from '../db/library_operations.ts';
import * as fs from 'node:fs';
import * as crypto from 'node:crypto';
import * as Path from 'node:path';
import { makeIgnoreMatcher, parseSelection, SelectionWalker } from './selection.ts';
import type { JobSelection, ScanFs, ScanStats, SelectionSupport } from './selection.ts';

export { globToRegExp, isSafeSubpath, makeIgnoreMatcher } from './selection.ts';
export type { ScanFs, ScanStats } from './selection.ts';

export type LibraryScanOptions = {
  libraryId: number;
  selection: JobSelection;
};

export const OPEN_NO_FOLLOW = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);

export const HASH_CHUNK_SIZE = 16 * 1024 * 1024;

export default class LibraryScanModule implements JobModule<LibraryScanOptions> {
  name = 'library-scan';
  selection: SelectionSupport = { directories: true, files: false, source: 'disk' };
  private fs: ScanFs;
  private chunkSize: number;

  constructor({
    fs: scanFs = fs,
    chunkSize = HASH_CHUNK_SIZE,
  }: { fs?: ScanFs; chunkSize?: number } = {}) {
    this.fs = scanFs;
    this.chunkSize = chunkSize;
  }

  parseOptions(raw: unknown): LibraryScanOptions {
    if (typeof raw !== 'object' || raw === null) {
      throw new Error('Library scan options must be an object');
    }
    const { libraryId } = raw as Record<string, unknown>;

    if (typeof libraryId !== 'number' || !Number.isInteger(libraryId)) {
      throw new Error('libraryId must be an integer');
    }
    const selection = parseSelection(
      raw as Record<string, unknown>,
      this.selection,
      'Library scan',
    );
    return { libraryId, selection };
  }

  createJob(options: LibraryScanOptions, db: Db, callbacks: JobCallbacks) {
    return new LibraryScanJob(options, db, callbacks, this.fs, this.chunkSize) as Job;
  }
}

type PendingHash = {
  path: string;
  stat: ScanStats;
  fd: number;
  hash: crypto.Hash;
  size: number;
};

class LibraryScanJob implements Job {
  private db: Db;
  private options: LibraryScanOptions;
  private callbacks: JobCallbacks;
  private fs: ScanFs;
  private chunk: Buffer;
  private pending: PendingHash | null = null;

  private walker: SelectionWalker;
  private reverseRecords: fileOps.LocationRecord[];
  private libraryRecord: libOps.LibraryRecord;
  private scanStartTime: number;
  private internalState: 'forward' | 'reverse' | 'complete';
  private isIgnored: (path: string) => boolean;

  private scanStatus = {
    state: 'running',
    message: 'running...',
    filesScanned: 0,
    entriesIgnored: 0,
    entriesSkipped: 0,
    filesCreated: 0,
    filesMigrated: 0,
    duplicateFiles: 0,
    idleFiles: 0,
    missingLocations: 0,
    staleLocationsOnDisk: 0,
    duplicates: [] as { path: string; siblings: string[] }[],
    migrated: [] as { path: string }[],
  };

  constructor(
    options: LibraryScanOptions,
    db: Db,
    callbacks: JobCallbacks,
    scanFs: ScanFs,
    chunkSize: number,
  ) {
    this.db = db;
    this.options = options;
    this.fs = scanFs;
    this.chunk = Buffer.alloc(chunkSize);

    this.callbacks = callbacks;
    this.reverseRecords = [];
    const record = libOps.getLibraryById(this.db, this.options.libraryId);
    if (!record) {
      throw new Error('Library not found');
    }
    this.libraryRecord = record;
    this.walker = new SelectionWalker({
      db,
      libraryId: options.libraryId,
      rootPath: record.root_path,
      selection: options.selection,
      fs: scanFs,
    });
    this.internalState = 'forward';
    this.scanStartTime = Date.now();
    this.isIgnored = makeIgnoreMatcher(options.selection.ignorePaths);
  }

  execute() {
    try {
      if (this.reverseRecords.length === 0 && this.internalState === 'reverse') {
        this.internalState = 'complete';
        this.scanStatus.state = 'complete';
        this.syncWalkerCounters();
        this.callbacks.jobComplete();
        return;
      }

      if (this.internalState === 'reverse') {
        const record = this.reverseRecords[this.reverseRecords.length - 1];
        if (!record) {
          return;
        }
        this.checkLocation(record);
        this.reverseRecords.pop();
      }

      if (this.internalState == 'forward' && this.pending) {
        this.continueHash(this.pending);
      } else if (this.internalState == 'forward') {
        const { entry, done } = this.walker.step();
        if (done) {
          this.internalState = 'reverse';
          this.reverseRecords = this.staleRecords();
        } else if (entry?.source === 'directory') {
          const fd = this.fs.openSync(
            Path.join(this.libraryRecord.root_path, entry.path),
            OPEN_NO_FOLLOW,
          );
          this.pending = {
            path: entry.path,
            stat: entry.stat,
            fd,
            hash: crypto.createHash('sha256'),
            size: 0,
          };
          this.continueHash(this.pending);
        }
      }
    } catch (error) {
      this.closePending();
      console.error('Error during scan:', error);
      this.scanStatus.message = 'Error during scan';
      this.scanStatus.state = 'error';
      this.callbacks.jobFailed(error);
    }
    this.callbacks.stepComplete();
  }

  private static MAX_EVENTS = 100;

  private recordEvent<T>(list: T[], event: T) {
    if (list.length < LibraryScanJob.MAX_EVENTS) {
      list.push(event);
    }
  }

  private staleRecords() {
    const roots = this.walker.roots;
    const prefixes = roots.includes('.') ? [] : roots.map((root) => root + Path.sep);
    return fileOps
      .getStaleLocations(this.db, this.options.libraryId, this.scanStartTime, prefixes)
      .filter((record) => !this.isIgnored(record.path));
  }

  private syncWalkerCounters() {
    this.scanStatus.entriesIgnored = this.walker.counters.ignored;
    this.scanStatus.entriesSkipped = this.walker.counters.skipped;
  }

  private continueHash(pending: PendingHash) {
    const read = this.fs.readSync(pending.fd, this.chunk, 0, this.chunk.length, pending.size);
    pending.hash.update(this.chunk.subarray(0, read));
    pending.size += read;
    if (read === this.chunk.length) return;
    this.closePending();
    this.scanFile(pending.path, pending.stat, pending.hash.digest('hex'), pending.size);
  }

  private closePending() {
    if (!this.pending) return;
    const { fd } = this.pending;
    this.pending = null;
    this.fs.closeSync(fd);
  }

  private checkLocation(location: fileOps.LocationRecord) {
    const filePath = Path.join(this.libraryRecord.root_path, location.path);
    if (!this.fs.existsSync(filePath)) {
      fileOps.updateLocationMissing(this.db, location.location_id);
      this.scanStatus.missingLocations++;
    } else {
      this.scanStatus.staleLocationsOnDisk++;
    }
  }

  private scanFile(path: string, stat: ScanStats, fileHash: string, size: number) {
    const metadata = fileOps.locationMetadata(path, stat.birthtimeMs, stat.mtimeMs);
    this.db.transaction(() => {
      const result = fileOps.checkPathExists(this.db, path, this.options.libraryId);
      if (result) {
        const oldFileRecord = fileOps.getFileById(this.db, result.file_id);
        if (!oldFileRecord) {
          throw new Error('Location without file found in database');
        }
        fileOps.updateLocationLastSeen(this.db, result.location_id);
        if (result.content_hash !== fileHash) {
          const oldFileId = oldFileRecord.file_id;
          const targetId =
            fileOps.findFileByContent(this.db, this.options.libraryId, fileHash) ??
            fileOps.createFile(this.db, this.options.libraryId);
          fileOps.moveLocation(this.db, result.location_id, targetId, { hash: fileHash, size });
          if (targetId !== oldFileId) {
            fileOps.copyFileData(this.db, oldFileId, targetId);
            fileOps.deleteFileIfEmpty(this.db, oldFileId);
          }
          this.scanStatus.filesMigrated++;
          this.recordEvent(this.scanStatus.migrated, { path });
        } else {
          this.scanStatus.idleFiles++;
        }
        this.scanStatus.filesScanned++;
        return;
      } else {
        let fileId = fileOps.findFileByContent(this.db, this.options.libraryId, fileHash);
        if (fileId === null) {
          fileId = fileOps.createFile(this.db, this.options.libraryId);
          this.scanStatus.filesCreated++;
        } else {
          this.scanStatus.duplicateFiles++;
          this.recordEvent(this.scanStatus.duplicates, {
            path,
            siblings: fileOps.getFileLocationPathsInLibrary(
              this.db,
              fileId,
              this.options.libraryId,
            ),
          });
        }
        fileOps.createLocation(
          this.db,
          path,
          this.options.libraryId,
          fileId,
          { hash: fileHash, size },
          metadata,
        );
        this.scanStatus.filesScanned++;
      }
    })();
  }

  halt() {
    this.closePending();
    this.scanStatus.state = 'halted';
  }

  status() {
    this.syncWalkerCounters();
    return this.scanStatus as JobStatus;
  }
}
