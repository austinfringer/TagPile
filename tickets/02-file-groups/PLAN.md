# 02 File groups

## 1. Goal

Make a **file** a per-library group of **locations** that owns the tags. A location is one file on disk: a path, its content hash, its size, and its perceptual hash (pHash). Two locations with the same content hash in one library always belong to the same file. The similar-images job puts near matches into one file. This replaces `file_merges`, the primary, and every "resolve the primary" step from sub-plan 01.

The UI keeps its features: the job, the review list, rapid review, the tile badges, the "Similar files" section, and the viewer strip. Their data source changes.

**Not in scope:** a workspace picker. The user wants, later, a mode where the user picks one library and nothing crosses the library boundary. This plan moves in that direction (files belong to one library) but adds no UI for it. Also not in scope: bursts, time or EXIF signals, "link-only" relationships.

## 2. Dependencies

Sub-plan 01 is implemented on branch `Similar-image-detection` (commits `2a49a1a` to `780ea01`, not pushed). Migration `0008_similar_images` exists on this branch only; `main` ends at `0007_llm_job_type`. There are no real users, so this plan replaces `0008` and discards old group data.

Interfaces from sub-plan 01 that this plan keeps:

- `server/src/services/fingerprint/phash.ts`: `FINGERPRINT_ALGO`, `phashFromPixels`, `hammingDistance`, `sameAspect`, `PHash` (`{ hi, lo }`).
- `server/src/services/fingerprint/bandIndex.ts`: `BandIndex` (`add(id, hash)`, `get(id)`, `query(hash, maxDistance, excludeId)`), `MAX_INDEX_DISTANCE = 7`.
- `server/src/services/previewService.ts`: `canFingerprint(extension)`, `fingerprintPixels(source)`.
- `server/src/JobModules/similarImages.ts`: options parser (`libraryId`, `selection`, `autoMerge`, `autoMergeDistance`, `reviewDistance`), counters, status.
- Client: `lib/jobs/similarImages/` (options form, details, `RapidReview.svelte`), `FileTile.svelte`, `FileDetailPage.svelte`, `SlideshowViewer.svelte`.

Interfaces from sub-plan 01 that this plan removes: `server/src/db/merge_operations.ts` (all of it), `server/src/db/fingerprint_operations.ts`, `primaryIds` (`routes/util.ts`), `DbSelectionEntry.locationFileId`, the `resolvePrimaries` walker option, `Ctx.merged` and `CompiledSearch.merged`, `FileSummary.memberCount`, `FileEntry.primaryFileId`, the `group` field of `GET /files/:fileId`, the tables `file_merges` and `image_fingerprints`, and `locations.previous_file_id`.

## 3. Design

### 3.1 Terms

- **File**: a row in `files`. It belongs to one library. It owns the tags, values, and exemplars. It has one or more locations.
- **Location**: a row in `locations`: one path in the library, with the content hash and size of the bytes at that path, and the pHash of those bytes.
- **Cluster**: the locations of one file that have the same content hash (byte-identical copies).
- **Variant count**: the number of clusters of a file. A file with a variant count above 1 holds near matches.
- **Cover location**: the location that shows the file in search, tiles, and the viewer. It replaces the primary of sub-plan 01. The shown location (3.4) is the cover when it is present.

### 3.2 Invariants

1. `files.library_id` = `locations.library_id` for every location of the file.
2. In one library, all locations with the same `content_hash` have the same `file_id`.
3. A file with no locations does not exist. The code deletes it in the same transaction that removes its last location.
4. Nothing crosses a library: the scan never links a path to a file of another library, and the job never matches across libraries.

### 3.3 Data model

Migration `0008_file_groups` replaces `0008_similar_images` (T02-02). It keeps three legacy items for one phase so that each ticket stays green: `files.file_hash` (not unique), `files.size`, and `locations.previous_file_id`. Migration `0009_drop_legacy` (T02-09) removes them and the tables `file_merges` and `image_fingerprints`.

Final shape after `0009`:

