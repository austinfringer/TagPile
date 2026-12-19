//Library-scoped routes that act on a client selection: files and folders, with an optional
//search query for the folders. Mounted under /api/libraries/:libraryId behind libraryScope.

import { Router } from 'express';
import type { Db } from '../db/index.ts';
import { getFileSummaries } from '../db/file_operations.ts';
import { parseApiPath, toStoredPath } from '../db/folder_paths.ts';
import { tagCountsForFiles, tagCountsForQuery } from '../db/search_operations.ts';
import * as tagOps from '../db/tagging_operations.ts';
import { DbSelectionWalker } from '../JobModules/dbSelection.ts';
import { parseSelection, type JobSelection } from '../JobModules/selection.ts';
import {
  applyValue,
  firstMissingTag,
  hasEqualValue,
  MAX_BATCH_OPS,
  parseBatchOp,
  refTagsOf,
  type BatchOp,
} from './libraryFiles.ts';
import { requireCapability, scopeOf } from './libraryScope.ts';
import { primaryIds, sendError } from './util.ts';

export const MAX_RESOLVE_FILES = 5000;
/** The most files that `/tag-counts` walks for a selection. Past it, the counts cover the first files only. */
export const MAX_COUNT_FILES = 100_000;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads `{ fileIds?, directories?, query? }` with API paths. Returns the job selection
 *  (stored paths, '.' for the library root), or an error message. */
export function parseClientSelection(raw: unknown): JobSelection | string {
  if (!isObject(raw)) return 'selection must be an object';
  let directories: string[] = [];
  if (raw.directories !== undefined) {
    if (!Array.isArray(raw.directories)) return 'selection.directories must be an array';
    for (const entry of raw.directories) {
      const api = parseApiPath(entry);
      if (api === null) return 'selection.directories must be relative folder paths';
      directories.push(api === '' ? '.' : toStoredPath(api));
    }
  }
  directories = [...new Set(directories)];
  try {
    return parseSelection(
      { selection: { directories, fileIds: raw.fileIds, query: raw.query } },
      { directories: true, files: true, source: 'database' },
      'Selection',
    );
  } catch (err) {
    return err instanceof Error ? err.message : 'Invalid selection';
  }
}

export function librarySelectionRouter({ db }: { db: Db }) {
  const router = Router({ mergeParams: true });
  const canRead = requireCapability('can_read');
  const canTag = requireCapability('can_tag_files');

  /** Walks the selection. Keeps at most `keep` ids; returns them with the total. */
  const walk = (selection: JobSelection, libraryId: number, keep: number) => {
    const walker = new DbSelectionWalker({ db, libraryId, selection });
    const fileIds: number[] = [];
    let total = 0;
    for (;;) {
      const { entry, done } = walker.step();
      if (entry) {
        total++;
        if (fileIds.length < keep) fileIds.push(entry.fileId);
      }
      if (done) return { fileIds, total };
    }
  };

  router.post('/selection/resolve', canRead, (req, res) => {
    const body = isObject(req.body) ? req.body : {};
    const limit = body.limit;
    if (
      typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 0 ||
      limit > MAX_RESOLVE_FILES
    ) {
      return res
        .status(400)
        .json({ error: `limit must be an integer from 0 to ${MAX_RESOLVE_FILES}` });
    }
    const selection = parseClientSelection(body.selection);
    if (typeof selection === 'string') return res.status(400).json({ error: selection });
    try {
      const libraryId = scopeOf(res).library.library_id;
      const { fileIds, total } = walk(selection, libraryId, limit);
      res.status(200).json({
        total,
        files: getFileSummaries(db, primaryIds(db, libraryId, fileIds), libraryId),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/selection/batch', canTag, (req, res) => {
    const body = isObject(req.body) ? req.body : {};
    const selection = parseClientSelection(body.selection);
    if (typeof selection === 'string') return res.status(400).json({ error: selection });
    const rawOps = body.ops;
    if (!Array.isArray(rawOps) || rawOps.length === 0 || rawOps.length > MAX_BATCH_OPS) {
      return res.status(400).json({ error: `ops must be an array of 1 to ${MAX_BATCH_OPS} ops` });
    }
    const ops: BatchOp[] = [];
    for (const [opIndex, raw] of rawOps.entries()) {
      const op = parseBatchOp(raw);
      if (typeof op === 'string') return res.status(400).json({ error: op, opIndex });
      if (op.op === 'clearValues') {
        return res.status(400).json({ error: "op must be 'tag', 'untag', or 'addValue'", opIndex });
      }
      ops.push(op);
    }
    const libraryId = scopeOf(res).library.library_id;
    for (const [opIndex, op] of ops.entries()) {
      const tagIds = [op.tagId, ...(op.op === 'addValue' ? refTagsOf(op.value) : [])];
      const missing = firstMissingTag(db, tagIds, libraryId);
      if (missing !== null) {
        return res.status(404).json({ error: 'Tag not found', opIndex, tagId: missing });
      }
    }
    try {
      const fileIds = primaryIds(db, libraryId, walk(selection, libraryId, Infinity).fileIds);
      db.transaction(() => {
        for (const op of ops) {
          for (const fileId of fileIds) {
            switch (op.op) {
              case 'tag':
                tagOps.tagFile(db, fileId, op.tagId, libraryId);
                break;
              case 'untag':
                tagOps.untagFile(db, fileId, op.tagId, libraryId);
                break;
              case 'addValue':
                //Applies the tag first. A value that the file has already is not added
                //again, so the same op twice changes nothing.
                tagOps.tagFile(db, fileId, op.tagId, libraryId);
                if (!hasEqualValue(db, fileId, op.tagId, op.value)) {
                  applyValue(db, fileId, op.tagId, op.value, libraryId);
                }
                break;
            }
          }
        }
      })();
      res.status(200).json({ fileCount: fileIds.length });
    } catch (err) {
      sendError(res, err);
    }
  });

  /** Tag counts over a set of files: `{ query }` counts the files that match a search query
   *  (all pages), `{ selection }` counts a client selection. Returns `{ counts, total, truncated }`. */
  router.post('/tag-counts', canRead, (req, res) => {
    const body = isObject(req.body) ? req.body : {};
    const libraryId = scopeOf(res).library.library_id;
    try {
      if (body.selection !== undefined) {
        const selection = parseClientSelection(body.selection);
        if (typeof selection === 'string') return res.status(400).json({ error: selection });
        const { fileIds, total } = walk(selection, libraryId, MAX_COUNT_FILES);
        return res.status(200).json({
          counts: tagCountsForFiles(db, fileIds, libraryId),
          total,
          truncated: total > fileIds.length,
        });
      }
      const query = body.query ?? '';
      if (typeof query !== 'string')
        return res.status(400).json({ error: 'query must be a string' });
      res.status(200).json({ counts: tagCountsForQuery(db, query, libraryId), truncated: false });
    } catch (err) {
      sendError(res, err);
    }
  });

  return router;
}
