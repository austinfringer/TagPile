# Handoff: 02 File groups

Branch: `Similar-image-detection`. The 01 log is in git history (commit 219041d and earlier). Baseline `npm run ci` passed before any change (2026-12-19).

## Phases

| Phase | Tickets      | Status      | Commit |
| ----- | ------------ | ----------- | ------ |
| A     | T02-01 to 04 | done        | (this) |
| B     | T02-05 to 09 | in progress |        |
| C     | T02-10       | todo        |        |
| D     | T02-11 to 15 | todo        |        |
| E     | T02-16, 17   | todo        |        |

## Ticket log

- T02-01 done (Sonnet). `seedFile`, `seedLocation`, plus `seedOrphanFile` (a file with no location). Old calls without metadata pass `metadata: null`. Raw SQL stays in three upgrade tests (`index`, `folder_operations`, `exemplar_operations`). 1021 server tests before and after.
- T02-02 done (Sonnet). Migration `0008_file_groups` with `disableForeignKeys`; upgrade tests from 0007 and from the old 0008. `seedOrphanFile(db, libraryId, hash, size)`. Content that reverts to an old hash makes a new file (no location holds the old hash). I added the direct `findFileByContent` test.
- T02-03 done (Sonnet). `getShownLocations`; `FileSummary.variantCount`, `coverLocationId`. `GET /files/:fileId` locations keep the row shape (`content_hash`, `size`). Also changed `llm.ts`, `decision.ts`, `merge_operations.ts` to read location sizes. I fixed a flaky scan test: `SeedFile.lastSeen` (a seeded location had `last_seen = now`, the same millisecond as the scan start).
- T02-04 done (Sonnet). `deleteFile`, `deleteFileIfEmpty`, `copyFileData`, `moveLocation`; `relinkLocation` and `migrateFileData` gone. The scan skips copy and delete when the target is the old file. The client lost the "Previous content" row on the file page.

## Notes and deviations

- Risk until T02-09 drops `file_merges`: `file_merges.primary_file_id` has no cascade, so a save over that empties a primary that still has members fails with a foreign key error. Old group data is gone after the migration, so only groups made after it can hit this.
