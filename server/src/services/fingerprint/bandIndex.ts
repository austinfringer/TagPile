import { hammingDistance, type PHash } from './phash.ts';

export const MAX_INDEX_DISTANCE = 7;
export type IndexMatch = { fileId: number; distance: number };

function checkDistance(value: number, limit: number = MAX_INDEX_DISTANCE): void {
  if (!Number.isInteger(value) || value < 0 || value > limit) {
    throw new RangeError(`maxDistance must be an integer from 0 to ${limit}, got ${value}`);
  }
}

type Band = { start: number; width: number };

function makeBands(count: number): Band[] {
  const bands: Band[] = [];
  let start = 0;
  for (let i = 0; i < count; i++) {
    const width = Math.floor((64 - start) / (count - i));
    bands.push({ start, width });
    start += width;
  }
  return bands;
}

function maskOf(width: number): number {
  return width >= 32 ? 0xffffffff : (1 << width) - 1;
}

function bandValue(hash: PHash, band: Band): number {
  const { start, width } = band;
  if (start >= 32) return ((hash.hi >>> (start - 32)) & maskOf(width)) >>> 0;
  const lowWidth = Math.min(width, 32 - start);
  const low = ((hash.lo >>> start) & maskOf(lowWidth)) >>> 0;
  const highWidth = width - lowWidth;
  if (highWidth === 0) return low;
  return low + ((hash.hi & maskOf(highWidth)) >>> 0) * 2 ** lowWidth;
}

export class BandIndex {
  private readonly hashes = new Map<number, PHash>();
  private readonly bands: Band[];
  private readonly buckets: Map<number, number[]>[];

  readonly maxDistance: number;

  constructor(maxDistance: number = MAX_INDEX_DISTANCE) {
    checkDistance(maxDistance);
    this.maxDistance = maxDistance;
    this.bands = makeBands(Math.max(2, maxDistance + 1));
    this.buckets = this.bands.map(() => new Map<number, number[]>());
  }

  get size(): number {
    return this.hashes.size;
  }

  has(fileId: number): boolean {
    return this.hashes.has(fileId);
  }

  get(fileId: number): PHash | undefined {
    return this.hashes.get(fileId);
  }

  add(fileId: number, hash: PHash): void {
    if (this.hashes.has(fileId)) this.remove(fileId);
    this.hashes.set(fileId, hash);
    for (let band = 0; band < this.bands.length; band++) {
      const value = bandValue(hash, this.bands[band]!);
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
    for (let band = 0; band < this.bands.length; band++) {
      const value = bandValue(hash, this.bands[band]!);
      const bucket = this.buckets[band]!;
      const ids = bucket.get(value);
      if (!ids) continue;
      const at = ids.indexOf(fileId);
      if (at !== -1) {
        ids[at] = ids[ids.length - 1]!;
        ids.pop();
      }
      if (ids.length === 0) bucket.delete(value);
    }
  }

  query(hash: PHash, maxDistance: number, excludeFileId?: number): IndexMatch[] {
    checkDistance(maxDistance, this.maxDistance);

    const candidates = new Set<number>();
    for (let band = 0; band < this.bands.length; band++) {
      const ids = this.buckets[band]!.get(bandValue(hash, this.bands[band]!));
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
