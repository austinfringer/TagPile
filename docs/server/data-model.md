# Data model

## Purpose

This document defines libraries, files, locations, and sets, the operations that change them, and the schema migrations. The API routes are in [api.md](api.md). Tags are in [tags.md](tags.md).

## Files

All paths are in `server/src/db/`.

| File                    | Holds                                                       |
| ----------------------- | ----------------------------------------------------------- |
| `index.ts`              | Open the database, run migrations, refresh query statistics |
| `migrations.ts`         | The schema, as an ordered list of migrations                |
| `library_operations.ts` | Libraries, roles, members, the visibility clause            |
| `file_operations.ts`    | Files, locations, copy, delete, summaries, visible reads    |
| `group_operations.ts`   | Merge, detach, cover, similar candidates                    |
| `set_operations.ts`     | Sets and the collapse of sets in lists                      |
| `location_phash.ts`     | Stored pHashes (see [similar-images.md](similar-images.md)) |
| `errors.ts`             | `NotFoundError`, `ConflictError`, `ValidationError`         |
| `types.ts`              | Rows of users, tokens, invitations, jobs, automations       |

## Concepts

- A **library** has one root directory, its own members and roles, and its own tags. Roots may not overlap: no root equals, holds, or is inside another root (`findOverlappingLibrary`). For the rules on which directories a root can be, see [auth.md](auth.md).
- A **file** belongs to one library (`files.library_id`). It holds the tags, values, and exemplars.
- A **location** is one path in the library (`UNIQUE (library_id, path)`), with `content_hash`, `size`, file metadata, and pHash. The path is relative to the library root, in the stored form (`Path.sep`).
- In one library, all locations with one content hash belong to one file. Nothing links across libraries: the same bytes in two libraries are two files.
- A **cluster** is the locations of one file with one content hash. Each distinct hash is a **variant** (`FileSummary.variantCount`).
- A **group** is a file with more than one variant (the `×N` badge).
- A **set** links different files of one library. See [Sets](#sets).
- The **cover** (`files.cover_location_id`) shows the file. The **shown location** is the cover if present, else the first present location by path, else the first location by path (`getShownLocations`). A location is **missing** when a scan did not find it.
- A **summary** (`FileSummary`) is what a file grid shows for one file. `name`, `path`, `type`, `extension`, `size`, and `coverLocationId` come from the shown location. `missing` is true only when every location is missing.

### Location metadata

`locationMetadata` derives `extension` (lowercase, no dot) and `type` from the path. `type` is `image`, `video`, `audio`, `text`, `document`, `archive`, or `other` (`TYPE_BY_EXTENSION`). `created_at` and `modified_at` come from the file system, in epoch milliseconds, and can be `NULL`.

### Tables

| Table                                                                  | Holds                                          | Described in                           |
| ---------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------- |
| `libraries`                                                            | Name and root path                             | here                                   |
| `roles`, `library_members`                                             | Roles and members                              | [auth.md](auth.md)                     |
| `files`                                                                | `library_id`, `cover_location_id`, sort keys   | here                                   |
| `locations`                                                            | Path, content hash, size, metadata, pHash      | here                                   |
| `file_sets`, `file_set_members`                                        | Sets                                           | here                                   |
| `similar_candidates`                                                   | Pairs of files that can be similar             | [similar-images.md](similar-images.md) |
| `tags`, `aliases`, `*_tag_*`, `tag_ancestors`, `tag_exemplars`         | Tag data                                       | [tags.md](tags.md)                     |
| `users`, `refresh_tokens`, `invitations`, `invitation_library_members` | Accounts                                       | [auth.md](auth.md)                     |
| `jobs`, `automations`                                                  | Job history and saved jobs                     | [jobs.md](jobs.md)                     |
| `folder_previews`                                                      | Files pinned as the preview of a folder        | [previews.md](previews.md)             |
| `meta`                                                                 | Key and value: settings and the session secret | [architecture.md](architecture.md)     |
| `_migrations`                                                          | Names of the applied migrations                | here                                   |

There is no folder table. A folder is a path prefix of locations (see [search.md](search.md)).

## Operations

Each operation below runs in one transaction.

### Scan and save over

The library scan (see [jobs.md](jobs.md)) reads each path:

- New path: it joins the file that has the same content hash in the library, else a new file.
- Known path, same hash: only `last_seen` changes.
- Known path, new hash (**save over**): `moveLocation` moves the location to the file with the new hash, or to a new file, and clears the pHash and the pixel size. When the file is different, the old file loses its cover if the cover moved, `copyFileData` copies the data from the old file, and `deleteFileIfEmpty` deletes the old file if it has no location left.

### Copy file data

`copyFileData(from, to)` is the one function that merge, detach, and save over use. The source keeps its rows. It copies:

1. Set membership.
2. Tag instances. `tags.file_count` increases only for an instance that the copy adds.
3. Values. It skips a value that the target has already. For a `tag` value, it adds the referenced instance first, because the payload has a foreign key to it.
4. Exemplars. A row of the target wins.

### Delete

A file with no locations is deleted in the same transaction. Use `deleteFile` or `deleteFileIfEmpty`: `deleteFile` decreases `tags.file_count` before the cascade removes the instances. A plain `DELETE FROM files` leaves wrong counts.

### Merge

`mergeFiles(db, libraryId, fileIds, options)` joins 2 or more files of one library into the **survivor**:

1. With `coverLocationId`, the file of that location survives, and the location becomes its cover. With `survivor: 'largest'`, the file with the largest shown location survives and keeps its cover. With neither, the file with the most tags survives. On a tie, the lowest id wins. The two options do not combine (the route rejects both).
2. For each other file: copy its data to the survivor, move its locations, move its candidate rows, and delete it.

The cover is set before the candidate rows move, so their new distance compares with the new cover. A moved candidate row gets the distance between the shown locations. It keeps the old distance when a pHash is missing. A row that would pair the survivor with itself is dropped. On a duplicate pair, `rejected` wins over `pending`.

Merge undo is in [similar-images.md](similar-images.md).

### Detach

`detachLocation` moves one cluster to a new file with a copy of the data. It clears the cover of the old file if the cover moved, and records the pair as a `rejected` candidate, so that the similar-images job does not merge it again. It refuses when the cluster is the whole file.

### Sets

A set links files that are variants of one original. Each file keeps its own tags and can be in many sets. A set differs from a group: a group is one file with many locations. Only a user makes a set (no job makes one).

- A set has 2 to 500 files (`MAX_SET_FILES`) when you create it, and a name of at most 200 characters.
- Removal can leave a set with 1 file. A set with no file left is deleted (`deleteSetIfEmpty`), by `removeFromSet`, `deleteFile`, and merge undo.
- `libraryHasSets` is true when a set has 2 or more files. Lists use it to skip grouping.

`groupBySets` collapses an ordered list into entries:

- A set becomes one entry only when 2 or more different matching files are in it. The entry is at the place of its first match, and its items keep their order. The first item is the cover.
- A file in many such sets shows in each. Other files stay plain entries.
- `collapseFileIds` groups all matches first and pages the entries after that, so `total` counts entries.

The folder view has more rules for sets (see [search.md](search.md)). The client side is in [browse.md](../client/browse.md). Merge and detach copy set membership. Merge undo restores it.

## Visibility

A file is visible when its `library_id` is one of the libraries the caller can read (`accessibleLibraryIds`).

- Read files, locations, and tags for a caller through `getVisibleFile`, `getVisibleLocations`, and `getVisibleTags`, or filter with `visibleFilesClause`. An empty list of libraries matches nothing.
- Filter tags by `tags.library_id`.
- Never return raw tag or file rows from a route.

## Sort keys

`files` holds `sort_size` (the largest size of its locations), `sort_created_at`, and `sort_modified_at` (the earliest times). They are copies, so that `sort:` can use an index. The triggers `locations_sort_keys_*` set them after each change of `locations`. Do not write them in code. They stay in the server: a read of `files` for the API names its columns.

A migration that rebuilds `locations` drops these triggers. It must create them again.

## Database and migrations

`openDatabase` sets `journal_mode = WAL` and `foreign_keys = ON`.

`optimizeDatabase` runs `PRAGMA optimize`. Without statistics SQLite can pick a slow index for search. Keep the calls after open (with `allTables: true`, one time, for tables the connection has not read), before close, and after each job.

SQLite limits the number of bound parameters. Split long id lists (`ID_CHUNK` in `file_operations.ts`), or pass one JSON array to `json_each`.

`runMigrations` applies each migration that is not in `_migrations`, in list order, each in one transaction.

Rules:

- A schema change is a new entry appended to `migrations.ts`.
- Never edit, reorder, or remove a released migration. This includes the comments inside its SQL. `0001_init` to `0004_location_indexes` shipped in v0.2.0. Later entries freeze when they ship.
- A migration that rebuilds a table must set `disableForeignKeys`. With foreign keys on, `DROP TABLE` cascades and deletes data. The pragma has no effect inside a transaction, so the runner changes it around the transaction and runs `PRAGMA foreign_key_check` before the commit. With foreign keys off, delete dependent rows by hand.

History that the SQL does not make obvious:

- `0008_file_groups` splits each file that had locations in several libraries into one file for each library. The lowest library id keeps the old file id. Tag data follows the library of its tag. It removes the tables of an earlier `0008` that never shipped, and creates the legacy columns and tables that `0009_drop_legacy` removes.

## How to extend

- New table or column: append a migration. Add a delete rule (`ON DELETE`) for each foreign key.
- New data that belongs to a file: add it to `copyFileData`, to the merge undo snapshot (`merge_undo.ts`), and to the delete path.
- New read of files or tags: use the visibility functions above.

## Tests

`*_operations.test.ts` next to each file, and `index.test.ts` for the runner and upgrades. Use `createTestDb`, `seedFile`, `seedLocation`, and `seedOrphanFile` (`server/src/test/helpers.ts`), not raw SQL. Test an upgrade on a database with data from the earlier migrations, not only an empty one. Get migration names with `namesFrom(first)`, not by hand.
