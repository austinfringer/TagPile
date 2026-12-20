//Routes for looking up files in the library directly.
//search and tag are different.

import { Router, type Request, type Response } from 'express';
import sharp from 'sharp';
import type { Db } from '../db/index.ts';
import { getVisibleFile, getVisibleLocations, getVisibleTags } from '../db/file_operations.ts';
import { accessibleLibraryIds } from '../db/library_operations.ts';
import { findContent, type ContentLocation } from './content.ts';
import { parseId, userIdOf } from './util.ts';

type FilesDeps = {
  db: Db;
};

/** Extensions a browser renders natively, mapped to their content type. Originals of these
 *  types are served unconverted; anything else sharp understands is converted to PNG. The
 *  video and audio types are the containers a browser can play; the browser decides if it
 *  can decode the streams in them. */
const WEB_READY_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  cur: 'image/x-icon',
  apng: 'image/apng',
  jfif: 'image/jpeg',
  pjpeg: 'image/jpeg',
  pjp: 'image/jpeg',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  '3gp': 'video/3gpp',
  '3g2': 'video/3gpp2',
  mpg: 'video/mpeg',
  mpeg: 'video/mpeg',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
};

/** Every content response gets these. A script in an SVG does not run, even when a user opens
 *  the content URL directly, because the sandbox gives the document a unique origin. */
const CONTENT_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
  'X-Content-Type-Options': 'nosniff',
  //A file id does not name fixed bytes (the cover can change), so the browser asks again and
  //the content hash answers with 304 when nothing changed.
  'Cache-Control': 'private, no-cache',
};

/** True when an If-None-Match header lists the strong ETag `etag`. */
function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === '*') return true;
  return header.split(',').some((part) => part.trim().replace(/^W\//, '') === etag);
}

/** Sends the content of one location: web-ready originals unchanged, other images as PNG,
 *  anything else 415. The content hash is the only validator (`ETag`). */
async function serveContent(req: Request, res: Response, location: ContentLocation) {
  const etag = `"${location.contentHash}"`;
  res.set(CONTENT_HEADERS);
  res.setHeader('ETag', etag);
  if (etagMatches(req.headers['if-none-match'], etag)) return res.status(304).end();
  const webReady = WEB_READY_MIME[location.extension];
  if (webReady) {
    //sendFile streams the file and answers Range requests. It keeps a Content-Type that is
    //already set.
    res.setHeader('Content-Type', webReady);
    return res.sendFile(location.fullPath, {
      dotfiles: 'allow',
      cacheControl: false,
      etag: false,
      lastModified: false,
    });
  }

  //Not natively displayable: convert, if the content is an image at all. sharp reads the
  //file itself, so a large file is not loaded into memory first.
  try {
    const converted = await sharp(location.fullPath).png().toBuffer();
    res.setHeader('Content-Type', 'image/png');
    return res.send(converted);
  } catch {
    res.removeHeader('Cache-Control');
    res.removeHeader('ETag');
    return res.status(415).json({ error: 'File content is not a displayable image' });
  }
}

export function filesRouter({ db }: FilesDeps) {
  const router = Router();

  router.get('/files/:id', (req, res) => {
    const fileId = parseId(req.params.id);
    if (fileId === null) return res.status(400).json({ error: 'File id must be an integer' });
    const libraryIds = accessibleLibraryIds(db, userIdOf(req));

    //A file is visible only through locations in libraries the caller belongs to; anything
    //else is indistinguishable from a file that does not exist.
    const file = getVisibleFile(db, fileId, libraryIds);
    if (!file) {
      return res.status(404).json({ error: 'File not found' });
    }
    res.status(200).json({
      file: {
        ...file,
        locations: getVisibleLocations(db, fileId, libraryIds),
        tags: getVisibleTags(db, fileId, libraryIds),
      },
    });
  });

  /** Serves the file's full content in a form a browser can show: web-ready originals
   *  (images, video, audio) go out unchanged, other images are converted to PNG, and all
   *  other content answers 415. */
  router.get('/files/:id/content', async (req, res) => {
    const fileId = parseId(req.params.id);
    if (fileId === null) return res.status(400).json({ error: 'File id must be an integer' });
    const libraryIds = accessibleLibraryIds(db, userIdOf(req));

    //Like every file route, content is visible only through a location in one of the
    //caller's libraries; anything else is indistinguishable from a file that does not exist.
    const location = await findContent(db, { fileId }, libraryIds);
    if (!location) return res.status(404).json({ error: 'File not found' });

    return serveContent(req, res, location);
  });

  /** The bytes of one location, not the cover of its file. A location in a library the
   *  caller cannot read answers 404, the same as an unknown id. */
  router.get('/locations/:locationId/content', async (req, res) => {
    const locationId = parseId(req.params.locationId);
    if (locationId === null) {
      return res.status(400).json({ error: 'Location id must be an integer' });
    }
    const libraryIds = accessibleLibraryIds(db, userIdOf(req));
    const location = await findContent(db, { locationId }, libraryIds);
    if (!location) return res.status(404).json({ error: 'Location not found' });
    return serveContent(req, res, location);
  });

  return router;
}
