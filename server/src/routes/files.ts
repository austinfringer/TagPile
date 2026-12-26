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

const CONTENT_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'private, no-cache',
};

function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === '*') return true;
  return header.split(',').some((part) => part.trim().replace(/^W\//, '') === etag);
}

async function serveContent(req: Request, res: Response, location: ContentLocation) {
  const etag = `"${location.contentHash}"`;
  res.set(CONTENT_HEADERS);
  res.setHeader('ETag', etag);
  if (etagMatches(req.headers['if-none-match'], etag)) return res.status(304).end();
  const webReady = WEB_READY_MIME[location.extension];
  if (webReady) {
    res.setHeader('Content-Type', webReady);
    return res.sendFile(location.fullPath, {
      dotfiles: 'allow',
      cacheControl: false,
      etag: false,
      lastModified: false,
    });
  }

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

  router.get('/files/:id/content', async (req, res) => {
    const fileId = parseId(req.params.id);
    if (fileId === null) return res.status(400).json({ error: 'File id must be an integer' });
    const libraryIds = accessibleLibraryIds(db, userIdOf(req));

    const location = await findContent(db, { fileId }, libraryIds);
    if (!location) return res.status(404).json({ error: 'File not found' });

    return serveContent(req, res, location);
  });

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
