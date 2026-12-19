# T01-05: Fingerprint database operations

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-01
- **Size:** S

## Goal

Add the functions that read and write `image_fingerprints`.

## Context

- Table `image_fingerprints (file_id PK, algo, phash_hi, phash_lo, width, height)` from migration `0008_similar_images` (T01-01). It is global: one row for each file, used by all libraries.
- `server/src/services/fingerprint/phash.ts` (T01-02): `PHash`, `FINGERPRINT_ALGO`. If T01-02 is not merged, define the same `PHash` type locally and replace it later.
- A file is in a library when it has a location (missing or not) there: `locations (file_id, library_id)`, index `idx_locations_library_file`.
- DB code style: see `server/src/db/exemplar_operations.ts`. Use `db.prepare(...)`; type rows explicitly.

## Steps

1. Create `server/src/db/fingerprint_operations.ts`:

   ```ts
   export type Fingerprint = {
     fileId: number;
     algo: number;
     hash: PHash;
     width: number;
     height: number;
   };
   export function upsertFingerprint(db: Db, fp: Fingerprint): void;
   export function getFingerprint(db: Db, fileId: number): Fingerprint | null;
   /** Fingerprints with algo = FINGERPRINT_ALGO of the files with a location in the library. */
   export function getLibraryFingerprints(db: Db, libraryId: number): Fingerprint[];
   /** True when the file has a fingerprint with the current algo. */
   export function hasCurrentFingerprint(db: Db, fileId: number): boolean;
   ```

2. `getLibraryFingerprints` uses `WHERE f.algo = ? AND f.file_id IN (SELECT file_id FROM locations WHERE library_id = ?)`. Keep the subquery uncorrelated.
3. Write `hash.hi` to `phash_hi` and `hash.lo` to `phash_lo`. Throw a `RangeError` when a half is not an integer from 0 to 2^32 − 1.

## Acceptance criteria

- [ ] Round trip: `upsertFingerprint` then `getFingerprint` gives the same values, also for `hi = 0xffffffff`.
- [ ] `getLibraryFingerprints` gives only files with a location in the library and the current algo.
- [ ] A second `upsertFingerprint` for a file replaces the row.

## Tests

- `server/src/db/fingerprint_operations.test.ts` with `createTestDb()`: the acceptance criteria, plus a file in two libraries, and a file with an old `algo`.

## Verification

- `npm test -w server -- fingerprint_operations`, then `npm run ci`.

## Out of scope

- Merge tables. The job.