```sql
CREATE TABLE files (
  file_id INTEGER PRIMARY KEY,
  library_id INTEGER NOT NULL REFERENCES libraries (library_id) ON DELETE CASCADE,
  cover_location_id INTEGER REFERENCES locations (location_id) ON DELETE SET NULL
);
CREATE INDEX idx_files_library ON files (library_id);

CREATE TABLE locations (
  location_id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES files (file_id) ON DELETE CASCADE,
  library_id INTEGER NOT NULL REFERENCES libraries (library_id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  size INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  missing BOOLEAN NOT NULL DEFAULT 0,
  extension TEXT, type TEXT, created_at INTEGER, modified_at INTEGER,
  phash_algo INTEGER, phash_hi INTEGER, phash_lo INTEGER, width INTEGER, height INTEGER,
  UNIQUE (library_id, path)
);
-- plus idx_locations_file_id, idx_locations_folder, idx_locations_library_file (as today)
CREATE INDEX idx_locations_content ON locations (library_id, content_hash);

-- similar_candidates: unchanged from 0008_similar_images (file_a < file_b, pending | rejected).
```

The pHash columns are NULL until the similar-images job computes them. `phash_hi` and `phash_lo` are unsigned 32-bit halves (better-sqlite3 loses precision above 2^53). `width` and `height` are the oriented pixel size for the aspect gate.

**Migration runner.** A table rebuild must run with foreign keys off: with them on, `DROP TABLE files` deletes the rows first and the cascade deletes every tag. `PRAGMA foreign_keys` has no effect inside a transaction. T02-02 adds `disableForeignKeys?: boolean` to `Migration`. The runner turns foreign keys off before the transaction, runs `PRAGMA foreign_key_check` before the commit (any row is an error), and turns them on again after.

### 3.4 Core rules

- **Shown location** of a file: the cover if it is not missing; else the first location that is not missing, by path; else the first location by path. `FileSummary` fields (`name`, `path`, `type`, `extension`, `size`), `findContent({ fileId })`, and previews by file id use it.
- **Scan, new path** (`libraryScan.scanFile`): find a location in the library with the same `content_hash`. If one exists, add the location to its file (count it as a duplicate, as today). Else create a file in the library.
- **Scan, known path, same hash**: update `last_seen` only.
- **Scan, known path, new hash** (save over): the location leaves its old file. It joins the file of a location in the library with the new hash, or a new file. Copy the old file's tags, values, and exemplars to that file. If the old file has no locations left, delete it. The location keeps its `location_id`; clear its pHash columns. This keeps the rule of sub-plan 01: new bytes are a new file, and the similar-images job can merge them back later.
- **Move**: a moved file is a new path whose hash matches the old (now missing) location, so it joins the same file. No special code.
- **Delete a file** (`deleteFile`): decrease `tags.file_count` for each tag instance of the file, then delete the row. The cascade removes tags, values, exemplars, candidates, and folder previews.
- **Merge** (`mergeFiles`): choose the survivor; copy the tags, values, and exemplars of each other file to it (the `copyLibraryFileData` logic from sub-plan 01); move their locations; move their candidate rows; delete them; set the cover if one was given.
- **Survivor**: the file that holds `coverLocationId` when given; else the file with the most tag instances; on a tie, the lowest `file_id`.
- **Detach** (`detachLocation`): the cluster of the location (same file, same content hash) moves to a new file with a copy of the tags. Record a `rejected` candidate between the new file and the old file. A cluster that is the whole file cannot detach (400).
- **Set cover**: `files.cover_location_id = locationId`; the location must belong to the file.
- **Candidates** are pairs of files. Merge moves the loser's rows to the survivor. When the survivor already has a row for the same pair, keep `rejected` over `pending`. Drop a row that would pair the survivor with itself.

### 3.5 Visibility and search

- A file is visible when `files.library_id` is one of the user's libraries. `visibleFilesClause(alias, libraryIds)` becomes `alias.library_id IN (...)`.
- `search`: the base condition is `files.library_id = ?`. No merge branch. The count with no terms is `SELECT COUNT(*) FROM files WHERE library_id = ?`.
- Location metadata terms (`type`, `extension`, `created_at`, `modified_at`, and now `size`) match when any location of the file matches: `EXISTS (SELECT 1 FROM locations l WHERE l.file_id = files.file_id AND <predicate>)`.
- `sort:size` orders by `(SELECT MAX(sl.size) FROM locations sl WHERE sl.file_id = files.file_id)`.
- Folder view: one entry for each location, as today. A location passes the `q` filter when its file passes. Folder sizes add `l.size`.

### 3.6 Jobs on database records

