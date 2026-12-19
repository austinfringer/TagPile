# 01 Similar image detection

## 1. Goal

Find images that are the same picture with different bytes: re-encodes, re-exports to another format, resized copies, and re-uploads. A new optional job, `similar-images`, computes a perceptual hash for each image and finds near matches. In one library, matched files merge into a **group**. One file of the group is the **primary**. It holds all the tags, values, and exemplars of the library, so every file of the group shares them. The group shows as one file in search results, and the file page lists the other files and their locations.

If nobody runs the job, nothing changes: no UI change and no change to the query plans.

**Not in scope:** burst photos and "similar but different" pictures (the user dropped this on 2026-12-19), CLIP or other embeddings, rotated or mirrored copies, large crops, and video. Do not add time or EXIF signals or a "link-only" relationship.

## 2. Dependencies

The merged code on `Tag-Improvements` (migrations up to `0007_llm_job_type`). No other sub-plan.

Existing interfaces that this plan uses:

- `server/src/db/migrations.ts`: append-only migration list.
- `server/src/services/previews/types.ts`: `PreviewGenerator`, `PreviewSource`.
- `server/src/services/previews/image.ts`: `ImagePreviews`, `IMAGE_EXTENSIONS`, `MAX_IMAGE_SOURCE_BYTES`.
- `server/src/services/previewService.ts`: `PreviewService` (holds the generators in `private generators: Map<string, PreviewGenerator>`, keyed by extension).
- `server/src/routes/content.ts`: `findContent(db, { fileId }, [libraryId])` gives `fullPath`, `extension`, and `size` of a readable location.
- `server/src/JobModules/dbSelection.ts`: `DbSelectionWalker`, `DbSelectionEntry`.
- `server/src/services/jobManager.ts`: `JobModule`, `registerModule`.
- `server/src/routes/jobPermissions.ts`: `LIBRARY_JOBS`.
- `server/src/db/tagging_operations.ts`: `tagFile`, `untagFile`, `tags.file_count` upkeep.
- `server/src/db/file_operations.ts`: `migrateFileData`, `getFileSummaries`, `FileSummary`.
- `server/src/db/library_operations.ts`: `deleteOrphanFiles`.
- `server/src/db/search_operations.ts`: `search`, `compileSearch`, `tagCountsForQuery`.
- `server/src/db/folder_operations.ts`: `FileEntry`.
- Client: `lib/jobs/registry.ts` (`registerJobType`), `lib/tag/FileTile.svelte`, `pages/FileDetailPage.svelte`, `lib/browse/SlideshowViewer.svelte`, `lib/api.ts`.

## 3. Design

### 3.1 Terms

- **Fingerprint**: the 64-bit pHash of a file plus its pixel width and height. It is a property of the bytes, so it is global (one row for each `file_id`).
- **Group**: in one library, a primary file and one or more member files. Groups are per library. A file can be a member in library A and alone in library B.
- **Primary**: the file of a group that holds the group's library data. A file that is not a member is its own primary.
- **Member**: a non-primary file of a group. It holds no tags, values, or exemplars of that library.
- **Candidate**: a pair of files that the job found close, but not close enough to merge without review.
- **Distance**: the Hamming distance between two pHashes (the number of different bits, 0 to 64).

### 3.2 Hash

Algorithm version `FINGERPRINT_ALGO = 1`:

1. Decode the original with sharp, apply the EXIF orientation (`.rotate()`), then `.resize(32, 32, { fit: 'fill' }).grayscale().raw()`. Give sharp the file path, not a buffer, so JPEG can decode at a reduced size.
2. Compute the 2-D DCT-II of the 32×32 values.
3. Take the top-left 8×8 coefficients (row 0..7, column 0..7). Compute the median of these 64 values without coefficient (0,0).
4. Bit `i` (row-major, `i = row * 8 + col`) is 1 when the coefficient is greater than the median. Bits 0..31 go in `lo`, bits 32..63 go in `hi`. Store each half as an unsigned 32-bit number (`>>> 0`).

Store `hi` and `lo` as two INTEGER columns. better-sqlite3 returns numbers, and a 64-bit value above 2^53 loses precision, so one column is wrong.

**Aspect gate:** a pair matches only when `|w1/h1 - w2/h2| / max(w1/h1, w2/h2) <= 0.02`. Use the oriented width and height.

