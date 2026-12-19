# T01-08: Promote on delete and content change

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-07
- **Size:** S

## Goal

Keep the tags of a group when its primary file is deleted, and when the content at a member's path changes.

## Context

- `server/src/db/library_operations.ts`: `deleteOrphanFiles(db)` deletes files with no locations. The cascade deletes their `file_tag_relationships`, so a deleted primary would delete the tags of the whole group. `file_merges.primary_file_id` has no cascade, so the delete fails with a foreign key error if a row still points at it.
- `server/src/db/file_operations.ts`: `migrateFileData(db, oldFileId, newFileId, libraryId)` copies the tags and exemplars of the library when the content at a path changes. A member holds no data, so it must read from the primary.
- `server/src/db/merge_operations.ts` (T01-06, T01-07): `resolvePrimary`, `moveLibraryFileData`, `chooseDefaultPrimary`, `copyLibraryFileData`.

## Steps

1. Add to `merge_operations.ts`:

   ```ts
   /** For each group whose primary is in doomedFileIds, makes the best member that is not doomed
    *  the primary and moves the data to it. Deletes the rows of a group with no member left. */
   export function promoteForDeletion(db: Db, doomedFileIds: readonly number[]): void;
   ```

   It works in all libraries. For each `(library_id, primary_file_id)` with a doomed primary: choose with `chooseDefaultPrimary` among the members that are not doomed; `moveLibraryFileData(old, new)`; delete the row of the new primary; point the other rows at it. If no member is left, delete the rows.

2. In `deleteOrphanFiles`, before the existing count update and delete, select the ids of the orphan files and call `promoteForDeletion` in the same transaction.
3. In `migrateFileData`, read the tags and exemplars from `resolvePrimary(db, libraryId, oldFileId)` (import it from `merge_operations.ts`). Do not add the new file to the group.

## Acceptance criteria

- [ ] When the primary loses its last location and `deleteOrphanFiles` runs, a member becomes the primary with all the tags, and `file_count` is correct.
- [ ] When all files of a group are orphans, the delete succeeds and no `file_merges` row is left.
- [ ] When the content at a member's path changes, the new file gets the group's tags.

## Tests

- `server/src/db/merge_operations.test.ts`: `promoteForDeletion` cases.
- `server/src/db/library_operations.test.ts`: `deleteOrphanFiles` with a group.
- `server/src/db/file_operations.test.ts`: `migrateFileData` from a member.

## Verification

- `npm test -w server -- operations`, then `npm run ci`.

## Out of scope

- Adding a new file to a group during the scan.
