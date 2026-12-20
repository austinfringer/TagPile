# Handoff: 02 File groups

Branch: `Similar-image-detection`. The 01 log is in git history (commit 219041d and earlier). Baseline `npm run ci` passed before any change (2026-12-19).

## Phases

| Phase | Tickets      | Status | Commit  |
| ----- | ------------ | ------ | ------- |
| A     | T02-01 to 04 | done   | 758bdcf |
| B     | T02-05 to 09 | done   | 4697592 |
| C     | T02-10       | done   | 09f7c2c |
| D     | T02-11 to 15 | done   | 298db2f |
| E     | T02-16, 17   | done   | (this)  |

## Ticket log

- T02-01 done (Sonnet). `seedFile`, `seedLocation`, plus `seedOrphanFile` (a file with no location). Old calls without metadata pass `metadata: null`. Raw SQL stays in three upgrade tests (`index`, `folder_operations`, `exemplar_operations`). 1021 server tests before and after.
- T02-02 done (Sonnet). Migration `0008_file_groups` with `disableForeignKeys`; upgrade tests from 0007 and from the old 0008. `seedOrphanFile(db, libraryId, hash, size)`. Content that reverts to an old hash makes a new file (no location holds the old hash). I added the direct `findFileByContent` test.
- T02-03 done (Sonnet). `getShownLocations`; `FileSummary.variantCount`, `coverLocationId`. `GET /files/:fileId` locations keep the row shape (`content_hash`, `size`). Also changed `llm.ts`, `decision.ts`, `merge_operations.ts` to read location sizes. I fixed a flaky scan test: `SeedFile.lastSeen` (a seeded location had `last_seen = now`, the same millisecond as the scan start).
- T02-04 done (Sonnet). `deleteFile`, `deleteFileIfEmpty`, `copyFileData`, `moveLocation`; `relinkLocation` and `migrateFileData` gone. The scan skips copy and delete when the target is the old file. The client lost the "Previous content" row on the file page.
- T02-05 done (Sonnet). `db/group_operations.ts` (12 tests). `deleteFile` first deletes `file_merges` rows of the file (removes the Phase A risk; T02-09 drops it with the table).
- T02-06 done (Sonnet). `db/location_phash.ts`; the job works on locations through `group_operations.ts`. `filesSeen` counts present locations; `filesNotInLibrary` = walker missing count. The job finds the location by path (no `locationId` on the entry until T02-08).
- T02-07 done (Sonnet). Group routes in `libraryMerges.ts` (detach there too), cover route in `libraryFiles.ts`. `MAX_MERGE_FILES` 50. `GET /files/:fileId` maps locations to camel case with `isCover`. The client breaks at runtime on `group` until T02-11.
- T02-08 done (Sonnet). No primary resolution left. `DbSelectionEntry.locationId`; `getLocationById`; `FileEntry.variantCount` from the summaries. Remaining `file_merges` uses: `deleteFile` (until T02-09), migrations, merge_operations.
- T02-09 done (Sonnet). Migration `0009_drop_legacy`; `merge_operations.ts` and `fingerprint_operations.ts` deleted; `createFile(db, libraryId)`, `seedOrphanFile(db, libraryId)`.
- T02-10 done (Sonnet). `GET /api/locations/:id/content` (in `files.ts`), `GET /api/previews/locations/:id`; `serveContent(req, res, location)`; ETag = content hash, `no-cache`; asset URLs carry `?v=`.
- T02-11 done (Sonnet). `FileDetailLocation` (camel case) for the file detail; `FileLocation` stays for `QueriedFile`. `×N` badge and the rapid review cover already done. The file page lost the Hash row and "Last seen" (the server no longer sends them).
- T02-12 done (Haiku). `FileTile` `mode`; `≈` in the folder view.
- T02-13 done (Sonnet). `lib/files/clusters.ts`; Locations by cluster with Make cover and Detach. The page now reads `canTagFiles` from `fetchLibraries()`. Rows no longer show type, extension, created, and modified dates (open question for the user).
- T02-14 done (Sonnet). Viewer prop `startLocationId`; strip "Versions of this file" from `fetchFile` + `clusterLocations`; `[` and `]` step clusters. The viewer still takes `fileIds`, so only the opened slide uses its location; other folder slides show the cover.
- T02-15 done (Haiku). Rapid review shows and preloads cover location content; help text says "cover". Review list unchanged (no keep-this-one choice).
- T02-16 done (Sonnet). `e2e/tests/similar-images.spec.ts`: merge (×2, ≈, Locations, Make cover, strip, Detach), save over, move, rapid review. Full E2E suite 11/11, run twice. No app bugs found.
- T02-17 done (Sonnet). AGENTS.md (Database, testing, Similar images, Data model, client line), README, `docs/tags.md`, `docs/TagSearchAPI.md`, CHANGELOG. Sub-plan 02 is done.

## Notes and deviations

- (Fixed in T02-05) Risk until T02-09 drops `file_merges`: `file_merges.primary_file_id` has no cascade, so a save over that empties a primary that still has members fails with a foreign key error. Old group data is gone after the migration, so only groups made after it can hit this.
- (Fixed in Phase D) Between Phase B and Phase D the client does not match the API (`group`, `memberCount`, `primaryFileId`). Unit tests mock the API, so `npm run ci` passes; the app breaks at runtime until T02-11 to T02-15.
- Open question for the user: the file page rows no longer show type, extension, created, and modified dates (T02-13).