**Thresholds:** `autoMergeDistance` default 2 (0 to 7). `reviewDistance` default 6 (0 to 7, not below `autoMergeDistance`). The maximum is 7 because the band index (3.3) finds every pair up to distance 7 and no further.

### 3.3 Band index

Split each 64-bit hash into 8 bytes (band 0 = low byte of `lo`, band 7 = high byte of `hi`). Keep 8 maps, `Map<number, number[]>` (byte value to file ids). Two hashes within distance 7 have at least one equal byte (pigeonhole), so the candidates of a hash are the union of its 8 buckets. Then compute the exact distance and the aspect gate. The index is in memory, built by the job at start. It holds about 100k files in a few MB.

### 3.4 Data model (migration `0008_similar_images`)

```sql
CREATE TABLE image_fingerprints (
  file_id INTEGER PRIMARY KEY REFERENCES files (file_id) ON DELETE CASCADE,
  algo INTEGER NOT NULL,
  phash_hi INTEGER NOT NULL,
  phash_lo INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL
);

-- One row for each member. A file with no row in a library is its own primary.
-- primary_file_id has no cascade: deleteOrphanFiles promotes a member first.
CREATE TABLE file_merges (
  library_id INTEGER NOT NULL REFERENCES libraries (library_id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES files (file_id) ON DELETE CASCADE,
  primary_file_id INTEGER NOT NULL REFERENCES files (file_id),
  distance INTEGER,
  merged_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  merged_at TEXT NOT NULL,
  PRIMARY KEY (library_id, file_id)
);
CREATE INDEX idx_file_merges_primary ON file_merges (library_id, primary_file_id);

-- status: 'pending' (wait for review) or 'rejected' (never propose again). file_a < file_b.
CREATE TABLE similar_candidates (
  library_id INTEGER NOT NULL REFERENCES libraries (library_id) ON DELETE CASCADE,
  file_a INTEGER NOT NULL REFERENCES files (file_id) ON DELETE CASCADE,
  file_b INTEGER NOT NULL REFERENCES files (file_id) ON DELETE CASCADE,
  distance INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'rejected')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (library_id, file_a, file_b)
);
CREATE INDEX idx_similar_candidates_b ON similar_candidates (library_id, file_b);
```

Rules:

- A group has one level. A `primary_file_id` never has a `file_merges` row in the same library.
- Every file of a group has a location (missing or not) in the group's library.
- Members have no `file_tag_relationships`, `file_tag_values`, or `tag_exemplars` rows for tags of the library.

### 3.5 Merge operations (`server/src/db/merge_operations.ts`)

```ts
export function resolvePrimary(db: Db, libraryId: number, fileId: number): number;
export function resolvePrimaries(
  db: Db,
  libraryId: number,
  fileIds: readonly number[],
): Map<number, number>;
export function libraryHasMerges(db: Db, libraryId: number): boolean;
/** Moves the tags, values, and exemplars of `libraryId` from one file to another. */
export function moveLibraryFileData(
  db: Db,
  libraryId: number,
  fromFileId: number,
  toFileId: number,
): void;
/** Copies them (the source keeps its rows). */
export function copyLibraryFileData(
  db: Db,
  libraryId: number,
  fromFileId: number,
  toFileId: number,
): void;
export function mergeFiles(
  db: Db,
  libraryId: number,
  fileIds: readonly number[],
  opts?: { primaryFileId?: number; distance?: number | null; userId?: string | null },
): number; // returns the primary
export function setPrimary(db: Db, libraryId: number, fileId: number): void;
export function detachFile(db: Db, libraryId: number, fileId: number, userId?: string | null): void;
export function promoteForDeletion(db: Db, doomedFileIds: readonly number[]): void;
export function getGroup(db: Db, libraryId: number, fileId: number): FileGroup | null;
export function chooseDefaultPrimary(db: Db, fileIds: readonly number[]): number;
```

`moveLibraryFileData` rules (one transaction):

