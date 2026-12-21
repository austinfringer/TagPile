//Library-scoped routes for file groups (merges) and similar-image candidates. Mounted under
///api/libraries/:libraryId behind libraryScope.

import { Router, type Response } from 'express';
import type { Db } from '../db/index.ts';
import { filesInLibrary, getFileSummaries } from '../db/file_operations.ts';
import { randomUUID } from 'node:crypto';
import {
  detachLocation,
  listPendingCandidates,
  mergeFiles,
  rejectCandidate,
  unrejectCandidate,
} from '../db/group_operations.ts';
import { restoreFiles, snapshotFiles, type FilesSnapshot } from '../db/merge_undo.ts';
import { requireCapability, scopeOf } from './libraryScope.ts';
import { isPositiveInt, parseId, parseQueryInt, sendError, userIdOf } from './util.ts';

export const MIN_MERGE_FILES = 2;
export const MAX_MERGE_FILES = 50;
export const DEFAULT_CANDIDATE_LIMIT = 50;
export const MAX_CANDIDATE_LIMIT = 200;
export const MAX_EXCLUDED_PAIRS = 500;
/** The server keeps this many merge snapshots for undo; the oldest go first. */
export const MAX_UNDO_SNAPSHOTS = 100;

/** Parses `1-2,3-4` into pairs of distinct positive ids. Returns null for bad input. */
function parseExclude(value: unknown): [number, number][] | null {
  if (value === undefined || value === '') return [];
  if (typeof value !== 'string') return null;
  const parts = value.split(',');
  if (parts.length > MAX_EXCLUDED_PAIRS) return null;
  const pairs: [number, number][] = [];
  for (const part of parts) {
    const m = /^(\d{1,15})-(\d{1,15})$/.exec(part);
    if (!m) return null;
    pairs.push([Number(m[1]), Number(m[2])]);
  }
  return pairs;
}

