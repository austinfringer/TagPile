# Similar images

The `similar-images` job finds re-encoded, resized, and re-uploaded copies of a picture. It merges close matches and records the others as **candidates** for review. A 64-bit perceptual hash (pHash) does not find rotated or cropped pictures, bursts, or other pictures that only look alike.

For merge and detach, see [data-model.md](data-model.md). For the routes, see [api.md](api.md#file-groups-and-similar-images). For the queue and selections, see [jobs.md](jobs.md).

## Files

In `server/src/`:

| File                                | Holds                                          |
| ----------------------------------- | ---------------------------------------------- |
| `JobModules/similarImages.ts`       | The job                                        |
| `services/fingerprint/phash.ts`     | pHash, distance, aspect check                  |
| `services/fingerprint/bandIndex.ts` | In-memory search by distance                   |
| `services/previews/image.ts`        | The pixels for the pHash (`fingerprintPixels`) |
| `db/location_phash.ts`              | Stored hashes                                  |
| `db/group_operations.ts`            | Merge, detach, candidate rows                  |
| `db/merge_undo.ts`                  | Snapshot and restore                           |
| `routes/libraryMerges.ts`           | Merge, detach, candidate, and undo routes      |

## Fingerprints

- The pixels are 32×32 grayscale, after EXIF rotation. The hash is from the low 8×8 DCT terms, compared with their median.
- The hash is on the location as `phash_hi` and `phash_lo`, two unsigned 32-bit halves, because better-sqlite3 loses precision above 2^53. `phash_algo` holds `FINGERPRINT_ALGO`. Increase it when the hash changes.
- All locations with one content hash have one pHash. A save over clears it (`moveLocation`).
- A preview generator with `fingerprintPixels` can give a pHash. Now only images do.

`BandIndex` splits the hash into `maxDistance + 1` bands (at least 2). Two hashes within that distance agree on one band or more, so a query compares only those entries. The largest distance is 7. In this job, the ids in the index are location ids.

## The job

| Option              | Default | Meaning                                              |
| ------------------- | ------- | ---------------------------------------------------- |
| `autoMerge`         | `true`  | `false` merges nothing.                              |
| `autoMergeDistance` | 2       | Merge at this distance or less. 0 to 7.              |
| `reviewDistance`    | 6       | Record a candidate at this distance or less. 0 to 7. |

With `autoMerge`, `reviewDistance` must not be less than `autoMergeDistance`.

The job loads the stored hashes of the library, then walks each location of the selection. It reads and hashes up to 4 files at the same time, and handles each content hash one time. It matches one location at a time: the match step has no `await`.

## Match rules

- Fingerprints never cross a library.
- Two pictures match only when their aspect ratios differ by 2% or less.
- Candidates are pairs of files. A file is compared one time, at its nearest location.
- A **rejected** pair never matches again. The job also does not merge two matches into one file when the user rejected them as a pair.
- Each match within `autoMergeDistance` joins the file, not only the nearest one. The file with the most tags stays.
- Each other match within `reviewDistance` becomes a pending candidate against the file that stays. A pair that has a row stays as it is. A later run with a larger `autoMergeDistance` can merge a pending pair.
- A merge by the job cannot be undone. A detach can separate the versions.

## Candidates

`similar_candidates` holds one row for each pair (`file_a < file_b`), `pending` or `rejected`.

- A merge moves the rows of the files that go away to the file that stays, with the distance between the shown locations. Without a pHash, the old distance stays. `rejected` wins over `pending`. A row that would pair a file with itself is deleted.
- A detach records the two files as rejected.
- A manual merge does not check for a rejected pair.

## Undo

Only the merge of a candidate pair gives an `undoId`.

- `snapshotFiles` records the files before the merge: locations, cover, tags, values, exemplars, folder preview pins, set membership, and candidate rows.
- `restoreFiles` needs exactly one of these files to exist, and every recorded location must still be on it. A detach or a save over can move a location away, and then the undo is refused. It makes the others again, puts all data back, and counts `tags.file_count` again. A set that was deleted after the merge stays deleted: the files rejoin a set only when its id and `created_at` match, because a new set can reuse the id. In the same way, a tag that was deleted stays deleted, with its values and exemplars (id and `created_at`). The candidate row of a third file is dropped when that file no longer holds any of the locations it had. An exemplar whose author was deleted comes back with no author. Changes to the kept file after the merge are lost, so use it directly after the merge.
- The router keeps the last 100 snapshots in memory, for all libraries. A restart drops them.

A new table with a `file_id` column, or a new value kind, must go into `copyFileData`, `snapshotFiles`, and `restoreFiles`.

## Tests

`JobModules/similarImages.test.ts`, `services/fingerprint/*.test.ts`, `db/location_phash.test.ts`, `db/group_operations.test.ts`, `db/merge_undo.test.ts`, `routes/libraryMerges.test.ts`.