- `DbSelectionWalker` gives each file one time (default), or each present location (`eachLocation`). No primary lookup. `DbSelectionEntry` is `{ source: 'file', path, fileId, locationId }`.
- The llm and decision jobs read the image through `findContent(db, { fileId }, [libraryId])`, which now returns the shown location first. They tag the file one time.
- json-import keeps `eachLocation: true`: each sidecar JSON tags the file of its location.
- similar-images uses `eachLocation: true` and works on locations (3.7).

### 3.7 The similar-images job

- For each present location in the selection: use its stored pHash when `phash_algo = FINGERPRINT_ALGO`. Else copy the pHash from another location in the library with the same content hash. Else compute it from the location's bytes and store it on every location in the library with that content hash.
- The band index holds one location id for each content hash. The job builds it at start from the stored pHashes of the library, and adds each new pHash.
- Match: for each index hit, read the hit's current `file_id` (merges change it during the run). Skip the location's own file. Check the candidate row of the two files (`pending`, `rejected`, or none: one lookup, no group members). Apply the aspect gate and the exact distance. Keep the best.
- With `autoMerge` and a best distance up to `autoMergeDistance`: `mergeFiles`. Else, when no pending row exists: add a candidate.

### 3.8 API changes (library-scoped, under `/api/libraries/:libraryId`)

| Method and path                                 | Body                                                        | Reply                                                                 | Capability      |
| ----------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------- | --------------- |
| `POST /merges`                                  | `{ fileIds: number[] (2 to 50), coverLocationId?: number }` | 200 `{ fileId }`                                                      | `can_tag_files` |
| `PUT /files/:fileId/cover`                      | `{ locationId: number }`                                    | 204                                                                   | `can_tag_files` |
| `POST /locations/:locationId/detach`            | none                                                        | 200 `{ fileId }` (the new file)                                       | `can_tag_files` |
| `GET /similar-candidates`                       | query `limit`, `offset`                                     | 200 `{ total, candidates: { fileA, fileB, distance }[] }` (summaries) | `can_read`      |
| `POST /similar-candidates/:fileA/:fileB/merge`  | `{ coverLocationId?: number }`                              | 200 `{ fileId }`                                                      | `can_tag_files` |
| `POST /similar-candidates/:fileA/:fileB/reject` | none                                                        | 204                                                                   | `can_tag_files` |

Removed: `PUT /merges/:fileId/primary`, `DELETE /merges/:fileId`.

`GET /files/:fileId` replies `{ file, locations, instances, tags }`. `file` is the `FileSummary` (3.9). Each location adds `contentHash`, `size`, `width`, `height`, and `isCover`. The `group` and `hash` fields go.

Global routes (T02-10):

- `GET /api/locations/:locationId/content`: the bytes of one location (same conversion rules as `/api/files/:id/content`).
- `GET /api/previews/locations/:locationId`: the thumbnail of one location (204 when none).
- Visibility: the location's `library_id` must be one of the user's libraries, else 404.
- Caching: a file id no longer names fixed bytes (the cover can change). Content replies use `Cache-Control: private, no-cache` with an `ETag` of the content hash. Preview asset URLs add `?v=<first 12 characters of the content hash>`.

### 3.9 Read types

```ts
// server/src/db/file_operations.ts
export type FileSummary = {
  fileId: number;
  name: string;
  path: string;
  type: string | null;
  extension: string | null;
  size: number;
  missing: boolean; // every location is missing
  locationCount: number;
  variantCount: number; // distinct content hashes
  coverLocationId: number; // the shown location (3.4)
};
// server/src/db/folder_operations.ts: FileEntry gets locationId and variantCount; primaryFileId goes.
```

### 3.10 Client

- `api.ts`: types and functions follow 3.8 and 3.9. `mergeCandidate(libraryId, fileA, fileB, coverLocationId?, fetchFn)`, `mergeFiles(libraryId, fileIds, coverLocationId?)`, `setCover(libraryId, fileId, locationId)`, `detachLocation(libraryId, locationId)`, `locationContentUrl(locationId)`, `locationPreviewUrl(locationId)`.
- `FileTile`: `×N` badge when `variantCount > 1` (N = variant count) in grids of files. In the folder view, a `≈` badge on a location whose file has `variantCount > 1`. Selection uses `fileId` (no primary mapping).
- File page: "Similar files" becomes "Locations": one row for each cluster, with the location thumbnail, every path of the cluster, the size, and the pixel size. The cover cluster is marked. Actions: Make cover (on a cluster: set the cover to its first present location) and Detach (on a cluster that is not the whole file).
- Viewer: opened from the folder view, the slide shows the bytes of its own location (`locationContentUrl`). The strip shows one thumbnail for each cluster when `variantCount > 1`; a click shows that location.
- Rapid review: ← and → send the `coverLocationId` of the chosen side (`file.coverLocationId` from the summary). When a side has two byte-identical locations, either is correct; the summary picks one.

