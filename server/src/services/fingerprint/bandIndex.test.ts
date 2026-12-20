import { describe, expect, it } from 'vitest';
import { BandIndex, MAX_INDEX_DISTANCE, type IndexMatch } from './bandIndex.ts';
import { hammingDistance, type PHash } from './phash.ts';

/** Seeded linear congruential generator; returns unsigned 32-bit values. */
function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
}

function randomHash(next: () => number): PHash {
  return { hi: next(), lo: next() };
}

function flipBits(hash: PHash, bits: number[]): PHash {
  let { hi, lo } = hash;
  for (const bit of bits) {
    if (bit < 32) lo = (lo ^ (1 << bit)) >>> 0;
    else hi = (hi ^ (1 << (bit - 32))) >>> 0;
  }
  return { hi, lo };
}

function fullScan(
  entries: Map<number, PHash>,
  hash: PHash,
  maxDistance: number,
  excludeFileId?: number,
): IndexMatch[] {
  const matches: IndexMatch[] = [];
  for (const [fileId, other] of entries) {
    if (fileId === excludeFileId) continue;
    const distance = hammingDistance(hash, other);
    if (distance <= maxDistance) matches.push({ fileId, distance });
  }
  return matches.sort((a, b) => a.distance - b.distance || a.fileId - b.fileId);
}

describe('BandIndex', () => {
  it('matches a full scan for every maxDistance', () => {
    const next = makeRng(12345);
    const index = new BandIndex();
    const entries = new Map<number, PHash>();

    for (let fileId = 1; fileId <= 2000; fileId++) {
      const hash = randomHash(next);
      entries.set(fileId, hash);
      index.add(fileId, hash);
    }
    // Near-duplicates: copies of entries with 1 to 9 bits flipped.
    const ids = [...entries.keys()];
    for (let i = 0; i < 200; i++) {
      const source = entries.get(ids[next() % ids.length]!)!;
      const count = 1 + (next() % 9);
      const bits: number[] = [];
      while (bits.length < count) {
        const bit = next() % 64;
        if (!bits.includes(bit)) bits.push(bit);
      }
      const fileId = 2001 + i;
      const hash = flipBits(source, bits);
      entries.set(fileId, hash);
      index.add(fileId, hash);
    }

    expect(index.size).toBe(2200);

    for (let q = 0; q < 50; q++) {
      const queryId = ids[next() % ids.length]!;
      const hash = q % 2 === 0 ? entries.get(queryId)! : randomHash(next);
      const exclude = q % 3 === 0 ? queryId : undefined;
      for (let d = 0; d <= MAX_INDEX_DISTANCE; d++) {
        expect(index.query(hash, d, exclude)).toEqual(fullScan(entries, hash, d, exclude));
      }
    }
  });

  it('returns results sorted by distance, then fileId', () => {
    const index = new BandIndex();
    const base: PHash = { hi: 0, lo: 0 };
    index.add(9, flipBits(base, [0]));
    index.add(3, flipBits(base, [1]));
    index.add(5, base);
    index.add(4, flipBits(base, [2, 3]));
    index.add(2, flipBits(base, [4, 5]));

    expect(index.query(base, MAX_INDEX_DISTANCE)).toEqual([
      { fileId: 5, distance: 0 },
      { fileId: 3, distance: 1 },
      { fileId: 9, distance: 1 },
      { fileId: 2, distance: 2 },
      { fileId: 4, distance: 2 },
    ]);
  });

  it('keeps one entry when a file is added twice', () => {
    const index = new BandIndex();
    const first: PHash = { hi: 1, lo: 2 };
    const second: PHash = { hi: 0xffffffff, lo: 0xdeadbeef };
    index.add(7, first);
    index.add(7, second);

    expect(index.size).toBe(1);
    expect(index.get(7)).toEqual(second);
    expect(index.query(first, 0)).toEqual([]);
    expect(index.query(second, 0)).toEqual([{ fileId: 7, distance: 0 }]);
  });

  it('leaves no trace after remove', () => {
    const index = new BandIndex();
    const hash: PHash = { hi: 0x12345678, lo: 0x9abcdef0 };
    index.add(1, hash);
    index.add(2, hash);
    index.remove(1);

    expect(index.has(1)).toBe(false);
    expect(index.get(1)).toBeUndefined();
    expect(index.size).toBe(1);
    expect(index.query(hash, 0)).toEqual([{ fileId: 2, distance: 0 }]);

    index.remove(2);
    index.remove(2);
    expect(index.size).toBe(0);
    expect(index.query(hash, MAX_INDEX_DISTANCE)).toEqual([]);
    for (const bucket of (index as unknown as { buckets: Map<number, number[]>[] }).buckets) {
      expect(bucket.size).toBe(0);
    }
  });

  it('excludes excludeFileId from results', () => {
    const index = new BandIndex();
    const hash: PHash = { hi: 5, lo: 6 };
    index.add(1, hash);
    index.add(2, flipBits(hash, [0]));

    expect(index.query(hash, 1, 1)).toEqual([{ fileId: 2, distance: 1 }]);
    expect(index.query(hash, 1)).toEqual([
      { fileId: 1, distance: 0 },
      { fileId: 2, distance: 1 },
    ]);
  });

  it('throws RangeError for a maxDistance outside 0..7 or not an integer', () => {
    const index = new BandIndex();
    const hash: PHash = { hi: 0, lo: 0 };
    for (const bad of [-1, 8, 1.5, NaN, Infinity]) {
      expect(() => index.query(hash, bad)).toThrow(RangeError);
    }
    expect(() => index.query(hash, 0)).not.toThrow();
    expect(() => index.query(hash, 7)).not.toThrow();
  });
  it('finds every hash within the limit for each index limit 0..7 (brute-force check)', () => {
    const next = makeRng(7);
    const hashes: PHash[] = [];
    for (let i = 0; i < 300; i++) hashes.push({ hi: next(), lo: next() });
    //Near copies at every distance, so the bands see flips in every bit range.
    for (let i = 0; i < 300; i++) {
      const base = hashes[i % 50]!;
      let { hi, lo } = base;
      for (let flip = 0; flip < i % 8; flip++) {
        const bit = next() % 64;
        if (bit < 32) lo = (lo ^ (1 << bit)) >>> 0;
        else hi = (hi ^ (1 << (bit - 32))) >>> 0;
      }
      hashes.push({ hi, lo });
    }
    for (let limit = 0; limit <= MAX_INDEX_DISTANCE; limit++) {
      const index = new BandIndex(limit);
      hashes.forEach((hash, id) => index.add(id, hash));
      for (let q = 0; q < 50; q++) {
        const expected = hashes
          .map((hash, fileId) => ({ fileId, distance: hammingDistance(hashes[q]!, hash) }))
          .filter((match) => match.distance <= limit)
          .sort((a, b) => a.distance - b.distance || a.fileId - b.fileId);
        expect(index.query(hashes[q]!, limit)).toEqual(expected);
      }
    }
  });

  it('removes a hash from a bucket that holds several', () => {
    const index = new BandIndex(2);
    const hash: PHash = { hi: 5, lo: 9 };
    index.add(1, hash);
    index.add(2, hash);
    index.add(3, hash);
    index.remove(1);
    expect(index.query(hash, 0).map((m) => m.fileId)).toEqual([2, 3]);
  });

  it('rejects a query above the limit of the index', () => {
    const index = new BandIndex(3);
    expect(() => index.query({ hi: 0, lo: 0 }, 4)).toThrow(RangeError);
    expect(() => new BandIndex(8)).toThrow(RangeError);
  });
});
