# T01-03: Band index

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-02
- **Size:** S

## Goal

Add an in-memory index that finds every stored hash within distance 7 of a query hash, without a comparison against every stored hash.

## Context

- `server/src/services/fingerprint/phash.ts` (T01-02): `PHash = { hi, lo }`, `hammingDistance`.
- Method: split each 64-bit hash into 8 bytes (band 0 = `lo & 0xff`, band 3 = `lo >>> 24`, band 4 = `hi & 0xff`, band 7 = `hi >>> 24`). Two hashes within distance 7 have at least one equal byte (pigeonhole), so the candidates are the union of the 8 buckets of the query hash. Then the exact distance filters them.
- The job keeps about 100k entries, so memory must stay small: store hashes in a `Map<number, PHash>` and the buckets as `Map<number, number[]>` for each band.

## Steps

1. Create `server/src/services/fingerprint/bandIndex.ts`:

   ```ts
   export const MAX_INDEX_DISTANCE = 7;
   export type IndexMatch = { fileId: number; distance: number };
   export class BandIndex {
     get size(): number;
     has(fileId: number): boolean;
     get(fileId: number): PHash | undefined;
     /** Adds or replaces the hash of a file. */
     add(fileId: number, hash: PHash): void;
     remove(fileId: number): void;
     /** Files within maxDistance (0..7) of hash, nearest first, then by fileId. Leaves out excludeFileId. */
     query(hash: PHash, maxDistance: number, excludeFileId?: number): IndexMatch[];
   }
   ```

2. `query` throws a `RangeError` when `maxDistance` is not an integer from 0 to `MAX_INDEX_DISTANCE`.
3. `add` for a file that is in the index removes the old buckets first.
4. `remove` deletes the file from its 8 buckets. Delete an empty bucket.
5. `query` uses a `Set` to visit each candidate one time.

## Acceptance criteria

- [ ] `query` gives exactly the files that a full scan with `hammingDistance` gives, for every `maxDistance` from 0 to 7.
- [ ] Results are sorted by distance, then `fileId`.
- [ ] `add` twice for one file leaves one entry. `remove` leaves no trace.

## Tests

- `server/src/services/fingerprint/bandIndex.test.ts`:
  - Random hashes with a seeded generator (write a small LCG in the test), 2,000 entries, plus some hashes made by flipping 1 to 9 random bits of an entry. For 50 queries and each `maxDistance` 0..7, compare with a full scan.
  - Replace, remove, `excludeFileId`, and the `RangeError`.

## Verification

- `npm test -w server -- bandIndex`, then `npm run ci`.

## Out of scope

- The database, the job.
