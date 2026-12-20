# T02-08: Remove primary resolution

- **Sub-plan:** 02 File groups
- **Depends on:** T02-06, T02-07
- **Size:** M

## Goal

Remove every "resolve the primary" step: the write routes, search, folders, tag counts, and the database selection walker. A file id is now always the owner of its tags.

## Context

- `grep -rn "resolvePrimary\|resolvePrimaries\|primaryIds\|libraryHasMerges\|file_merges\|getMemberCounts\|merged" server/src --include=*.ts` lists the places. They include:
  - `server/src/routes/util.ts`: `primaryIds`.
  - `server/src/routes/libraryFiles.ts`, `librarySelection.ts`, `libraryTags.ts`, `libraryFolders.ts`: write routes call `resolvePrimary` or `primaryIds` after the visibility check (tags, values, `/files/batch`, `/selection/batch`, exemplars, folder previews).
  - `server/src/db/search_operations.ts`: `Ctx.merged`, `CompiledSearch.merged`, the `file_merges` branch in `locationCondition`, the `NOT IN (SELECT file_id FROM file_merges ...)` in `search`, and `tagCountsForFiles`.
  - `server/src/db/folder_operations.ts`: `scopeOf` has a `compiled.merged` branch; `FileEntry.primaryFileId`.
  - `server/src/db/file_operations.ts`: `FileSummary.memberCount` and `getMemberCounts`.
  - `server/src/JobModules/dbSelection.ts`: `resolvePrimaries` option, `hasMerges`, `primaries`, `DbSelectionEntry.locationFileId`.
  - `server/src/JobModules/llm.ts` and `decision.ts`: comments about members at `step.entry`.
- Keep `merge_operations.ts` itself for T02-09.

## Steps

1. Write routes: remove the `resolvePrimary` and `primaryIds` calls; use the sent id after the visibility check. Remove duplicate ids where the old code relied on `primaryIds` to do it (`[...new Set(ids)]`). Remove `primaryIds` from `routes/util.ts`.
2. `search_operations.ts`: remove `merged` from `Ctx` and `CompiledSearch`, and the merge branch in `locationCondition` and `search`. `locationCondition` keeps the `EXISTS` form. `tagCountsForFiles` reads the ids as given.
3. `folder_operations.ts` `scopeOf`: one path for a query: `JOIN files ON files.file_id = l.file_id` plus the compiled where. Remove `primaryFileId` from `FileEntry`; add `locationId: number` and `variantCount: number` (the file's distinct content hashes; compute it for the page's file ids in one query).
4. `file_operations.ts`: remove `memberCount` from `FileSummary`.
5. `dbSelection.ts`: remove `resolvePrimaries`, `hasMerges`, `primaries`, and `locationFileId`. `DbSelectionEntry` is `{ source: 'file'; path: string; fileId: number; locationId: number }`. Without `eachLocation` the walker gives each file one time; with it, every present location. Update the doc comment. `routes/librarySelection.ts` uses the same walker: check it.
6. Update callers of the entry (`similarImages.ts` may use `locationId` now, in place of the path lookup from T02-06), and the comments in `llm.ts` and `decision.ts` ("the image comes from the file's shown location").
7. Update the tests of each changed module. Remove tests that only check primary mapping.

## Acceptance criteria

- [ ] The grep in Context finds matches only in `merge_operations.ts`, its test, and `migrations.ts`.
- [ ] Tagging a file of a merged group (any file id the API returns) changes only that file.
- [ ] Search returns each file one time, with location terms matching any location.
- [ ] The folder view returns one entry for each location with `locationId` and `variantCount`.
- [ ] The llm and decision jobs process a file with two locations one time.

## Tests

- `server/src/db/search_operations.test.ts`, `db/folder_operations.test.ts`, `JobModules/dbSelection.test.ts`, `routes/libraryFiles.test.ts`, `routes/librarySelection.test.ts`, `routes/libraryTags.test.ts`, `routes/libraryFolders.test.ts`: update for the cases above.

## Verification

- `npm test -w server`, then `npm run ci`.

## Out of scope

- Deleting `merge_operations.ts` and the old tables (T02-09).
