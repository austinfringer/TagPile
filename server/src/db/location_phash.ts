import type { Db } from './index.ts';
import { FINGERPRINT_ALGO, type PHash } from '../services/fingerprint/phash.ts';

export type LocationPhash = {
  locationId: number;
  fileId: number;
  contentHash: string;
  hash: PHash;
  width: number;
  height: number;
};

type Row = {
  location_id: number;
  file_id: number;
  content_hash: string;
  phash_hi: number;
  phash_lo: number;
  width: number | null;
  height: number | null;
};

/** One stored pHash (current algo) for each content hash of the library. Present locations only. */
export function getLibraryPhashes(db: Db, libraryId: number): LocationPhash[] {
  const rows = db
    .prepare(
      `SELECT location_id, file_id, content_hash, phash_hi, phash_lo, width, height
       FROM locations
       WHERE location_id IN (
         SELECT MIN(location_id) FROM locations
         WHERE library_id = ? AND missing = 0 AND phash_algo = ? AND phash_hi IS NOT NULL
           AND phash_lo IS NOT NULL
         GROUP BY content_hash)`,
    )
    .all(libraryId, FINGERPRINT_ALGO) as Row[];
  return rows.map((row) => ({
    locationId: row.location_id,
    fileId: row.file_id,
    contentHash: row.content_hash,
    hash: { hi: row.phash_hi >>> 0, lo: row.phash_lo >>> 0 },
    width: row.width ?? 0,
    height: row.height ?? 0,
  }));
}

/** The stored pHash of any location in the library with this content hash, or null. */
export function findPhashByContent(
  db: Db,
  libraryId: number,
  contentHash: string,
): Omit<LocationPhash, 'locationId' | 'fileId' | 'contentHash'> | null {
  const row = db
    .prepare(
      `SELECT phash_hi, phash_lo, width, height FROM locations
       WHERE library_id = ? AND content_hash = ? AND phash_algo = ?
         AND phash_hi IS NOT NULL AND phash_lo IS NOT NULL
       ORDER BY location_id LIMIT 1`,
    )
    .get(libraryId, contentHash, FINGERPRINT_ALGO) as
    Pick<Row, 'phash_hi' | 'phash_lo' | 'width' | 'height'> | undefined;
  if (!row) return null;
  return {
    hash: { hi: row.phash_hi >>> 0, lo: row.phash_lo >>> 0 },
    width: row.width ?? 0,
    height: row.height ?? 0,
  };
}

/** Writes the pHash to every location in the library with this content hash. */
export function storePhash(
  db: Db,
  libraryId: number,
  contentHash: string,
  hash: PHash,
  width: number,
  height: number,
): void {
  db.prepare(
    `UPDATE locations SET phash_algo = ?, phash_hi = ?, phash_lo = ?, width = ?, height = ?
     WHERE library_id = ? AND content_hash = ?`,
  ).run(FINGERPRINT_ALGO, hash.hi >>> 0, hash.lo >>> 0, width, height, libraryId, contentHash);
}