1. For each tag instance of the library on `from`: `INSERT OR IGNORE` it on `to`. Add 1 to `tags.file_count` only when the insert added a row.
2. Move each value (`file_tag_values` plus its payload row in `file_tag_value_text`, `_number`, `_anchor`, or `_tag`) to `to`. Skip a value that is equal to a value that `to` has already (same tag, kind, and payload). A `tag` kind value needs the instance `(to, ref_tag_id)`: create it first (step 1 covers it when `from` has it).
3. Move the exemplars of the library's tags. When `to` has a row for the same tag, keep the row of `to`.
4. Delete the instances of `from` for the library's tags, and subtract 1 from `file_count` for each (the cascade deletes the values).

`chooseDefaultPrimary`: the largest `width * height` from `image_fingerprints`, then the largest `files.size`, then the lowest `file_id`.

`mergeFiles`: resolve each id to its primary, remove duplicates, choose the primary (`opts.primaryFileId` or the default), then for each other file: `moveLibraryFileData(other → primary)`, point the rows that have `primary_file_id = other` at the new primary, and insert the row `(library, other, primary)`. Delete the `pending` candidates between files of the group. Every file must have a location in the library, or the function throws `NotFoundError`.

`setPrimary(fileId)`: `fileId` must be a member. Move the data from the old primary to `fileId`, then rewrite the rows of the group so that `fileId` has no row and the old primary is a member.

`detachFile(fileId)`: `fileId` must be a member. `copyLibraryFileData(primary → fileId)`, delete its row, and insert a `rejected` candidate for the pair `(fileId, primary)`. Detaching the last member leaves the primary alone.

`promoteForDeletion(doomed)`: for each group whose primary is in `doomed`, choose a new primary among the members that are not in `doomed`, move the data to it, and rewrite the rows. If no member is left, delete the rows. `deleteOrphanFiles` calls it before it deletes.

### 3.6 Read and write paths

- **Writes**: every library-scoped route that takes a file id calls `resolvePrimary` (or `resolvePrimaries`) before it writes. Routes: `/files/:fileId/tags/:tagId` (PUT, DELETE), `/files/:fileId/tags/:tagId/values`, `/files/:fileId/values/:valueId` (PATCH, DELETE), `/files/batch`, `/selection/batch`, `/tags/:tagId/exemplars/:fileId` (PUT, DELETE), `/folders/previews` (PUT). Remove duplicates after the mapping.
- **Search** (`search`): when `libraryHasMerges`, add `files.file_id NOT IN (SELECT file_id FROM file_merges WHERE library_id = ?)`. Location metadata terms (`type`, `extension`, `created_at`, `modified_at`) match the group when any file of the group matches. Compile them to `files.file_id IN (SELECT COALESCE(m.primary_file_id, l.file_id) FROM locations l LEFT JOIN file_merges m ON m.library_id = l.library_id AND m.file_id = l.file_id WHERE l.library_id = ? AND <predicate>)`. Keep both subqueries uncorrelated.
- **Tag counts**: `tagCountsForQuery` uses the same file set as `search`, so it needs no other change. `tagCountsForFiles` and `/selection/resolve` map ids to primaries.
- **Folder view**: entries stay one for each location. `FileEntry` gets `primaryFileId: number | null` (null when the file is not a member). The `q` filter uses the same group-aware compile.
- **Summaries**: `FileSummary` gets `memberCount: number` (0 when the file is not a primary of a group).
- **File page**: `GET /api/libraries/:id/files/:fileId` adds `group: FileGroup | null`. A member id gives the group data, and the tags of the primary.
- **Content and previews**: unchanged. Each member keeps its own id, content, and preview.
- **Global `GET /api/files/:id`**: unchanged in this plan.
- **Jobs that walk the database**: `DbSelectionWalker` maps each entry to its primary and gives each primary one time. `DbSelectionEntry` gets `locationFileId` (the file at the path). The LLM, decision, and json-import jobs then tag the primary.
- **Library scan**: `migrateFileData` reads the tags from `resolvePrimary(oldFileId)`.

### 3.7 API (library-scoped, under `/api/libraries/:libraryId`)

