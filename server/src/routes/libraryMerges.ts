//Library-scoped routes for file groups (merges) and similar-image candidates. Mounted under
///api/libraries/:libraryId behind libraryScope.

import { Router, type Response } from 'express';
import type { Db } from '../db/index.ts';
import { filesInLibrary, getFileSummaries } from '../db/file_operations.ts';
import {
  detachFile,
  listPendingCandidates,
  mergeFiles,
  rejectCandidate,
  setPrimary,
} from '../db/merge_operations.ts';
import { requireCapability, scopeOf } from './libraryScope.ts';
import { isPositiveInt, parseId, parseQueryInt, sendError, userIdOf } from './util.ts';

export const MIN_MERGE_FILES = 2;
export const MAX_MERGE_FILES = 100;
export const DEFAULT_CANDIDATE_LIMIT = 50;
export const MAX_CANDIDATE_LIMIT = 200;

export function libraryMergesRouter({ db }: { db: Db }) {
  const router = Router({ mergeParams: true });
  const canRead = requireCapability('can_read');
  const canTag = requireCapability('can_tag_files');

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
    const { fileIds, primaryFileId } = (req.body ?? {}) as {
      fileIds?: unknown;
      primaryFileId?: unknown;
    };
    if (
      !Array.isArray(fileIds) ||
      fileIds.length < MIN_MERGE_FILES ||
      fileIds.length > MAX_MERGE_FILES ||
      !fileIds.every(isPositiveInt)
    ) {
      return res.status(400).json({
        error: `fileIds must be an array of ${MIN_MERGE_FILES} to ${MAX_MERGE_FILES} positive integers`,
      });
    }
    if (primaryFileId !== undefined && !isPositiveInt(primaryFileId)) {
      return res.status(400).json({ error: 'primaryFileId must be a positive integer' });
    }
    const ids = [...new Set(fileIds as number[])];
    if (!allVisible(primaryFileId === undefined ? ids : [...ids, primaryFileId], res)) return;
    try {
      const primary = mergeFiles(db, libraryIdOf(res), ids, {
        primaryFileId,
        userId: userIdOf(req),
      });
      res.json({ primaryFileId: primary });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.put('/merges/:fileId/primary', canTag, (req, res) => {
    const fileId = parseId(req.params.fileId);
    if (fileId === null) return res.status(404).json({ error: 'File not found' });
    if (!allVisible([fileId], res)) return;
    try {
      setPrimary(db, libraryIdOf(res), fileId);
      res.status(204).end();
    } catch (err) {
      sendError(res, err);
    }
  });

  router.delete('/merges/:fileId', canTag, (req, res) => {
    const fileId = parseId(req.params.fileId);
    if (fileId === null) return res.status(404).json({ error: 'File not found' });
    if (!allVisible([fileId], res)) return;
    try {
      detachFile(db, libraryIdOf(res), fileId, userIdOf(req));
      res.status(204).end();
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
    const libraryId = libraryIdOf(res);
    const { total, rows } = listPendingCandidates(db, libraryId, Math.max(limit, 1), offset);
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
    //Optional: the file of the pair that becomes the primary of the merged group.
    const chosen: unknown = req.body?.primaryFileId;
    if (chosen !== undefined && chosen !== pair[0] && chosen !== pair[1]) {
      return res.status(400).json({ error: 'primaryFileId must be one of the two files' });
    }
    try {
      const primary = db.transaction(() => {
        const merged = mergeFiles(db, libraryId, pair, {
          distance: row.distance,
          userId: userIdOf(req),
        });
        //A file of the pair can be a member of a group already; then mergeFiles keeps the
        //primary of that group. Make the chosen file the primary after the merge.
        if (typeof chosen !== 'number' || merged === chosen) return merged;
        setPrimary(db, libraryId, chosen);
        return chosen;
      })();
      res.json({ primaryFileId: primary });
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

  return router;
}
