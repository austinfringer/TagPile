//Routes for the preview cache: one preview per request, or a batch for grids, and the named
//assets of a preview (for example the hover strip of a video). Previews are content-addressed,
//but every endpoint resolves its inputs through the caller's visible libraries first, so a
//preview never crosses a visibility boundary. The routes do not know any media format: the
//preview service and its generators decide what a file gets.
//
//A file with no preview (an unsupported type, or anything that could not be generated)
//answers 204 on the single route and is omitted from the batch response. The client falls
//back to its placeholder in both cases.
//
//The batch route does not wait for generation. It returns the cached previews, queues the
//rest, and lists their ids in `pending`. The client asks again for those ids later.

import { Router, type Request, type Response } from 'express';
import type { Db } from '../db/index.ts';
import { NotFoundError } from '../db/errors.ts';
import { getShownLocations, getVisibleFile } from '../db/file_operations.ts';
import { accessibleLibraryIds } from '../db/library_operations.ts';
import type { GetSource, PreviewRecord, PreviewService } from '../services/previewService.ts';
import { findContent } from './content.ts';
import { isPositiveInt, parseId, sendError, userIdOf } from './util.ts';

type PreviewsDeps = {
  db: Db;
  previewService: PreviewService;
};

export const MAX_BATCH_PREVIEWS = 500;

/** The asset URL carries `?v=<hash prefix>`, so the browser may keep an asset. */
const ASSET_CACHE_CONTROL = 'private, max-age=86400';

/** Builds the `getSource` callback the preview service expects: a non-missing location in a
 *  library the caller can read (see `findContent`). */
function sourceLookup(db: Db, libraryIds: readonly number[]): GetSource {
  return async (hash) => {
    const location = await findContent(db, { contentHash: hash }, libraryIds);
    if (!location) throw new NotFoundError('File not found');
    return { path: location.fullPath, extension: location.extension, size: location.size };
  };
}

/** The wire form of a preview: the thumbnail inline, and a URL for each asset. */
function previewEntry(fileId: number, hash: string, record: PreviewRecord) {
  const assets = Object.fromEntries(
    record.assets.map(({ name, mime, info }) => [
      name,
      { url: `/api/previews/${fileId}/assets/${name}?v=${hash.slice(0, 12)}`, mime, info },
    ]),
  );
  return {
    fileId,
    kind: record.kind!,
    mime: record.thumbnail!.mime,
    data: record.thumbnail!.data.toString('base64'),
    assets,
  };
}

export function previewsRouter({ db, previewService }: PreviewsDeps) {
  const router = Router();

  /** The hash and source lookup of the `:id` file, or null after a 400 or 404 reply. */
  function visibleFile(req: Request, res: Response) {
    const fileId = parseId(req.params.id);
    if (fileId === null) {
      res.status(400).json({ error: 'File id must be an integer' });
      return null;
    }
    const libraryIds = accessibleLibraryIds(db, userIdOf(req));
    const file = getVisibleFile(db, fileId, libraryIds);
    if (!file) {
      res.status(404).json({ error: 'File not found' });
      return null;
    }
    const hash = getShownLocations(db, [fileId]).get(fileId)?.content_hash;
    if (hash === undefined) {
      res.status(404).json({ error: 'File not found' });
      return null;
    }
    return { hash, getSource: sourceLookup(db, libraryIds) };
  }

  router.get('/previews/:id', async (req, res) => {
    const file = visibleFile(req, res);
    if (!file) return;
    try {
      const [record] = await previewService.getPreviews([file.hash], file.getSource);
      if (!record?.thumbnail) return res.status(204).send();
      res.setHeader('Content-Type', record.thumbnail.mime);
      res.send(record.thumbnail.data);
    } catch (err) {
      sendError(res, err);
    }
  });

  /** The thumbnail of one location's content. 404 when the caller cannot read the library. */
  router.get('/previews/locations/:locationId', async (req, res) => {
    const locationId = parseId(req.params.locationId);
    if (locationId === null) {
      return res.status(400).json({ error: 'Location id must be an integer' });
    }
    const libraryIds = accessibleLibraryIds(db, userIdOf(req));
    const row = db
      .prepare('SELECT content_hash, library_id FROM locations WHERE location_id = ?')
      .get(locationId) as { content_hash: string; library_id: number } | undefined;
    if (!row || !libraryIds.includes(row.library_id)) {
      return res.status(404).json({ error: 'Location not found' });
    }
    try {
      const [record] = await previewService.getPreviews(
        [row.content_hash],
        sourceLookup(db, libraryIds),
      );
      if (!record?.thumbnail) return res.status(204).send();
      res.setHeader('Content-Type', record.thumbnail.mime);
      res.send(record.thumbnail.data);
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/previews/:id/assets/:name', async (req, res) => {
    const file = visibleFile(req, res);
    if (!file) return;
    try {
      const asset = await previewService.getAsset(file.hash, req.params.name, file.getSource);
      if (!asset) return res.status(404).json({ error: 'Preview asset not found' });
      res.setHeader('Content-Type', asset.mime);
      res.setHeader('Cache-Control', ASSET_CACHE_CONTROL);
      res.send(asset.data);
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/previews', (req, res) => {
    const rawIds: unknown = req.body?.ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > MAX_BATCH_PREVIEWS) {
      return res
        .status(400)
        .json({ error: `ids must be an array of 1 to ${MAX_BATCH_PREVIEWS} ids` });
    }
    if (!rawIds.every(isPositiveInt)) {
      return res.status(400).json({ error: 'ids must contain positive integers only' });
    }
    const ids = [...new Set(rawIds as number[])];
    const libraryIds = accessibleLibraryIds(db, userIdOf(req));
    const getSource = sourceLookup(db, libraryIds);

    const visible: { fileId: number; hash: string }[] = [];
    const notFound: number[] = [];
    const shown = getShownLocations(
      db,
      ids.filter((fileId) => getVisibleFile(db, fileId, libraryIds)),
    );
    for (const fileId of ids) {
      const hash = shown.get(fileId)?.content_hash;
      if (hash !== undefined) visible.push({ fileId, hash });
      else notFound.push(fileId);
    }
    const lookups = previewService.requestPreviews(
      userIdOf(req),
      visible.map((file) => file.hash),
      getSource,
    );

    const previews: ReturnType<typeof previewEntry>[] = [];
    const pending: number[] = [];
    for (const { fileId, hash } of visible) {
      const lookup = lookups.get(hash);
      if (lookup === 'pending') pending.push(fileId);
      //A failed generation and an empty record both mean no preview: the client uses its
      //placeholder.
      else if (lookup && lookup !== 'failed' && lookup.thumbnail) {
        previews.push(previewEntry(fileId, hash, lookup));
      }
    }
    res.status(200).json({ previews, pending, notFound });
  });

  return router;
}