| Method | Path                                       | Capability      | Request                                                 | Response                                                                                                      |
| ------ | ------------------------------------------ | --------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| GET    | `/files/:fileId`                           | `can_read`      |                                                         | adds `group: FileGroup \| null`                                                                               |
| POST   | `/merges`                                  | `can_tag_files` | `{ fileIds: number[] (2–100), primaryFileId?: number }` | `200 { primaryFileId }`. `404` when a file has no location in the library.                                    |
| PUT    | `/merges/:fileId/primary`                  | `can_tag_files` |                                                         | `204`. `400` when the file is not a member.                                                                   |
| DELETE | `/merges/:fileId`                          | `can_tag_files` |                                                         | `204` (detach). `400` when the file is not a member.                                                          |
| GET    | `/similar-candidates?limit=&offset=`       | `can_read`      |                                                         | `{ total, candidates: SimilarCandidate[] }`, pending only, by distance then ids. `limit` default 50, max 200. |
| POST   | `/similar-candidates/:fileA/:fileB/merge`  | `can_tag_files` |                                                         | `200 { primaryFileId }`                                                                                       |
| POST   | `/similar-candidates/:fileA/:fileB/reject` | `can_tag_files` |                                                         | `204`                                                                                                         |

```ts
export type FileGroupMember = {
  fileId: number;
  isPrimary: boolean;
  width: number | null;
  height: number | null;
  size: number;
  extension: string | null;
  distance: number | null; // from file_merges; null for the primary
  locations: { locationId: number; path: string; missing: boolean }[]; // in this library
};
export type FileGroup = { primaryFileId: number; members: FileGroupMember[] }; // primary first
export type SimilarCandidate = { fileA: FileSummary; fileB: FileSummary; distance: number };
```

### 3.8 The job (`similar-images`)

- `server/src/JobModules/similarImages.ts`, `selection: { directories: true, files: true, source: 'database' }`.
- Options: `{ libraryId, selection, autoMergeDistance = 2, reviewDistance = 6 }`. There is no `recheck` option: the job matches every selected file in each run (see step 4).
- Permission: `LIBRARY_JOBS['similar-images'] = () => ['can_tag_files']`. Not in `ADMIN_ONLY_DIRECT_START`.
- Run:
  1. Build the band index from the fingerprints of all the files with a location in the library (`getLibraryFingerprints`). Load the rejected pairs and the current primaries.
  2. Walk the selection with `DbSelectionWalker`, one time for each `locationFileId`.
  3. Hash phase: when the file has no fingerprint with the current `algo`, call `PreviewService.fingerprintPixels(source)`. Run 4 files at a time. Insert the fingerprint. Files with no fingerprint support count as `skippedNoFingerprint`.
  4. Match phase, for each selected file with a fingerprint (new or old). Fingerprints are global but groups are per library, so a file hashed by a run in another library must still be matched in this one. Matching is cheap and a second match adds nothing (merged files share a primary; `addCandidate` ignores a known pair). For each file: query the index, keep the candidates in the library with distance ≤ `reviewDistance` that pass the aspect gate and are not rejected. Compare against the **primary** of the candidate's group only (no chains). At distance ≤ `autoMergeDistance`, call `mergeFiles`. Else insert a `pending` candidate (`INSERT OR IGNORE`). Add the hash to the index.
  5. Counters: `filesSeen`, `fingerprinted`, `alreadyFingerprinted`, `skippedNoFingerprint`, `unreadable`, `merged`, `candidatesAdded`.

### 3.9 Client

- `lib/jobs/similarImages/`: registry entry (label "Similar images"), Options form (two distances), `describe`, `counters`, and `Details` with the review list (side-by-side thumbnails, distance, Merge, Not similar).
- `FileTile.svelte`: a badge `×N` (N = `memberCount + 1`) when `memberCount > 0`. A badge `≈` when `primaryFileId` is set (folder view). The tile uses `fileId` for the preview and content, and `primaryFileId ?? fileId` for `data-file-id`, the selection, and tag actions.
- `FileDetailPage.svelte`: a "Similar files" section when `group` is set: each file with thumbnail, dimensions, format, size, distance, and locations, and **Make primary** and **Detach** buttons. It highlights the file of the URL.
- `SlideshowViewer.svelte`: when the current file has a group, a small strip shows the files of the group. A click shows that file's content. Tags stay those of the primary.

### 3.10 Performance

- Hashing is limited by decoding: about 10–30 ms for a JPEG (reduced-size decode), 50–200 ms for a PNG. The fingerprint is global, so each file is hashed one time for all libraries.
- Matching: about n/32 candidates for each file. A full recheck of 100k files takes a few seconds.
- Search: one anti-join on a primary key, and only when the library has merges.

