//Library-scoped routes for the folder view. Mounted under /api/libraries/:libraryId behind
//libraryScope. Paths in requests and replies are in the API form (see db/folder_paths.ts).

import { Router, type Response } from 'express';
import type { Db } from '../db/index.ts';
import { filesInLibrary } from '../db/file_operations.ts';
import {
  childDirectoryNames,
  clearFolderPreviews,
  folderExists,
  folderInfo,
  listFolder,
  setFolderPreviews,
} from '../db/folder_operations.ts';
import { parseApiPath, toStoredPath } from '../db/folder_paths.ts';
import type { PreviewService } from '../services/previewService.ts';
import { MAX_PAGE } from './libraryFiles.ts';
import { requireCapability, scopeOf } from './libraryScope.ts';
import { isPositiveInt, parseQueryInt, parseQueryString, sendError } from './util.ts';

export const MAX_FOLDER_COMPLETIONS = 50;
export const MAX_FOLDER_PREVIEWS = 500;

export function libraryFoldersRouter({
  db,
  previewService,
}: {
  db: Db;
  previewService: PreviewService;
}) {
  const router = Router({ mergeParams: true });
  //Any file type that the preview service can make a preview for can be a folder preview.
  const { extensions: previewExtensions } = previewService;
  const canRead = requireCapability('can_read');
  const canTag = requireCapability('can_tag_files');

  const libraryIdOf = (res: Response) => scopeOf(res).library.library_id;

  /** Reads a folder path (a missing value is the root). Replies 400 for a bad path and 404
   *  for a folder with no locations. Returns the API path, or null after a reply. */
  const resolveFolder = (raw: unknown, res: Response): string | null => {
    const path = parseApiPath(raw ?? '');
    if (path === null) {
      res.status(400).json({ error: 'path must be a relative folder path' });
      return null;
    }
    if (!folderExists(db, libraryIdOf(res), toStoredPath(path))) {
      res.status(404).json({ error: 'Folder not found' });
      return null;
    }
    return path;
  };

  router.get('/folders', canRead, (req, res) => {
    const q = parseQueryString(req.query.q);
    const limit = parseQueryInt(req.query.limit, 100, MAX_PAGE);
    const offset = parseQueryInt(req.query.offset, 0);
    if (q === null) return res.status(400).json({ error: 'q must be a string' });
    if (limit === null || offset === null) {
      return res.status(400).json({ error: 'limit and offset must be non-negative integers' });
    }
    const path = resolveFolder(req.query.path, res);
    if (path === null) return;
    try {
      const listing = listFolder(db, libraryIdOf(res), toStoredPath(path), {
        query: q,
        limit,
        offset,
        previewExtensions,
        sets: req.query.sets === '1',
      });
      res.status(200).json({ path, ...listing });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/folders/info', canRead, (req, res) => {
    const q = parseQueryString(req.query.q);
    if (q === null) return res.status(400).json({ error: 'q must be a string' });
    const path = resolveFolder(req.query.path, res);
    if (path === null) return;
    try {
      const folder = folderInfo(db, libraryIdOf(res), toStoredPath(path), {
        query: q,
        previewExtensions,
      });
      res.status(200).json({ folder });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/folders/complete', canRead, (req, res) => {
    const prefix = parseQueryString(req.query.prefix);
    const limit = parseQueryInt(req.query.limit, 10, MAX_FOLDER_COMPLETIONS);
    if (prefix === null) return res.status(400).json({ error: 'prefix must be a string' });
    if (limit === null) {
      return res.status(400).json({ error: 'limit must be a non-negative integer' });
    }
    const path = parseApiPath(req.query.path ?? '');
    if (path === null) {
      return res.status(400).json({ error: 'path must be a relative folder path' });
    }
    //An unknown folder has no subdirectories, so it gets an empty list, not a 404.
    const directories = childDirectoryNames(
      db,
      libraryIdOf(res),
      toStoredPath(path),
      prefix,
      limit,
    );
    res.status(200).json({ directories });
  });

  router.put('/folders/previews', canTag, (req, res) => {
    const { path: rawPath, fileIds: rawFileIds } = req.body ?? {};
    if (typeof rawPath !== 'string') {
      return res.status(400).json({ error: 'path must be a relative folder path' });
    }
    if (
      !Array.isArray(rawFileIds) ||
      rawFileIds.length === 0 ||
      rawFileIds.length > MAX_FOLDER_PREVIEWS
    ) {
      return res
        .status(400)
        .json({ error: `fileIds must be an array of 1 to ${MAX_FOLDER_PREVIEWS} ids` });
    }
    if (!rawFileIds.every(isPositiveInt)) {
      return res.status(400).json({ error: 'fileIds must contain positive integers only' });
    }
    const path = resolveFolder(rawPath, res);
    if (path === null) return;
    const fileIds = [...new Set(rawFileIds as number[])];
    const libraryId = libraryIdOf(res);
    const inLibrary = filesInLibrary(db, fileIds, libraryId);
    const outsider = fileIds.find((id) => !inLibrary.has(id));
    if (outsider !== undefined) {
      return res.status(404).json({ error: 'File not found', fileId: outsider });
    }
    //No resolve here: a pin shows a picture of the file the client chose, so a member keeps its
    //own id.
    setFolderPreviews(db, libraryId, toStoredPath(path), fileIds);
    res.status(204).send();
  });

  router.delete('/folders/previews', canTag, (req, res) => {
    const path = parseApiPath(req.query.path ?? '');
    if (path === null) {
      return res.status(400).json({ error: 'path must be a relative folder path' });
    }
    //No 404 for an unknown folder: this also removes the pins of a folder that is gone.
    clearFolderPreviews(db, libraryIdOf(res), toStoredPath(path));
    res.status(204).send();
  });

  return router;
}
