import type { Job, JobCallbacks, JobModule, JobStatus } from '../services/jobManager.ts';
import type { Db } from '../db/index.ts';
import * as fileOps from '../db/file_operations.ts';
import * as libOps from '../db/library_operations.ts';
import { inClause } from '../db/library_operations.ts';
import { ValidationError } from '../db/errors.ts';
import {
  getFingerprint,
  getLibraryFingerprints,
  upsertFingerprint,
} from '../db/fingerprint_operations.ts';
import { addCandidate, mergeFiles, resolvePrimary } from '../db/merge_operations.ts';
import { BandIndex, MAX_INDEX_DISTANCE } from '../services/fingerprint/bandIndex.ts';
import {
  FINGERPRINT_ALGO,
  hammingDistance,
  phashFromPixels,
  sameAspect,
  type PHash,
} from '../services/fingerprint/phash.ts';
import type { PreviewService } from '../services/previewService.ts';
import { findContent } from '../routes/content.ts';
import { DbSelectionWalker } from './dbSelection.ts';
import { parseSelection, type JobSelection, type SelectionSupport } from './selection.ts';

export type SimilarImagesOptions = {
  libraryId: number;
  selection: JobSelection;
  /** False: the job merges nothing, and every match up to reviewDistance is a candidate. */
  autoMerge: boolean;
  /** Merge a file into a group when its distance to the group's primary is this or less.
   *  Not used when autoMerge is false. */
  autoMergeDistance: number;
  /** Record a candidate for review when the distance is above autoMergeDistance and this or less. */
  reviewDistance: number;
};

export const DEFAULT_AUTO_MERGE_DISTANCE = 2;
export const DEFAULT_REVIEW_DISTANCE = 6;
/** The number of files that the job reads and hashes at the same time. */
export const SIMILAR_IMAGES_CONCURRENCY = 4;

function distanceOption(record: Record<string, unknown>, name: string, fallback: number): number {
  const value = record[name] ?? fallback;
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > MAX_INDEX_DISTANCE) {
    throw new ValidationError(`${name} must be an integer from 0 to ${MAX_INDEX_DISTANCE}`);
  }
  return value as number;
}

export function parseSimilarImagesOptions(
  raw: unknown,
  support: SelectionSupport,
): SimilarImagesOptions {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ValidationError('Similar images options must be an object');
  }
  const record = raw as Record<string, unknown>;
  const { libraryId } = record;
  if (!Number.isInteger(libraryId)) throw new ValidationError('libraryId must be an integer');
  let selection: JobSelection;
  try {
    selection = parseSelection(record, support, 'Similar images');
  } catch (error) {
    throw new ValidationError(error instanceof Error ? error.message : String(error));
  }
  const autoMergeDistance = distanceOption(
    record,
    'autoMergeDistance',
    DEFAULT_AUTO_MERGE_DISTANCE,
  );
  const reviewDistance = distanceOption(record, 'reviewDistance', DEFAULT_REVIEW_DISTANCE);
  const autoMerge = record.autoMerge ?? true;
  if (typeof autoMerge !== 'boolean') throw new ValidationError('autoMerge must be a boolean');
  if (autoMerge && reviewDistance < autoMergeDistance) {
    throw new ValidationError('reviewDistance must not be less than autoMergeDistance');
  }
  return {
    libraryId: libraryId as number,
    selection,
    autoMerge,
    autoMergeDistance,
    reviewDistance,
  };
}

export default class SimilarImagesModule implements JobModule<SimilarImagesOptions> {
  name = 'similar-images';
  selection: SelectionSupport = { directories: true, files: true, source: 'database' };
  private previews: PreviewService;

  constructor({ previewService }: { previewService: PreviewService }) {
    this.previews = previewService;
  }

  parseOptions(raw: unknown): SimilarImagesOptions {
    return parseSimilarImagesOptions(raw, this.selection);
  }

  createJob(options: SimilarImagesOptions, db: Db, callbacks: JobCallbacks) {
    return new SimilarImagesJob(options, db, callbacks, this.previews) as Job;
  }
}

