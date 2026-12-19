import { hammingDistance, type PHash } from './phash.ts';

export const MAX_INDEX_DISTANCE = 7;
export type IndexMatch = { fileId: number; distance: number };

const BAND_COUNT = 8;

/** Band 0..3 are the bytes of lo (low byte first); band 4..7 are the bytes of hi. */
function bandValue(hash: PHash, band: number): number {
  return band < 4 ? (hash.lo >>> (band * 8)) & 0xff : (hash.hi >>> ((band - 4) * 8)) & 0xff;
}

/**
 * In-memory index of perceptual hashes. Two hashes within distance 7 share at least one of
 * the 8 bytes (pigeonhole), so a query only compares the entries in the query's 8 buckets.
 */
export class BandIndex {
  private readonly hashes = new Map<number, PHash>();
  private readonly buckets: Map<number, number[]>[] = Array.from(
    { length: BAND_COUNT },
    () => new Map<number, number[]>(),
  );

  get size(): number {
    return this.hashes.size;
  }

  has(fileId: number): boolean {
    return this.hashes.has(fileId);
  }

  get(fileId: number): PHash | undefined {
    return this.hashes.get(fileId);
  }

  /** Adds or replaces the hash of a file. */
  add(fileId: number, hash: PHash): void {
    if (this.hashes.has(fileId)) this.remove(fileId);
    this.hashes.set(fileId, hash);
    for (let band = 0; band < BAND_COUNT; band++) {
      const value = bandValue(hash, band);
      const bucket = this.buckets[band]!;
      const ids = bucket.get(value);
      if (ids) ids.push(fileId);
      else bucket.set(value, [fileId]);
    }
  }

  remove(fileId: number): void {
    const hash = this.hashes.get(fileId);
    if (!hash) return;
    this.hashes.delete(fileId);
    for (let band = 0; band < BAND_COUNT; band++) {
      const value = bandValue(hash, band);
      const bucket = this.buckets[band]!;
      const ids = bucket.get(value);
      if (!ids) continue;
      const at = ids.indexOf(fileId);
      if (at !== -1) ids.splice(at, 1);
      if (ids.length === 0) bucket.delete(value);
    }
  }

  /** Files within maxDistance (0..7) of hash, nearest first, then by fileId. Leaves out excludeFileId. */
  query(hash: PHash, maxDistance: number, excludeFileId?: number): IndexMatch[] {
    if (!Number.isInteger(maxDistance) || maxDistance < 0 || maxDistance > MAX_INDEX_DISTANCE) {
      throw new RangeError(
        `maxDistance must be an integer from 0 to ${MAX_INDEX_DISTANCE}, got ${maxDistance}`,
      );
    }

    const candidates = new Set<number>();
    for (let band = 0; band < BAND_COUNT; band++) {
      const ids = this.buckets[band]!.get(bandValue(hash, band));
      if (ids) for (const id of ids) candidates.add(id);
    }

    const matches: IndexMatch[] = [];
    for (const fileId of candidates) {
      if (fileId === excludeFileId) continue;
      const distance = hammingDistance(hash, this.hashes.get(fileId)!);
      if (distance <= maxDistance) matches.push({ fileId, distance });
    }
    matches.sort((a, b) => a.distance - b.distance || a.fileId - b.fileId);
    return matches;
  }
}
