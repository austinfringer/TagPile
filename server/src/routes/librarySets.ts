//Library-scoped routes for sets of file variants. Mounted under /api/libraries/:libraryId
//behind libraryScope. Reads need `can_read`; writes need `can_tag_files`.

import { Router, type Response } from 'express';
import type { Db } from '../db/index.ts';
import {
  addToSet,
  createSet,
  deleteSet,
  getSet,
  removeFromSet,
  renameSet,
  setsOfFile,
} from '../db/set_operations.ts';
import { requireCapability, scopeOf } from './libraryScope.ts';
import { isPositiveInt, parseId, sendError } from './util.ts';

export function librarySetsRouter({ db }: { db: Db }) {
  const router = Router({ mergeParams: true });
  const canRead = requireCapability('can_read');
  const canTag = requireCapability('can_tag_files');
  const libraryIdOf = (res: Response) => scopeOf(res).library.library_id;

  const idList = (value: unknown): number[] | null =>
    Array.isArray(value) && value.length > 0 && value.every(isPositiveInt)
      ? (value as number[])
      : null;

  router.post('/sets', canTag, (req, res) => {
    const { fileIds, name } = (req.body ?? {}) as { fileIds?: unknown; name?: unknown };
    const ids = idList(fileIds);
    if (!ids) return res.status(400).json({ error: 'fileIds must be an array of file ids' });
    if (name !== undefined && typeof name !== 'string') {
      return res.status(400).json({ error: 'name must be a string' });
    }
    try {
      res.status(201).json({ setId: createSet(db, libraryIdOf(res), ids, name) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/sets/:setId', canRead, (req, res) => {
    const setId = parseId(req.params.setId);
    if (setId === null) return res.status(404).json({ error: 'Set not found' });
    try {
      res.json(getSet(db, libraryIdOf(res), setId));
    } catch (err) {
      sendError(res, err);
    }
  });

  router.patch('/sets/:setId', canTag, (req, res) => {
    const setId = parseId(req.params.setId);
    const { name } = (req.body ?? {}) as { name?: unknown };
    if (setId === null) return res.status(404).json({ error: 'Set not found' });
    if (typeof name !== 'string') return res.status(400).json({ error: 'name must be a string' });
    try {
      renameSet(db, libraryIdOf(res), setId, name);
      res.status(204).end();
    } catch (err) {
      sendError(res, err);
    }
  });

  router.delete('/sets/:setId', canTag, (req, res) => {
    const setId = parseId(req.params.setId);
    if (setId === null) return res.status(404).json({ error: 'Set not found' });
    try {
      deleteSet(db, libraryIdOf(res), setId);
      res.status(204).end();
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/sets/:setId/members', canTag, (req, res) => {
    const setId = parseId(req.params.setId);
    const ids = idList((req.body ?? {}).fileIds);
    if (setId === null) return res.status(404).json({ error: 'Set not found' });
    if (!ids) return res.status(400).json({ error: 'fileIds must be an array of file ids' });
    try {
      addToSet(db, libraryIdOf(res), setId, ids);
      res.status(204).end();
    } catch (err) {
      sendError(res, err);
    }
  });

  router.delete('/sets/:setId/members', canTag, (req, res) => {
    const setId = parseId(req.params.setId);
    const ids = idList((req.body ?? {}).fileIds);
    if (setId === null) return res.status(404).json({ error: 'Set not found' });
    if (!ids) return res.status(400).json({ error: 'fileIds must be an array of file ids' });
    try {
      removeFromSet(db, libraryIdOf(res), setId, ids);
      res.status(204).end();
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/files/:fileId/sets', canRead, (req, res) => {
    const fileId = parseId(req.params.fileId);
    if (fileId === null) return res.status(404).json({ error: 'File not found' });
    res.json({ sets: setsOfFile(db, libraryIdOf(res), fileId) });
  });

  return router;
}
