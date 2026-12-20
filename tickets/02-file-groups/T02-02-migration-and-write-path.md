# T02-02: Migration `0008_file_groups` and the write path

- **Sub-plan:** 02 File groups
- **Depends on:** T02-01
- **Size:** M

## Goal

Give each file one library, and put the content hash, size, and pHash columns on the location. The scan links a new path only to a file in the same library. Old readers still work, because `files.file_hash` and `files.size` stay for one phase as legacy columns.

## Context

- Read `tickets/02-file-groups/PLAN.md` sections 3.2 and 3.3.
- `server/src/db/migrations.ts`: the list ends with `0008_similar_images` (branch only, never released). It creates `image_fingerprints`, `file_merges`, and `similar_candidates`. Replace this entry. Do not change `0001` to `0007`.
- `server/src/db/index.ts`: `runMigrations` runs each migration's `sql` in `db.transaction`. `PRAGMA foreign_keys = OFF` has no effect inside a transaction. With foreign keys on, `DROP TABLE files` deletes the rows first and the cascade deletes all tag rows.
- Tables with a `file_id` (from `0001`, `0003`, `0006`): `locations`, `file_tag_relationships` (`file_id`, `tag_id`), `file_tag_values` (`file_id`, `tag_id`), `file_tag_value_tag` (`file_id`, `ref_tag_id`), `folder_previews` (`library_id`, `path`, `file_id`), `tag_exemplars` (`tag_id`, `file_id`). Check `migrations.ts` for others before you write the SQL.
- `server/src/db/file_operations.ts`: `createFile(db, fileHash, size)`, `createLocation(db, path, libraryId, fileId, metadata?)`, `getFileByHash`, `LocationRecord`, `fileRecord`.
- `server/src/JobModules/libraryScan.ts`: `scanFile` looks up `getFileByHash` (global) for a new path and for a changed path.
- `server/src/test/helpers.ts`: `seedFile`, `seedLocation` (T02-01). `namesFrom(first)` lists migration names for upgrade tests.

## Steps

1. In `db/index.ts`, add `disableForeignKeys?: boolean` to `Migration` (it is in `migrations.ts`). For such a migration, `runMigrations` runs `PRAGMA foreign_keys = OFF` before the transaction. Inside the transaction, after the SQL, it runs `PRAGMA foreign_key_check`; if it returns a row, it throws (the transaction rolls back). After the transaction (also on error), it runs `PRAGMA foreign_keys = ON`.
2. Replace `0008_similar_images` with `0008_file_groups` (`disableForeignKeys: true`). The SQL:
   1. `DROP TABLE IF EXISTS` for `image_fingerprints`, `file_merges`, `similar_candidates` (a database can have them from the old `0008`).
   2. Make a temporary table `file_split (old_id, library_id, new_id)` from `SELECT DISTINCT file_id, library_id FROM locations`. The lowest `library_id` of each `old_id` keeps `new_id = old_id`. The others get new ids above `MAX(files.file_id)` (use `ROW_NUMBER() OVER (ORDER BY old_id, library_id)`).
   3. Create `files_new (file_id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries (library_id) ON DELETE CASCADE, cover_location_id INTEGER REFERENCES locations (location_id) ON DELETE SET NULL, file_hash TEXT NOT NULL, size INTEGER NOT NULL)`. `file_hash` is not unique. Fill it from `file_split` joined to `files`. Files with no location are not copied.
   4. Create `locations_new` with the columns of `locations` plus `content_hash TEXT NOT NULL`, `size INTEGER NOT NULL`, `phash_algo INTEGER`, `phash_hi INTEGER`, `phash_lo INTEGER`, `width INTEGER`, `height INTEGER`. Keep `previous_file_id` (legacy, set it to NULL). Copy each row with `file_id` = the `new_id` of `(file_id, library_id)`, and the hash and size of the old file.
   5. Move the tag rows: in `file_tag_relationships`, `file_tag_values`, `file_tag_value_tag`, and `tag_exemplars`, set `file_id` to the `new_id` of `(file_id, tags.library_id)` through the row's tag. Delete rows whose file has no location in the tag's library. In `folder_previews`, use its own `library_id`.
   6. Drop `files` and `locations`; rename the new tables. Create the indexes again: `idx_locations_file_id`, `idx_locations_folder`, `idx_locations_library_file` (from `0001` and `0004`), plus `idx_files_library ON files (library_id)` and `idx_locations_content ON locations (library_id, content_hash)`.
   7. Recompute `tags.file_count` from `file_tag_relationships`.
   8. Create `image_fingerprints`, `file_merges`, and `similar_candidates` again, as in the old `0008` (empty). The old merge code and the old job still use them until T02-06 and T02-09.
3. In `file_operations.ts`:
   - `createFile(db, libraryId, fileHash, size)`: insert into `files (library_id, file_hash, size)`.
   - `createLocation(db, path, libraryId, fileId, content: { hash: string; size: number }, metadata?)`: also write `content_hash` and `size`.
   - Add `findFileByContent(db, libraryId, contentHash): number | null`: the `file_id` of a location in the library with that hash.
   - Add `content_hash`, `size`, `phash_algo`, `phash_hi`, `phash_lo`, `width`, `height` to `LocationRecord`. Add `library_id` and `cover_location_id` to `fileRecord`.
   - Remove `getFileByHash`.
   - In `relinkLocation`, also set `content_hash` and `size`, and clear the pHash columns.
4. In `libraryScan.ts` `scanFile`: use `findFileByContent(db, libraryId, hash)` in place of `getFileByHash` for both branches. Create files with the library id. Remove the "known content, but only in other libraries" branch: it cannot happen now. Keep the rest of the save-over branch as it is (T02-04 changes it).
5. In `test/helpers.ts`, change `seedFile` to use `findFileByContent` in the seed's library (remove the T02-01 comment). Fix each test marked `// T02-02: one file per library`: two libraries now give two file ids. Change its assertions to match, and remove the mark.
6. Fix other callers of `createFile` and `createLocation` (search the server).

## Acceptance criteria

- [ ] A fresh database has the new columns, and `files.file_hash` is not unique.
- [ ] Upgrade from `0007`: a file with locations in libraries 1 and 2 becomes two files. Each keeps the tags and exemplars of its own library. `tags.file_count` is correct. Values and `file_tag_value_tag` rows follow their tag.
- [ ] Upgrade from a database with the old `0008_similar_images` applied also works.
- [ ] A migration with `disableForeignKeys` that leaves a broken reference fails and rolls back.
- [ ] Scanning the same bytes in two libraries makes two files.
- [ ] `npm run ci` passes.

## Tests

- `server/src/db/index.test.ts`:
  - The `disableForeignKeys` runner cases (success; `foreign_key_check` failure rolls back; foreign keys are on afterward).
  - Upgrade from `0007` with seeded data (a shared file, tags, a value with a tag reference, an exemplar, a folder preview). Use `namesFrom`.
- `server/src/db/file_operations.test.ts`: `findFileByContent`.
- `server/src/JobModules/libraryScan.test.ts`: same bytes in two libraries give two files.

## Verification

- `npm test -w server -- index file_operations libraryScan`, then `npm run ci`.

## Out of scope

- Readers of `files.file_hash` and `files.size` (T02-03).
- The save-over rules and file deletion (T02-04).
- Dropping the legacy columns (T02-09).