export function libraryMergesRouter({ db }: { db: Db }) {
  const router = Router({ mergeParams: true });
  const canRead = requireCapability('can_read');
  const canTag = requireCapability('can_tag_files');

  //Snapshots of pair merges, in memory. A restart drops them, and then an undo replies 404.
  const undoStore = new Map<string, { libraryId: number; snapshot: FilesSnapshot }>();

  const libraryIdOf = (res: Response) => scopeOf(res).library.library_id;

  /** True when every id has a location in the library. Replies 404 otherwise. */
  const allVisible = (ids: readonly number[], res: Response): boolean => {
    const found = filesInLibrary(db, ids, libraryIdOf(res));
    if (ids.every((id) => found.has(id))) return true;
    res.status(404).json({ error: 'File not found' });
    return false;
  };

  /** Reads `:fileA` and `:fileB`. Replies 400 for a bad id and 404 for a file that is not
   *  visible. Returns the ordered pair, or null after a reply. */
  const resolvePair = (req: { params: Record<string, unknown> }, res: Response) => {
    const a = parseId(req.params.fileA);
    const b = parseId(req.params.fileB);
    if (a === null || b === null || a === b) {
      res.status(400).json({ error: 'fileA and fileB must be two different file ids' });
      return null;
    }
    if (!allVisible([a, b], res)) return null;
    return a < b ? ([a, b] as const) : ([b, a] as const);
  };

  router.post('/merges', canTag, (req, res) => {
    const { fileIds, coverLocationId, survivor } = (req.body ?? {}) as {
      fileIds?: unknown;
      coverLocationId?: unknown;
      survivor?: unknown;
    };
    if (survivor !== undefined && (survivor !== 'largest' || coverLocationId !== undefined)) {
      return res
        .status(400)
        .json({ error: "survivor must be 'largest' and cannot be used with coverLocationId" });
    }
    if (
      !Array.isArray(fileIds) ||
      fileIds.length < MIN_MERGE_FILES ||
      fileIds.length > MAX_MERGE_FILES ||
      !fileIds.every(isPositiveInt) ||
      new Set(fileIds).size !== fileIds.length
    ) {
      return res.status(400).json({
        error: `fileIds must be an array of ${MIN_MERGE_FILES} to ${MAX_MERGE_FILES} distinct positive integers`,
      });
    }
    if (coverLocationId !== undefined && !isPositiveInt(coverLocationId)) {
      return res.status(400).json({ error: 'coverLocationId must be a positive integer' });
    }
    if (!allVisible(fileIds as number[], res)) return;
    try {
      const fileId = mergeFiles(db, libraryIdOf(res), fileIds as number[], {
        coverLocationId,
        survivor: survivor as 'largest' | undefined,
        userId: userIdOf(req),
      });
      res.json({ fileId });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/locations/:locationId/detach', canTag, (req, res) => {
    const locationId = parseId(req.params.locationId);
    if (locationId === null) return res.status(404).json({ error: 'Location not found' });
    try {
      res.json({ fileId: detachLocation(db, libraryIdOf(res), locationId) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/similar-candidates', canRead, (req, res) => {
    const limit = parseQueryInt(req.query.limit, DEFAULT_CANDIDATE_LIMIT, MAX_CANDIDATE_LIMIT);
    const offset = parseQueryInt(req.query.offset, 0);
    if (limit === null || offset === null) {
      return res.status(400).json({ error: 'limit and offset must be non-negative integers' });
    }
    const exclude = parseExclude(req.query.exclude);
    if (exclude === null) {
      return res.status(400).json({
        error: `exclude must be up to ${MAX_EXCLUDED_PAIRS} pairs such as 1-2,3-4`,
      });
    }
    const libraryId = libraryIdOf(res);
    const { total, rows } = listPendingCandidates(
      db,
      libraryId,
      Math.max(limit, 1),
      offset,
      exclude,
    );
    const summaries = new Map(
      getFileSummaries(db, [...new Set(rows.flatMap((r) => [r.fileA, r.fileB]))], libraryId).map(
        (s) => [s.fileId, s],
      ),
    );
    const candidates = rows.flatMap((r) => {
      const fileA = summaries.get(r.fileA);
      const fileB = summaries.get(r.fileB);
      return fileA && fileB ? [{ fileA, fileB, distance: r.distance }] : [];
    });
    res.json({ total, candidates });
  });

  router.post('/similar-candidates/:fileA/:fileB/merge', canTag, (req, res) => {
    const pair = resolvePair(req, res);
    if (!pair) return;
    const libraryId = libraryIdOf(res);
    const row = db
      .prepare(
        `SELECT distance FROM similar_candidates
         WHERE library_id = ? AND file_a = ? AND file_b = ? AND status = 'pending'`,
      )
      .get(libraryId, pair[0], pair[1]) as { distance: number } | undefined;
    if (!row) return res.status(404).json({ error: 'Candidate not found' });
    const { coverLocationId } = (req.body ?? {}) as { coverLocationId?: unknown };
    if (coverLocationId !== undefined && !isPositiveInt(coverLocationId)) {
      return res.status(400).json({ error: 'coverLocationId must be a positive integer' });
    }
    try {
      const snapshot = snapshotFiles(db, libraryId, pair);
      const fileId = mergeFiles(db, libraryId, pair, {
        coverLocationId,
        distance: row.distance,
        userId: userIdOf(req),
      });
      const undoId = randomUUID();
      undoStore.set(undoId, { libraryId, snapshot });
      while (undoStore.size > MAX_UNDO_SNAPSHOTS) {
        undoStore.delete(undoStore.keys().next().value as string);
      }
      res.json({ fileId, undoId });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/similar-candidates/:fileA/:fileB/reject', canTag, (req, res) => {
    const pair = resolvePair(req, res);
    if (!pair) return;
    try {
      rejectCandidate(db, libraryIdOf(res), pair[0], pair[1]);
      res.status(204).end();
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/similar-candidates/undo/:undoId', canTag, (req, res) => {
    const libraryId = libraryIdOf(res);
    const entry = undoStore.get(String(req.params.undoId));
    if (!entry || entry.libraryId !== libraryId) {
      return res.status(404).json({ error: 'This merge cannot be undone any more' });
    }
    try {
      const fileId = restoreFiles(db, entry.snapshot);
      undoStore.delete(String(req.params.undoId));
      res.json({ fileId });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/similar-candidates/:fileA/:fileB/unreject', canTag, (req, res) => {
    const pair = resolvePair(req, res);
    if (!pair) return;
    try {
      unrejectCandidate(db, libraryIdOf(res), pair[0], pair[1]);
      res.status(204).end();
    } catch (err) {
      sendError(res, err);
    }
  });

  return router;
}
