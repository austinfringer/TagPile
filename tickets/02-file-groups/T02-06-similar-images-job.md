# T02-06: The similar-images job on locations

- **Sub-plan:** 02 File groups
- **Depends on:** T02-05
- **Size:** M

## Goal

Make the similar-images job store pHashes on locations and match files through `group_operations.ts`. After this ticket the job does not use `image_fingerprints`, `file_merges`, or `merge_operations.ts`.

## Context

- Read `tickets/02-file-groups/PLAN.md` section 3.7.
- `server/src/JobModules/similarImages.ts`:
  - `SimilarImagesJob` uses `DbSelectionWalker` with `resolvePrimaries: false` and starts each entry with `entry.locationFileId`.
  - `processFile(path, fileId)` reads `getFingerprint` (table `image_fingerprints`), or computes the pHash through `findContent({ fileId })` and `this.previews.fingerprintPixels`, then `upsertFingerprint`.
  - `match(fileId, hash, size)` uses `resolvePrimary`, `candidateStatus` (group members), `mergeFiles`, `addCandidate` from `merge_operations.ts`.
  - The index (`BandIndex`) and `sizes` are keyed by file id and built from `getLibraryFingerprints`.
  - Keep the options, counters, status, concurrency (`inFlight`), and halting as they are.
- `server/src/services/fingerprint/`: `PHash`, `phashFromPixels`, `hammingDistance`, `sameAspect`, `BandIndex`, `FINGERPRINT_ALGO`.
- `server/src/db/group_operations.ts` (T02-05): `mergeFiles`, `addCandidate`, `candidateStatus`.
- `server/src/routes/content.ts` (T02-03): `findContent(db, { locationId }, [libraryId])`.
- `server/src/JobModules/dbSelection.ts`: the walker option `eachLocation: true` gives every present location. Entries have `path` and `fileId` (the file at the path when `resolvePrimaries` is false).

## Steps

1. Add `server/src/db/location_phash.ts`:

   ```ts
   export type LocationPhash = {
     locationId: number;
     fileId: number;
     contentHash: string;
     hash: PHash;
     width: number;
     height: number;
   };
   /** One stored pHash (current algo) for each content hash of the library. */
   export function getLibraryPhashes(db: Db, libraryId: number): LocationPhash[];
   /** The stored pHash of any location in the library with this content hash, or null. */
   export function findPhashByContent(
     db: Db,
     libraryId: number,
     contentHash: string,
   ): Omit<LocationPhash, 'locationId' | 'fileId' | 'contentHash'> | null;
   /** Writes the pHash to every location in the library with this content hash. */
   export function storePhash(
     db: Db,
     libraryId: number,
     contentHash: string,
     hash: PHash,
     width: number,
     height: number,
   ): void;
   ```

   Store `phash_algo = FINGERPRINT_ALGO`, and `phash_hi`/`phash_lo` as unsigned 32-bit numbers.

2. In the job, walk with `eachLocation: true`. Start each entry with its path. Look up the location row by `(libraryId, path)` (`checkPathExists`) to get `location_id`, `file_id`, and `content_hash`.
3. `processLocation`: skip a content hash already seen in this run. Use the location's own pHash when its `phash_algo` is current (counter `alreadyFingerprinted`). Else `findPhashByContent`, and when found, `storePhash` (counter `alreadyFingerprinted`). Else compute from `findContent({ locationId })` and `storePhash` (counter `fingerprinted`). Keep `skippedNoFingerprint` and `unreadable`.
4. Key the index and `sizes` by location id. Build them at start from `getLibraryPhashes`.
5. `match(locationId, hash, size)`:
   1. `own` = the location's current `file_id` (read it now: merges change it).
   2. For each index hit: read the hit's current `file_id`. Skip `own`, and skip files already tried.
   3. `candidateStatus(own, hitFile)`: skip `rejected`.
   4. Apply `sameAspect` and `hammingDistance` (against the hit's hash), and keep the best.
   5. With `autoMerge` and `best.distance <= autoMergeDistance`: `mergeFiles(db, libraryId, [best.file, own], { distance })` (counter `merged`). Else, when the best is not pending: `addCandidate` (counter `candidatesAdded`).
   6. Add the location to the index.
6. Remove the imports of `fingerprint_operations.ts` and `merge_operations.ts` from the job. Remove `groupMembers`.
7. Change `similarImages.test.ts` to the new model: seed locations with `seedFile` and `seedLocation`, give the fake preview service pixels by path, and read the results from `files`, `locations`, and `similar_candidates`.

## Acceptance criteria

- [ ] Two byte-identical locations decode one time; both get the pHash.
- [ ] Two near matches at distance up to `autoMergeDistance` end in one file with both locations and the union of tags.
- [ ] With `autoMerge: false`, they end as one pending candidate and stay two files.
- [ ] A rejected pair is not proposed again.
- [ ] A second run decodes nothing (all pHashes stored).
- [ ] Locations of another library never match.
- [ ] The job module imports nothing from `merge_operations.ts` or `fingerprint_operations.ts`.

## Tests

- `server/src/db/location_phash.test.ts`: the three functions (unsigned halves round-trip, library filter, algo filter).
- `server/src/JobModules/similarImages.test.ts`: the criteria above, plus halting and the counters.

## Verification

- `npm test -w server -- similarImages location_phash`, then `npm run ci`.

## Out of scope

- The walker changes for other jobs (T02-08).
- Removing the old modules and tables (T02-09).
