# T01-06: Resolve primary and move library file data

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-01
- **Size:** M

## Goal

Add the base functions of file groups: find the primary of a file, and move or copy all the data of one library (tags, values, exemplars) from one file to another with correct tag counts.

## Context

- Read `tickets/01-similar-images/PLAN.md` sections 3.1, 3.4, and 3.5.
- `file_merges (library_id, file_id, primary_file_id, distance, merged_by, merged_at)`, PK `(library_id, file_id)`. One row for each member. A file with no row is its own primary.
- Tag data of a file (see `server/src/db/migrations.ts`, `0001_init` and `0006_tag_exemplars`):
  - `file_tag_relationships (file_id, tag_id)`: the instance. `tags.file_count` counts the instances of a tag and must stay correct (see `tagFile` and `untagFile` in `server/src/db/tagging_operations.ts`).
  - `file_tag_values (value_id, file_id, tag_id, kind)` with one payload row in `file_tag_value_text (text_value)`, `file_tag_value_number (num_value)`, `file_tag_value_anchor (t_start, t_end, rx, ry, rw, rh)`, or `file_tag_value_tag (file_id, ref_tag_id)`. The `tag` payload has a foreign key to the instance `(file_id, ref_tag_id)`, so that instance must exist on the target first. The values cascade when the instance goes.
  - `tag_exemplars (tag_id, file_id, polarity, description, position, created_by, created_at, updated_at)`, PK `(tag_id, file_id)`.
- Only tags with `tags.library_id = libraryId` move. Tags of other libraries stay on the file.
- `migrateFileData` in `server/src/db/file_operations.ts` is a copy of the same kind. Reuse its approach.
- `server/src/db/errors.ts`: `NotFoundError`, `ValidationError`.

## Steps

1. Create `server/src/db/merge_operations.ts` with:

   ```ts
   export function resolvePrimary(db: Db, libraryId: number, fileId: number): number;
   /** Each id to its primary. Ids that are not members map to themselves. */
   export function resolvePrimaries(
     db: Db,
     libraryId: number,
     fileIds: readonly number[],
   ): Map<number, number>;
   export function libraryHasMerges(db: Db, libraryId: number): boolean;
   export function moveLibraryFileData(
     db: Db,
     libraryId: number,
     fromFileId: number,
     toFileId: number,
   ): void;
   export function copyLibraryFileData(
     db: Db,
     libraryId: number,
     fromFileId: number,
     toFileId: number,
   ): void;
   ```

2. `resolvePrimaries` reads in chunks of 500 ids. `inClause` in `server/src/db/library_operations.ts` is not exported: export it and reuse it.
3. `libraryHasMerges`: `SELECT 1 FROM file_merges WHERE library_id = ? LIMIT 1`.
4. `copyLibraryFileData(from, to)` in one transaction:
   1. For each instance on `from` of a tag of the library: `INSERT OR IGNORE` it on `to`; when a row was added, add 1 to `tags.file_count`.
   2. For each value on `from` of a tag of the library: skip it when `to` has a value with the same `tag_id`, `kind`, and payload (text equal; number equal; all six anchor columns equal with `IS`; same `ref_tag_id`). Else insert a new `file_tag_values` row for `to` and the payload row (for `tag`, `file_id = to`).
   3. For each exemplar on `from` of a tag of the library: `INSERT OR IGNORE` it for `to` (an existing row of `to` wins).
5. `moveLibraryFileData(from, to)` in one transaction: `copyLibraryFileData(from, to)`, then delete the exemplars of `from` for the library's tags, then delete the instances of `from` for the library's tags and subtract 1 from `file_count` for each deleted instance.
6. Both functions throw `ValidationError` when `from === to`.

## Acceptance criteria

- [ ] After a move, `from` has no instance, value, or exemplar of the library's tags, and `to` has the union.
- [ ] Tags of another library on `from` do not change.
- [ ] `tags.file_count` equals `SELECT COUNT(*) FROM file_tag_relationships WHERE tag_id = ?` for every tag after a move and after a copy.
- [ ] An equal value on both files appears one time on `to`. A `tag` kind value moves with its referenced instance.
- [ ] An exemplar of the same tag on both files keeps the row of `to`.
- [ ] `resolvePrimary` returns the primary for a member and the id itself otherwise.

## Tests

- `server/src/db/merge_operations.test.ts` with `createTestDb()`: build two libraries, tags in each, two files with locations in both, and the data of each kind (use the functions of `tagging_operations.ts` and `exemplar_operations.ts`). Cover the acceptance criteria, including a check of every `file_count`.

## Verification

- `npm test -w server -- merge_operations`, then `npm run ci`.

## Out of scope

- `mergeFiles`, `setPrimary`, `detachFile` (T01-07). Routes.
