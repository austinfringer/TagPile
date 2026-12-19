# T01-12: Similar images job module

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-03, T01-04, T01-05, T01-07, T01-11
- **Size:** M

## Goal

Add the `similar-images` job. It computes missing fingerprints for the selected files, compares each new fingerprint with the library's fingerprints, merges near-certain re-encodes, and records closer-but-unsure pairs as candidates for review.

## Context

- Read `tickets/01-similar-images/PLAN.md` sections 3.2, 3.3, and 3.8.
- Job framework: `server/src/services/jobManager.ts` (`JobModule { name, selection, parseOptions, createJob }`, `Job`, `JobCallbacks`). Copy the structure of `server/src/JobModules/decision.ts` (concurrency, counters, `parseSelection`, status updates, halt).
- Registration: `createServices` in `server/src/services/index.ts` (`jobManager.registerModule(...)`). The module needs the `PreviewService`; create the preview service before the job manager registers the module, or pass it in.
- Permissions: `LIBRARY_JOBS` in `server/src/routes/jobPermissions.ts`.
- Pieces from earlier tickets:
  - `services/fingerprint/phash.ts`: `phashFromPixels`, `hammingDistance`, `sameAspect`, `FINGERPRINT_ALGO`.
  - `services/fingerprint/bandIndex.ts`: `BandIndex`, `MAX_INDEX_DISTANCE`.
  - `PreviewService.canFingerprint(extension)`, `PreviewService.fingerprintPixels(source)`.
  - `db/fingerprint_operations.ts`: `getLibraryFingerprints`, `getFingerprint`, `hasCurrentFingerprint`, `upsertFingerprint`.
  - `db/merge_operations.ts`: `resolvePrimary`, `mergeFiles`, `addCandidate`, `getRejectedPairs`.
  - `DbSelectionWalker` with `resolvePrimaries: false`.
  - `findContent(db, { fileId }, [libraryId])` in `server/src/routes/content.ts`: `fullPath`, `extension`, `size`.

## Steps

1. Create `server/src/JobModules/similarImages.ts` with `SimilarImagesModule` (`name = 'similar-images'`, `selection = { directories: true, files: true, source: 'database' }`).
2. `parseOptions`: `{ libraryId: number, selection, autoMergeDistance = 2, reviewDistance = 6 }`. There is no `recheck` option; ignore an unknown `recheck` key. Integers from 0 to `MAX_INDEX_DISTANCE`; `reviewDistance >= autoMergeDistance`. Throw `ValidationError` (400) on bad input. Parse the selection with `parseSelection`.
3. At start: load `getLibraryFingerprints` into a `BandIndex` and keep the sizes in a `Map<number, { width; height }>`. Load `getRejectedPairs`.
4. Walk with `DbSelectionWalker({ resolvePrimaries: false })`. Use each `locationFileId` one time.
5. For each file, up to 4 at a time:
   1. If the file has a fingerprint with the current algo (`getFingerprint`), count `alreadyFingerprinted` and use it. Still match it (step 3): fingerprints are global, but groups are per library, so a file hashed by a run in another library has never been matched in this one. A second match adds nothing.
   2. Else, if `!canFingerprint(extension)`, count `skippedNoFingerprint`. Else `findContent`, `fingerprintPixels`, `phashFromPixels`, `upsertFingerprint`; count `fingerprinted`. A read or decode error counts `unreadable` and the job goes on.
   3. Match (synchronous, so two files never merge at the same time): `index.query(hash, reviewDistance, fileId)`. For each match, take `p = resolvePrimary(match.fileId)`; skip when `p` is the file's own primary, when the pair `(file, p)` is rejected, or when `sameAspect` fails with the size of `p`. Compute the distance to `p`'s hash (not to the match: this prevents chains). Keep the nearest primary.
   4. If the nearest distance ≤ `autoMergeDistance`: `mergeFiles(db, libraryId, [p, fileId], { distance, userId: null })`; count `merged`. Else if ≤ `reviewDistance`: `addCandidate`; count `candidatesAdded` when it returns true.
   5. Add the hash to the index.
6. Counters in the status: `filesSeen`, `fingerprinted`, `alreadyFingerprinted`, `skippedNoFingerprint`, `unreadable`, `merged`, `candidatesAdded`, plus the walker counters as in `decision.ts`.
7. Register the module in `createServices`. Add `'similar-images': () => ['can_tag_files']` to `LIBRARY_JOBS`. Do not add it to `ADMIN_ONLY_DIRECT_START`.

## Acceptance criteria

- [ ] A PNG and a JPEG (quality 90) of one picture in a library merge into one group after one run.
- [ ] A PNG and a heavily changed copy (distance between `autoMergeDistance` and `reviewDistance`) give one pending candidate and no merge.
- [ ] A second run with no new files hashes nothing and adds nothing.
- [ ] A file fingerprinted by a run in library A, with a re-encode in library B, merges in library B when the job runs there.
- [ ] A rejected pair is not merged or proposed again.
- [ ] A non-image file counts as `skippedNoFingerprint`. An unreadable image counts as `unreadable`.
- [ ] Halt stops the job as in the other modules.

## Tests

- `server/src/JobModules/similarImages.test.ts`: make images with sharp in a temp library root (see `decision.test.ts` and `libraryScan.test.ts` for how they set up a library and files). Cover the acceptance criteria and the option parser.

## Verification

- `npm test -w server -- similarImages`, then `npm run ci`.

## Out of scope

- Client UI. Running the job after a scan.