## 4. Risks and open questions

- **False merges.** Default auto-merge at distance 2 with the aspect gate. Detach copies the tags back, so a false merge loses no data.
- **Content change of a primary.** The new bytes are a new file outside the group until the next job run. `migrateFileData` copies the group's tags to it, so tags are not lost.
- **Value equality** in `moveLibraryFileData`: anchors compare all six columns; numbers compare exactly.
- **Global `/api/files/:id`** shows a member with no tags. It is out of scope; note it in the docs.
- Open: should the library scan queue fingerprints for new files when the library has merges? Not in this plan. Users can run the job as an automation.

## 5. Ticket list

| Ticket | Title                                      | Depends on                             | Size |
| ------ | ------------------------------------------ | -------------------------------------- | ---- |
| T01-01 | Migration `0008_similar_images`            | none                                   | S    |
| T01-02 | pHash and distance functions               | none                                   | S    |
| T01-03 | Band index                                 | T01-02                                 | S    |
| T01-04 | Fingerprint pixels in the image generator  | T01-02                                 | M    |
| T01-05 | Fingerprint database operations            | T01-01                                 | S    |
| T01-06 | Resolve primary and move library file data | T01-01                                 | M    |
| T01-07 | Merge, set primary, detach, candidates     | T01-06, T01-05                         | M    |
| T01-08 | Promote on delete and content change       | T01-07                                 | S    |
| T01-09 | Search and tag counts hide members         | T01-06                                 | M    |
| T01-10 | Write routes resolve the primary           | T01-06                                 | M    |
| T01-11 | Database selection walker gives primaries  | T01-06                                 | S    |
| T01-12 | Similar images job module                  | T01-03, T01-04, T01-05, T01-07, T01-11 | M    |
| T01-13 | Group read data in routes                  | T01-07                                 | M    |
| T01-14 | Merge and candidate routes                 | T01-07                                 | M    |
| T01-15 | Client API and types                       | T01-13, T01-14                         | S    |
| T01-16 | Client job type and review list            | T01-12, T01-15                         | M    |
| T01-17 | File tile badges and primary ids           | T01-15                                 | M    |
| T01-18 | File page "Similar files" section          | T01-15                                 | M    |
| T01-19 | Viewer group strip                         | T01-15                                 | S    |
| T01-20 | E2E: merge a re-encoded image              | T01-16, T01-17, T01-18                 | M    |
| T01-21 | Docs and AGENTS.md                         | all                                    | S    |

```
01 ─┬─ 05 ─┐
    └─ 06 ─┼─ 07 ─┬─ 08
           │      ├─ 12 (also 03, 04, 05, 11)
           │      ├─ 13 ─┐
           │      └─ 14 ─┴─ 15 ─┬─ 16 (also 12) ─┐
           ├─ 09                ├─ 17 ───────────┼─ 20 ─ 21
           ├─ 10                ├─ 18 ───────────┘
           └─ 11                └─ 19
02 ─┬─ 03
    └─ 04
```

## 6. AGENTS.md update

Add this section under "Server conventions" (T01-21):

```markdown
### Similar images

- The `similar-images` job (`JobModules/similarImages.ts`, client `lib/jobs/similarImages/`) finds re-encodes and re-uploads only, with a 64-bit pHash (`services/fingerprint/`). It does not group bursts or "similar" pictures.
- `image_fingerprints` is global (one row for each file, `algo` = `FINGERPRINT_ALGO`). Store the hash as `phash_hi` and `phash_lo` (unsigned 32-bit): better-sqlite3 loses precision above 2^53. A generator supplies the pixels through the optional `PreviewGenerator.fingerprintPixels`; do not add format checks to the job.
- Groups are per library (`file_merges`, one row for each member). The primary holds all tags, values, and exemplars of the library; a member holds none. Library-scoped writes that take a file id call `resolvePrimary` first. `search` hides members only when `libraryHasMerges`, and location metadata terms match through `file_merges` with an uncorrelated subquery.
- Never delete a primary without `promoteForDeletion` (`deleteOrphanFiles` calls it), or the cascade deletes the tags of the group. `migrateFileData` reads from `resolvePrimary(oldFileId)`.
- Detach copies the primary's data to the member and records a `rejected` candidate, so the job does not propose the pair again.
```
