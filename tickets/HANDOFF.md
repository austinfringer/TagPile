# Handoff: 01 Similar image detection

Branch: `Similar-image-detection`. Baseline `npm run ci` passed before any change (2026-12-19).

## Phases

| Phase | Tickets      | Status      | Commit  |
| ----- | ------------ | ----------- | ------- |
| A     | T01-01 to 05 | in progress |         |
| B     | T01-06 to 11 | todo        |         |
| C     | T01-12 to 14 | done        | 68bbedf |
| D     | T01-15 to 19 | done        | 24eea36 |
| E     | T01-20, 21   | done        | (this)  |

## Ticket log

- T01-01 done (Haiku). Migration 0008 + 4 tests in `db/index.test.ts`.
- T01-02 done (Sonnet). `services/fingerprint/phash.ts`; re-encodes at distance 0, unrelated at 28. Median over 63 AC values.
- T01-03 done (Haiku). `BandIndex`, checked against a full scan for distances 0 to 7.
- T01-04 done (Sonnet). `PreviewGenerator.fingerprintPixels`, `PreviewService.canFingerprint` and `fingerprintPixels`.
- T01-05 done (Haiku). `db/fingerprint_operations.ts`.
- T01-06 done (Sonnet). `db/merge_operations.ts` (resolve, copy, move); `inClause` exported.
- T01-07 done (Sonnet). Merge, set primary, detach, group read, member counts, candidates.
- T01-08 done (Haiku). `promoteForDeletion` (a new primary must also have a location in the library), `deleteOrphanFiles` in one transaction, `migrateFileData` reads from the primary.
- T01-09 done (Sonnet). Search hides members only when `libraryHasMerges`; location terms through `file_merges`. I changed the folder-view filter: `files` stays the file at the location, and the filter is `COALESCE(m.primary_file_id, l.file_id) IN (SELECT files.file_id FROM files WHERE ...)`, so sizes stay per location.
- T01-10 done (Sonnet). `primaryIds` in `routes/util.ts`; write routes resolve after the visibility check. `/files/batch` returns summaries of the primaries (the client ignores them).
- T01-11 done (Haiku). `DbSelectionEntry.locationFileId`, `resolvePrimaries` option.
- T01-12 done (Sonnet). `JobModules/similarImages.ts`. Deviation: candidate and rejection checks are per group pair (any rejected pair between the two groups blocks; one pending pair between them is enough), recorded as `(own primary, other primary)`. `getRejectedPairs` is not used. Null pixels count as `skippedNoFingerprint`. Extra status fields: `filesNotInLibrary`, `entriesIgnored`, the two distances.
- T01-13 done (Sonnet). `FileSummary.memberCount`, `FileEntry.primaryFileId`, file detail `group` (member gets the primary's tags).
- T01-14 done (Sonnet). `routes/libraryMerges.ts`, mounted in `app.ts`; docs section "File groups and similar images".
- T01-15 done (Haiku). Client types and six API functions; test fixtures got the new fields. In the Phase C commit.
- T01-16 done (Sonnet). `lib/jobs/similarImages/` (options, counters, review list with `FileTile` thumbnails; library from `job.options.libraryId`).
- T01-17 done (Sonnet). `FileTile` badges `×N` and `≈`; `data-file-id` is the primary; `FolderView` selects the primary and opens the member's bytes.
- T01-18 done (Sonnet). File page "Similar files (N)" with Make primary and Detach.
- T01-19 done (Haiku). Viewer strip for `memberCount > 0` and image slides only. Not done: a viewer opened on a member shows no strip (the viewer does not know the primary).
- T01-20 done (Sonnet). `e2e/tests/similar-images.spec.ts`; full E2E suite passes (8 tests). The folder view shows no tags, so the test checks the member's file page for the tag.
- T01-21 done (Haiku). AGENTS.md, README "Similar images" (with Limits), CHANGELOG, `docs/tags.md`, `docs/TagSearchAPI.md`. A job run does not repair the primary-location gap; the README names Make primary as the fix.

## Notes and deviations

- Ticket fixes before run: T01-06 (`inClause` is private; export it), T01-09 (check no-term path of `tagCountsForQuery`), T01-11 (comment wording: image from `entry.path`, tags to the primary).
- Three old upgrade tests listed every later migration by name and broke on `0008`. They now use `namesFrom(first)` from `test/helpers.ts`.
- Risk (T01-04): on a smooth gradient, a ±1 grey-level rounding difference in sharp changed 10 hash bits. Near-flat images have many DCT coefficients close to the median, so their hash is unstable. Test with real photos; consider skipping low-contrast images later.
- Plan change (T01-12, T01-16, PLAN 3.8): no `recheck` option. The job matches every selected file in each run, because fingerprints are global but groups are per library: a file hashed in library A would never be matched in library B.
- Gap (not fixed): when the content at a primary's path changes and the old file stays in another library, the primary has no location in this library, and search hides the whole group. Fix later in the library scan: promote when a primary loses its last location in a library.