type Counters = {
  state: string;
  message: string;
  filesSeen: number;
  fingerprinted: number;
  alreadyFingerprinted: number;
  skippedNoFingerprint: number;
  unreadable: number;
  merged: number;
  candidatesAdded: number;
  filesNotInLibrary: number;
  entriesIgnored: number;
};

/** A function that gives a primary and the members of its group. */
function groupMembers(db: Db, libraryId: number) {
  const statement = db.prepare(
    'SELECT file_id FROM file_merges WHERE library_id = ? AND primary_file_id = ?',
  );
  return (primary: number): number[] => [
    primary,
    ...(statement.all(libraryId, primary) as { file_id: number }[]).map((row) => row.file_id),
  ];
}

type Size = { width: number; height: number };

class SimilarImagesJob implements Job {
  private db: Db;
  private options: SimilarImagesOptions;
  private callbacks: JobCallbacks;
  private previews: PreviewService;
  private walker: DbSelectionWalker;
  private index = new BandIndex();
  private sizes = new Map<number, Size>();
  private seen = new Set<number>();
  private finished = false;
  private walkerDone = false;
  private inFlight = 0;
  private parked = false;

  private counters: Counters = {
    state: 'running',
    message: 'running...',
    filesSeen: 0,
    fingerprinted: 0,
    alreadyFingerprinted: 0,
    skippedNoFingerprint: 0,
    unreadable: 0,
    merged: 0,
    candidatesAdded: 0,
    filesNotInLibrary: 0,
    entriesIgnored: 0,
  };

  constructor(
    options: SimilarImagesOptions,
    db: Db,
    callbacks: JobCallbacks,
    previews: PreviewService,
  ) {
    this.db = db;
    this.options = options;
    this.callbacks = callbacks;
    this.previews = previews;

    if (!libOps.getLibraryById(db, options.libraryId)) throw new Error('Library not found');
    for (const fp of getLibraryFingerprints(db, options.libraryId)) {
      this.index.add(fp.fileId, fp.hash);
      this.sizes.set(fp.fileId, { width: fp.width, height: fp.height });
    }
    this.walker = new DbSelectionWalker({
      db,
      libraryId: options.libraryId,
      selection: options.selection,
      resolvePrimaries: false,
    });
  }

  execute() {
    if (this.finished) return;
    if (!this.walkerDone) {
      let step: ReturnType<DbSelectionWalker['step']>;
      try {
        step = this.walker.step();
      } catch (error) {
        this.fail(error);
        return;
      }
      if (step.done) this.walkerDone = true;
      else if (step.entry) this.start(step.entry.path, step.entry.locationFileId);
    }
    this.advance();
  }

  halt() {
    this.finished = true;
    this.counters.state = 'halted';
  }

  private start(path: string, fileId: number) {
    this.inFlight++;
    this.processFile(path, fileId)
      .catch((error) => this.fail(error))
      .finally(() => {
        this.inFlight--;
        if (this.parked) {
          this.parked = false;
          this.advance();
        }
      });
  }

  private advance() {
    if (this.finished) return;
    if (this.walkerDone) {
      if (this.inFlight > 0) {
        this.parked = true;
        return;
      }
      this.finished = true;
      this.counters.state = 'complete';
      this.counters.message = 'complete';
      this.callbacks.jobComplete();
      return;
    }
    if (this.inFlight >= SIMILAR_IMAGES_CONCURRENCY) {
      this.parked = true;
      return;
    }
    this.callbacks.stepComplete();
  }

  private fail(error: unknown) {
    if (this.finished) return;
    this.finished = true;
    console.error('Error during similar images job:', error);
    this.counters.state = 'error';
    this.counters.message =
      error instanceof Error ? error.message : 'Error during similar images job';
    this.callbacks.jobFailed(error);
  }