## 4. Risks and open questions

- **Size of the change.** Many test files seed files with `createFile(db, hash, size)` and `createLocation(...)`. T02-01 moves them to two test helpers first, so later tickets change the helpers, not 80 call sites.
- **Migration.** The rebuild drops old group data and old fingerprints (no real users). An acceptance database that ran the old `0008_similar_images` keeps that name in `_migrations`; the new migration starts with `DROP TABLE IF EXISTS` for the old tables. Test the migration on a database with data from `0001` to `0007`, including one file with locations in two libraries.
- **Cover in the folder view.** Folder tiles and folder previews use the file id, so a location tile shows the cover's thumbnail, not its own. The pictures are near matches, so this is acceptable. The viewer shows the location's own bytes.
- **Rejections and file ids.** A save over deletes the old file when it has no other locations, and its candidate rows go with it. The job can propose the new file again. This is acceptable.
- **Tag counts.** `tags.file_count` counts files, so a group counts once. This is better than sub-plan 01 needed.

## 5. Ticket list

| Ticket | Title                                                      | Depends on | Size | Phase |
| ------ | ---------------------------------------------------------- | ---------- | ---- | ----- |
| T02-01 | Test seed helpers                                          | none       | M    | A     |
| T02-02 | Migration `0008_file_groups` and the write path            | 01         | M    | A     |
| T02-03 | Readers use location hash and size; per-library visibility | 02         | M    | A     |
| T02-04 | Scan: save over and empty files                            | 03         | M    | A     |
| T02-05 | Group operations                                           | 04         | M    | B     |
| T02-06 | The similar-images job on locations                        | 05         | M    | B     |
| T02-07 | Group routes and the file read                             | 05         | M    | B     |
| T02-08 | Remove primary resolution                                  | 06, 07     | M    | B     |
| T02-09 | Remove the merge module; migration `0009_drop_legacy`      | 08         | M    | B     |
| T02-10 | Location content and preview routes                        | 09         | M    | C     |
| T02-11 | Client API                                                 | 09, 10     | S    | D     |
| T02-12 | Tile and folder badges                                     | 11         | S    | D     |
| T02-13 | File page: locations by cluster                            | 11         | M    | D     |
| T02-14 | Viewer: location content and strip                         | 11         | M    | D     |
| T02-15 | Rapid review and review list                               | 11         | S    | D     |
| T02-16 | E2E: merge, save over, move                                | 12–15      | M    | E     |
| T02-17 | Docs                                                       | 16         | S    | E     |

Commit after each phase.

## 6. AGENTS.md update

T02-17 replaces the "Similar images" section and changes the data model lines.

Data model: replace "`files` is global and content-addressed ..." with:

- A **file** belongs to one library (`files.library_id`) and owns the tags, values, and exemplars. A **location** is one path in the library with its `content_hash`, `size`, and pHash. In one library, all locations with the same content hash have the same file. Nothing links across libraries.
- A file with no locations is deleted in the same transaction (`deleteFile` decreases `tags.file_count` first). There is no `previous_file_id`.
- Visibility: a file is visible when its `library_id` is one of the user's libraries.

Similar images:

- The `similar-images` job (`JobModules/similarImages.ts`, client `lib/jobs/similarImages/`) finds re-encodes and re-uploads with a 64-bit pHash (`services/fingerprint/`). It stores the pHash on the location (`phash_hi`, `phash_lo`, unsigned 32-bit) and reuses it for each location with the same content hash.
- A group is a file with more than one cluster (distinct content hash). Merge, detach, and set cover are in `db/group_operations.ts`. Merge copies the data to the survivor and deletes the others; detach moves a cluster to a new file with a copy of the tags and records a `rejected` candidate.
- The shown location (cover, else first present by path) gives a file its name, path, size, content, and preview. Location content and previews have their own routes.
- Jobs on database records take each file one time and read the shown location.
