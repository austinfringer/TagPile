import type { Job, JobCallbacks, JobModule, JobStatus } from '../services/jobManager.ts';
import type { Db } from '../db/index.ts';
import * as fileOps from '../db/file_operations.ts';
import * as libOps from '../db/library_operations.ts';
import { ValidationError } from '../db/errors.ts';
import { addCandidate, candidateStatus, mergeFiles } from '../db/group_operations.ts';
import { findPhashByContent, getLibraryPhashes, storePhash } from '../db/location_phash.ts';
import { BandIndex, MAX_INDEX_DISTANCE } from '../services/fingerprint/bandIndex.ts';
import {
  FINGERPRINT_ALGO,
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

type Size = { width: number; height: number };

class SimilarImagesJob implements Job {
  private db: Db;
  private options: SimilarImagesOptions;
  private callbacks: JobCallbacks;
  private previews: PreviewService;
  private walker: DbSelectionWalker;
  private index: BandIndex;
  private fileOf: { get(locationId: number, libraryId: number): unknown };
  private sizes = new Map<number, Size>();
  private seen = new Set<string>();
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
    //Bands follow reviewDistance: a lower limit gives wider bands and fewer candidates.
    this.index = new BandIndex(options.reviewDistance);
    this.fileOf = db.prepare(
      'SELECT file_id FROM locations WHERE location_id = ? AND library_id = ?',
    );

    if (!libOps.getLibraryById(db, options.libraryId)) throw new Error('Library not found');
    for (const row of getLibraryPhashes(db, options.libraryId)) {
      this.index.add(row.locationId, row.hash);
      this.sizes.set(row.locationId, { width: row.width, height: row.height });
    }
    this.walker = new DbSelectionWalker({
      db,
      libraryId: options.libraryId,
      selection: options.selection,
      eachLocation: true,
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
      else if (step.entry) this.start(step.entry.locationId);
    }
    this.advance();
  }

  halt() {
    this.finished = true;
    this.counters.state = 'halted';
  }

  private start(locationId: number) {
    this.inFlight++;
    this.processLocation(locationId)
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

  private async processLocation(locationId: number) {
    const { libraryId } = this.options;
    const location = fileOps.getLocationById(this.db, locationId, libraryId);
    if (!location || location.missing) return;
    this.counters.filesSeen++;
    //Byte-identical locations share one pHash: handle the content hash one time.
    if (this.seen.has(location.content_hash)) return;
    this.seen.add(location.content_hash);

    let hash: PHash;
    let size: Size;
    const stored = this.storedOf(location);
    const copy = stored ? null : findPhashByContent(this.db, libraryId, location.content_hash);
    if (stored || copy) {
      const found = stored ?? copy!;
      hash = found.hash;
      size = { width: found.width, height: found.height };
      if (!stored)
        storePhash(this.db, libraryId, location.content_hash, hash, size.width, size.height);
      this.counters.alreadyFingerprinted++;
    } else {
      const extension = location.extension ?? fileOps.extensionFromPath(location.path);
      if (!this.previews.canFingerprint(extension)) {
        this.counters.skippedNoFingerprint++;
        return;
      }
      let computed: { hash: PHash; size: Size } | null = null;
      try {
        const content = await findContent(this.db, { locationId: location.location_id }, [
          libraryId,
        ]);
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
      storePhash(this.db, libraryId, location.content_hash, hash, size.width, size.height);
      this.counters.fingerprinted++;
    }

    //No await from here: two locations never match at the same time.
    this.match(location.location_id, hash, size);
  }

  private storedOf(location: fileOps.LocationRecord) {
    if (
      location.phash_algo !== FINGERPRINT_ALGO ||
      location.phash_hi === null ||
      location.phash_lo === null
    ) {
      return null;
    }
    return {
      hash: { hi: location.phash_hi >>> 0, lo: location.phash_lo >>> 0 },
      width: location.width ?? 0,
      height: location.height ?? 0,
    };
  }

  private match(locationId: number, hash: PHash, size: Size) {
    const { libraryId, autoMerge, autoMergeDistance, reviewDistance } = this.options;
    const fileOf = this.fileOf;
    //Read the file now: a merge in this run changes it.
    const own = (fileOf.get(locationId, libraryId) as { file_id: number } | undefined)?.file_id;
    if (own === undefined) return;
    const tried = new Set<number>();
    //One entry for each other file within reviewDistance, nearest location first.
    const hits: { file: number; distance: number }[] = [];

    for (const hit of this.index.query(hash, reviewDistance, locationId)) {
      //The in-memory aspect check comes first: it skips the database reads below.
      if (!sameAspect(size, this.sizes.get(hit.fileId)!)) continue;
      const hitFile = (fileOf.get(hit.fileId, libraryId) as { file_id: number } | undefined)
        ?.file_id;
      if (hitFile === undefined || hitFile === own || tried.has(hitFile)) continue;
      tried.add(hitFile);
      if (candidateStatus(this.db, libraryId, own, hitFile) === 'rejected') continue;
      hits.push({ file: hitFile, distance: hit.distance });
    }

    //Every file within autoMergeDistance joins this file, not only the nearest one. A file
    //that would join two files the user rejected as a pair stays out.
    const merged: { file: number; distance: number }[] = [];
    if (autoMerge) {
      for (const hit of hits) {
        if (hit.distance > autoMergeDistance) continue;
        if (
          merged.some((m) => candidateStatus(this.db, libraryId, m.file, hit.file) === 'rejected')
        )
          continue;
        merged.push(hit);
      }
    }
    let survivor = own;
    if (merged.length > 0) {
      survivor = mergeFiles(this.db, libraryId, [own, ...merged.map((m) => m.file)], {
        distance: Math.min(...merged.map((m) => m.distance)),
        userId: null,
      });
      this.counters.merged += merged.length;
    }

    //Every other match is a candidate against the group. addCandidate keeps a pair that exists.
    const joined = new Set(merged.map((m) => m.file));
    for (const hit of hits) {
      if (joined.has(hit.file)) continue;
      if (addCandidate(this.db, libraryId, survivor, hit.file, hit.distance)) {
        this.counters.candidatesAdded++;
      }
    }
    this.index.add(locationId, hash);
    this.sizes.set(locationId, size);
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
