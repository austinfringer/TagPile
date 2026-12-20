# T02-04: Scan: save over and empty files

- **Sub-plan:** 02 File groups
- **Depends on:** T02-03
- **Size:** M

## Goal

When the bytes at a known path change, move the location to the right file, copy the tags, and delete the old file if it has no locations left. Remove `previous_file_id` from all logic.

## Context

- Read `tickets/02-file-groups/PLAN.md` sections 3.2 and 3.4 (scan rules, delete a file).
- `server/src/JobModules/libraryScan.ts` `scanFile(path, stat, fileHash, size)`: for a known path with a new hash it now calls `relinkLocation` (sets `previous_file_id`) and `migrateFileData(old, new, libraryId)`.
- `server/src/db/file_operations.ts`:
  - `migrateFileData(db, oldFileId, newFileId, libraryId)` copies tags and exemplars (not values) and reads from `resolvePrimary(oldFileId)`.
  - `relinkLocation(db, locationId, newFileId)`.
- `server/src/db/merge_operations.ts`: `copyLibraryFileData(db, libraryId, fromId, toId)` copies tags, values, and exemplars without duplicates and keeps `tags.file_count` right. Read it.
- `server/src/db/library_operations.ts` `deleteOrphanFiles(db)`: it keeps files referenced by `previous_file_id`, calls `promoteForDeletion`, and fixes `file_count` before the delete. Only `deleteLibrary` calls it.
- The cascade from `files` deletes tag rows without changing `tags.file_count`. Every delete of a file must decrease the counts first.

## Steps

1. In `file_operations.ts`, add:

   ```ts
   /** Deletes a file and its data. Decreases tags.file_count for each tag instance first. */
   export function deleteFile(db: Db, fileId: number): void;

   /** Deletes the file when it has no locations. Returns true when it deleted it. */
   export function deleteFileIfEmpty(db: Db, fileId: number): boolean;
   ```

2. Move `copyLibraryFileData` from `merge_operations.ts` to `file_operations.ts` as `copyFileData(db, fromFileId, toFileId)`. Both files are in one library now, so it takes no library id; it copies all tag rows, values, and exemplars of `fromFileId`. Keep the old export in `merge_operations.ts` as a one-line wrapper that calls it (T02-09 removes the wrapper).
3. Replace `relinkLocation` with:

   ```ts
   /** Points a location at another file with new content. Clears the pHash columns. */
   export function moveLocation(
     db: Db,
     locationId: number,
     toFileId: number,
     content: { hash: string; size: number },
   ): void;
   ```

   It does not touch `previous_file_id`.

4. In `scanFile`, known path, new hash:
   1. `target = findFileByContent(db, libraryId, newHash) ?? createFile(db, libraryId, newHash, size)`.
   2. `moveLocation(db, location_id, target, { hash, size })`.
   3. `copyFileData(db, oldFileId, target)`.
   4. `deleteFileIfEmpty(db, oldFileId)`.

   Keep the counters and events (`filesMigrated`, `migrated`). Run all of it in the existing transaction.

5. Remove `migrateFileData`. Change its tests to test the scan path or `copyFileData`.
6. Change `deleteOrphanFiles` to: delete each file with no locations through `deleteFile`. Remove the `previous_file_id` conditions and the `promoteForDeletion` call. (`deleteLibrary` deletes the library first; the cascade removes its files through `files.library_id`, so check that `tags.file_count` stays correct; the tags of that library are gone too.)
7. Remove `previous_file_id` from `LocationRecord` and from every query (`grep -rn previous_file_id server/src`). The column stays in the schema until T02-09.

## Acceptance criteria

- [ ] Save over a path whose file has one location: the location moves to a new file with the same tags, values, and exemplars; the old file is gone; `tags.file_count` does not change.
- [ ] Save over a path whose file has two locations: the old file keeps the other location and its tags; the new file has a copy.
- [ ] Save over with bytes that already exist at another path in the library: the location joins that file, which gets the old tags too (union, no duplicates).
- [ ] Move (the old path missing, the same bytes at a new path): the new path joins the old file.
- [ ] No code reads or writes `previous_file_id`.

## Tests

- `server/src/JobModules/libraryScan.test.ts`: the four scan cases above.
- `server/src/db/file_operations.test.ts`: `deleteFile` (counts), `deleteFileIfEmpty`, `copyFileData` (values, exemplars, no duplicates).
- `server/src/db/library_operations.test.ts`: `deleteOrphanFiles` and `deleteLibrary` counts.

## Verification

- `npm test -w server -- libraryScan file_operations library_operations merge_operations`, then `npm run ci`.

## Out of scope

- Group merge, detach, and cover operations (T02-05).
- Dropping the `previous_file_id` column (T02-09).
