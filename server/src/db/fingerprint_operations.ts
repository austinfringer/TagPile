// Image fingerprints: one perceptual hash per file, global like `files`.
// Rules: a row is written with the algo that made it. Reads for a library take only the current
// algo and only files with a location in that library, so a stale or foreign row is never used.
import type { Db } from './index.ts';
import { FINGERPRINT_ALGO, type PHash } from '../services/fingerprint/phash.ts';

export type Fingerprint = {
  fileId: number;
  algo: number;
  hash: PHash;
  width: number;
  height: number;
};

type FingerprintRecord = {
  file_id: number;
  algo: number;
  phash_hi: number;
  phash_lo: number;
  width: number;
  height: number;
};

const MAX_HALF = 0xffffffff;

function checkHalf(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_HALF) {
    throw new RangeError(`${name} must be an integer from 0 to ${MAX_HALF}, got ${value}`);
  }
}

function toFingerprint(row: FingerprintRecord): Fingerprint {
  return {
    fileId: row.file_id,
    algo: row.algo,
    hash: { hi: row.phash_hi, lo: row.phash_lo },
    width: row.width,
    height: row.height,
  };
}

/** Inserts the fingerprint of a file, or replaces the row the file already has. */
export function upsertFingerprint(db: Db, fp: Fingerprint): void {
  checkHalf('hash.hi', fp.hash.hi);
  checkHalf('hash.lo', fp.hash.lo);
  db.prepare(
    `INSERT INTO image_fingerprints (file_id, algo, phash_hi, phash_lo, width, height)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (file_id) DO UPDATE SET
       algo = excluded.algo,
       phash_hi = excluded.phash_hi,
       phash_lo = excluded.phash_lo,
       width = excluded.width,
       height = excluded.height`,
  ).run(fp.fileId, fp.algo, fp.hash.hi, fp.hash.lo, fp.width, fp.height);
}

export function getFingerprint(db: Db, fileId: number): Fingerprint | null {
  const row = db.prepare('SELECT * FROM image_fingerprints WHERE file_id = ?').get(fileId) as
    FingerprintRecord | undefined;
  return row ? toFingerprint(row) : null;
}

/** Fingerprints with algo = FINGERPRINT_ALGO of the files with a location in the library. */
export function getLibraryFingerprints(db: Db, libraryId: number): Fingerprint[] {
  const rows = db
    .prepare(
      `SELECT * FROM image_fingerprints f
       WHERE f.algo = ? AND f.file_id IN (SELECT file_id FROM locations WHERE library_id = ?)
       ORDER BY f.file_id`,
    )
    .all(FINGERPRINT_ALGO, libraryId) as FingerprintRecord[];
  return rows.map(toFingerprint);
}

/** True when the file has a fingerprint with the current algo. */
export function hasCurrentFingerprint(db: Db, fileId: number): boolean {
  const row = db
    .prepare('SELECT 1 AS found FROM image_fingerprints WHERE file_id = ? AND algo = ?')
    .get(fileId, FINGERPRINT_ALGO);
  return row !== undefined;
}