  private async processFile(path: string, fileId: number) {
    if (this.seen.has(fileId)) return;
    this.seen.add(fileId);
    this.counters.filesSeen++;
    const { libraryId } = this.options;

    let hash: PHash;
    let size: Size;
    const stored = getFingerprint(this.db, fileId);
    if (stored && stored.algo === FINGERPRINT_ALGO) {
      this.counters.alreadyFingerprinted++;
      hash = stored.hash;
      size = { width: stored.width, height: stored.height };
    } else {
      const location = fileOps.checkPathExists(this.db, path, libraryId);
      const extension = location?.extension ?? fileOps.extensionFromPath(path);
      if (!this.previews.canFingerprint(extension)) {
        this.counters.skippedNoFingerprint++;
        return;
      }
      let computed: { hash: PHash; size: Size } | null = null;
      try {
        const content = await findContent(this.db, { fileId }, [libraryId]);
        const pixels = content
          ? await this.previews.fingerprintPixels({
              path: content.fullPath,
              extension: content.extension,
              size: content.size,
            })
          : null;
        if (pixels) {
          computed = {
            hash: phashFromPixels(pixels.pixels),
            size: { width: pixels.width, height: pixels.height },
          };
        }
      } catch {
        computed = null;
      }
      if (this.finished) return;
      if (!computed) {
        this.counters.unreadable++;
        return;
      }
      hash = computed.hash;
      size = computed.size;
      upsertFingerprint(this.db, {
        fileId,
        algo: FINGERPRINT_ALGO,
        hash,
        width: size.width,
        height: size.height,
      });
      this.counters.fingerprinted++;
    }

    //No await from here: two files never match at the same time.
    this.match(fileId, hash, size);
  }

  /**
   * The state of a review pair between two groups. A candidate or a rejection may name any
   * member of a group, and the primary of a group changes, so the check covers every member.
   */
  private candidateStatus(primaryA: number, primaryB: number): 'rejected' | 'pending' | null {
    const { libraryId } = this.options;
    const members = groupMembers(this.db, libraryId);
    const a = inClause(members(primaryA));
    const b = inClause(members(primaryB));
    const rows = this.db
      .prepare(
        `SELECT status FROM similar_candidates
         WHERE library_id = ?
           AND ((file_a IN (${a.sql}) AND file_b IN (${b.sql}))
             OR (file_a IN (${b.sql}) AND file_b IN (${a.sql})))`,
      )
      .all(libraryId, ...a.params, ...b.params, ...b.params, ...a.params) as { status: string }[];
    if (rows.some((row) => row.status === 'rejected')) return 'rejected';
    return rows.length > 0 ? 'pending' : null;
  }

  private match(fileId: number, hash: PHash, size: Size) {
    const { libraryId, autoMerge, autoMergeDistance, reviewDistance } = this.options;
    const own = resolvePrimary(this.db, libraryId, fileId);
    const tried = new Set<number>();
    let best: { primary: number; distance: number; pending: boolean } | null = null;

    for (const match of this.index.query(hash, reviewDistance, fileId)) {
      const primary = resolvePrimary(this.db, libraryId, match.fileId);
      if (primary === own || tried.has(primary)) continue;
      tried.add(primary);
      const known = this.candidateStatus(own, primary);
      if (known === 'rejected') continue;
      //A primary without a fingerprint stands in as its match.
      const primaryHash = this.index.get(primary) ?? this.index.get(match.fileId)!;
      const primarySize = this.sizes.get(primary) ?? this.sizes.get(match.fileId)!;
      if (!sameAspect(size, primarySize)) continue;
      const distance = hammingDistance(hash, primaryHash);
      if (distance > reviewDistance) continue;
      if (!best || distance < best.distance)
        best = { primary, distance, pending: known === 'pending' };
    }

    if (best && autoMerge && best.distance <= autoMergeDistance) {
      mergeFiles(this.db, libraryId, [best.primary, fileId], {
        distance: best.distance,
        userId: null,
      });
      this.counters.merged++;
    } else if (best && !best.pending) {
      if (addCandidate(this.db, libraryId, own, best.primary, best.distance)) {
        this.counters.candidatesAdded++;
      }
    }
    this.index.add(fileId, hash);
    this.sizes.set(fileId, size);
  }

  status() {
    this.counters.entriesIgnored = this.walker.counters.ignored;
    return {
      ...this.counters,
      filesNotInLibrary: this.walker.counters.notInLibrary + this.walker.counters.missing,
      autoMerge: this.options.autoMerge,
      autoMergeDistance: this.options.autoMergeDistance,
      reviewDistance: this.options.reviewDistance,
    } as unknown as JobStatus;
  }
}
