import { realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from '../db/index.ts';
import { inClause, isWithin, normalizeRootPath } from '../db/library_operations.ts';

export type ContentLocation = {
  fullPath: string;
  extension: string;
  size: number;
  contentHash: string;
};

type Key = { fileId: number } | { locationId: number } | { contentHash: string };

export async function findContent(
  db: Db,
  key: Key,
  libraryIds: readonly number[],
): Promise<ContentLocation | null> {
  if (libraryIds.length === 0) return null;
  const { sql, params } = inClause(libraryIds);
  const [where, value, order] =
    'fileId' in key
      ? [
          'l.file_id = ?',
          key.fileId,
          `(l.location_id = (SELECT cover_location_id FROM files WHERE file_id = l.file_id)) DESC, l.path`,
        ]
      : 'locationId' in key
        ? ['l.location_id = ?', key.locationId, 'l.location_id']
        : ['l.content_hash = ?', key.contentHash, 'l.location_id'];
  const candidates = db
    .prepare(
      `SELECT l.path, l.extension, l.content_hash, lib.root_path
       FROM locations l
       JOIN libraries lib ON lib.library_id = l.library_id
       WHERE ${where} AND l.missing = 0 AND l.library_id IN (${sql})
       ORDER BY ${order}`,
    )
    .all(value, ...params) as {
    path: string;
    extension: string | null;
    content_hash: string;
    root_path: string;
  }[];

  for (const location of candidates) {
    try {
      const root = normalizeRootPath(await realpath(location.root_path));
      const fullPath = normalizeRootPath(await realpath(join(root, location.path)));
      if (!isWithin(fullPath, root) || fullPath === root) continue;
      const info = await stat(fullPath);
      if (!info.isFile()) continue;
      const extension = location.extension ?? /\.([^.]+)$/.exec(location.path)?.[1] ?? '';
      return {
        fullPath,
        extension: extension.toLowerCase(),
        size: info.size,
        contentHash: location.content_hash,
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'ELOOP') throw err;
    }
  }
  return null;
}
