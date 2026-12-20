# T02-03: Readers use location hash and size; per-library visibility

- **Sub-plan:** 02 File groups
- **Depends on:** T02-02
- **Size:** M

## Goal

Stop reading `files.file_hash` and `files.size`. Read the hash and size from the location instead, and pick the location to show with the cover rule. Decide visibility from `files.library_id`.

## Context

- Read `tickets/02-file-groups/PLAN.md` sections 3.4 (shown location), 3.5, and 3.9.
- After T02-02: `files (file_id, library_id, cover_location_id, file_hash, size)`, and `locations` has `content_hash`, `size`, and pHash columns. `files.file_hash` and `files.size` are legacy; T02-09 drops them.
- Readers to change:
  - `server/src/routes/content.ts`: `findContent(db, key, libraryIds)`, key `{ fileId } | { fileHash }`, joins `files` for `f.file_hash`, orders by `location_id`.
  - `server/src/routes/previews.ts`: `visibleFile` and `POST /previews` read `file.file_hash`. `sourceLookup` calls `findContent({ fileHash })`.
  - `server/src/routes/libraryFiles.ts`: `GET /files/:fileId` returns `hash: getFileById(...)?.file_hash`.
  - `server/src/db/file_operations.ts`: `getFileSummaries` reads `files.size` and shows "the first non-missing location by path".
  - `server/src/db/search_operations.ts`: `compileMetadataSelector` `size` uses `files.size`; `compileSearch` sorts `size` by `files.size`; `search` has the base condition `EXISTS (SELECT 1 FROM locations vl ...)` and a count over `locations`.
  - `server/src/db/folder_operations.ts`: folder sizes and sorts read `files.size` (search for `size`).
  - `server/src/db/library_operations.ts`: `visibleFilesClause(fileAlias, libraryIds)` uses an `EXISTS` on `locations`.
  - `server/src/db/file_operations.ts`: `filesInLibrary` uses `locations`; `getVisibleFile`.
- Keep the merge branches of sub-plan 01 (`ctx.merged`, `file_merges`) for now. T02-08 removes them.

## Steps

1. In `file_operations.ts`, add:

   ```ts
   /** The location that shows each file (PLAN 3.4): the cover if it is not missing, else the first
    *  present location by path, else the first location by path. */
   export function getShownLocations(
     db: Db,
     fileIds: readonly number[],
   ): Map<number, LocationRecord>;
   ```

   Use it in `getFileSummaries`: `name`, `path`, `type`, `extension`, and `size` (from `location.size`) come from the shown location. Add `variantCount` (distinct `content_hash` of the file's locations in the library) and `coverLocationId` (the shown location's id) to `FileSummary`. Keep `memberCount` for now.

2. In `content.ts`, change the key to `{ fileId } | { locationId } | { contentHash }`. Read `l.content_hash`; drop the join to `files`. For `{ fileId }`, try the cover location first, then present locations by path. Keep the symbolic link and root checks unchanged.
3. In `previews.ts`, get the hash of a file from `getShownLocations` (its `content_hash`). `sourceLookup` calls `findContent({ contentHash: hash })`.
4. In `libraryFiles.ts` `GET /files/:fileId`, remove `hash`. Add `contentHash` to each returned location (the location rows now have `content_hash`; map to camel case only if the route already maps fields, else keep the row shape and document it).
5. In `search_operations.ts`:
   - The `size` term goes through `locationCondition` with `l.size <op> ?`.
   - `sort:size` orders by `(SELECT MAX(sl.size) FROM locations sl WHERE sl.file_id = files.file_id)`.
   - The base condition of `search` is `files.library_id = ?`. The count with no terms and no merges is `SELECT COUNT(*) AS total FROM files WHERE library_id = ?`.
   - Keep each subquery uncorrelated where it is now (AGENTS.md).
6. In `folder_operations.ts`, read `l.size` in place of `files.size`.
7. Visibility: `visibleFilesClause(alias, ids)` returns `${alias}.library_id IN (...)`. `filesInLibrary` reads `files.library_id`. Check callers of `fileHasLocationInLibrary` and keep them correct.
8. Search the server for other uses: `grep -rn "file_hash\|files\.size\|f\.size" server/src --include=*.ts`. Change each production use. The only allowed remaining uses are the writes in `createFile` and `relinkLocation`.

## Acceptance criteria

- [ ] No production code reads `files.file_hash` or `files.size`.
- [ ] A file whose cover is set shows the cover's path, size, content, and preview. If the cover is missing, the first present location by path shows.
- [ ] `size:>1MB` matches a file when any of its locations matches.
- [ ] A user without access to a file's library gets 404 from `/api/files/:id`, `/api/files/:id/content`, and `/api/previews/:id`.
- [ ] `FileSummary` has `variantCount` and `coverLocationId`.

## Tests

- `server/src/db/file_operations.test.ts`: `getShownLocations` (cover present, cover missing, all missing); `getFileSummaries` `variantCount`.
- `server/src/db/search_operations.test.ts`: `size` term and `sort:size` from locations.
- `server/src/routes/files.test.ts` and `routes/previews.test.ts`: the cover rule and visibility.
- `server/src/db/folder_operations.test.ts`: folder size from locations.

## Verification

- `npm test -w server -- file_operations search_operations folder_operations files previews`, then `npm run ci`.

## Out of scope

- Client changes (T02-11). The client ignores the new fields for now.
- The location content routes (T02-10).
