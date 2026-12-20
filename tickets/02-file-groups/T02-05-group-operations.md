# T02-05: Group operations

- **Sub-plan:** 02 File groups
- **Depends on:** T02-04
- **Size:** M

## Goal

Add `server/src/db/group_operations.ts` with merge, detach, set cover, and the candidate functions for the new model. Nothing calls it yet; T02-06 and T02-07 switch the job and the routes.

## Context

- Read `tickets/02-file-groups/PLAN.md` sections 3.2 and 3.4 (merge, survivor, detach, set cover, candidates).
- `server/src/db/file_operations.ts` (after T02-04): `copyFileData(db, from, to)`, `deleteFile`, `createFile(db, libraryId, hash, size)`, `getShownLocations`.
- `server/src/db/merge_operations.ts`: the old functions. Read `addCandidate`, `rejectCandidate`, `isRejected`, `getRejectedPairs`, and `listPendingCandidates`; the new versions keep their SQL shape. `similar_candidates (library_id, file_a, file_b, distance, status, created_at)` has `CHECK (file_a < file_b)` and cascades on file delete.
- `server/src/db/errors.ts`: `ValidationError` (400), `NotFoundError` (404).
- Tag instances of a file: `SELECT COUNT(*) FROM file_tag_relationships WHERE file_id = ?`.

## Steps

Create `server/src/db/group_operations.ts`:

```ts
export type MergeOptions = {
  coverLocationId?: number;
  distance?: number | null;
  userId?: string | null;
};

/** Merges files of one library into one. Returns the survivor's id. Throws ValidationError for
 *  fewer than 2 distinct ids, a file of another library, or a cover location of none of the files. */
export function mergeFiles(
  db: Db,
  libraryId: number,
  fileIds: readonly number[],
  options?: MergeOptions,
): number;

/** Moves the cluster of a location (same file, same content_hash) to a new file with a copy of
 *  the tags. Records a rejected candidate between the two files. Returns the new file id.
 *  Throws ValidationError when the cluster is the whole file, NotFoundError for an unknown location. */
export function detachLocation(db: Db, libraryId: number, locationId: number): number;

/** Sets the cover. Throws ValidationError when the location is not a location of the file. */
export function setCover(db: Db, libraryId: number, fileId: number, locationId: number): void;

export function addCandidate(
  db: Db,
  libraryId: number,
  fileA: number,
  fileB: number,
  distance: number,
): boolean;
export function rejectCandidate(db: Db, libraryId: number, fileA: number, fileB: number): void;
export function candidateStatus(
  db: Db,
  libraryId: number,
  fileA: number,
  fileB: number,
): 'pending' | 'rejected' | null;
export function listPendingCandidates(
  db: Db,
  libraryId: number,
  limit: number,
  offset: number,
): { total: number; rows: CandidateRow[] };
```

1. `mergeFiles`, in one transaction:
   1. Check that every id is a file with `library_id = libraryId`.
   2. Survivor: the file of `coverLocationId` when given; else the most tag instances; on a tie, the lowest id.
   3. For each other file: `copyFileData(other, survivor)`; `UPDATE locations SET file_id = survivor WHERE file_id = other`; move its candidate rows (step 1.4); `deleteFile(other)`.
   4. Candidate rows: for each row of `other`, compute the pair with `survivor` in its place. Drop it when it pairs the survivor with itself. Insert the new pair with the lower id first; when a row exists, keep `rejected` over `pending`. Delete the old row.
   5. When `coverLocationId` is given, set the cover.
   6. Keep the `distance` and `userId` options in the signature for later logging; they need no column.
2. `detachLocation`, in one transaction: find the location and its cluster. If the cluster holds every location of the file, throw. Create a file in the library (the legacy `file_hash` and `size` come from the cluster). `copyFileData(old, new)`. Move the cluster's locations. If the old file's cover is in the cluster, set it to NULL. Insert or update a candidate `(old, new)` with status `rejected`; distance 0 when the pHashes are unknown, else the Hamming distance of the two shown locations.
3. `setCover`: check the location's `file_id`, then update `files.cover_location_id`.
4. Candidate functions: the same behavior as the old ones, with the order `file_a < file_b` done inside. `candidateStatus` is one indexed lookup.
5. Export a type `CandidateRow = { fileA: number; fileB: number; distance: number }`.

## Acceptance criteria

- [ ] Merge of 3 files: one file is left; it has every location and the union of tags, values, and exemplars; `tags.file_count` counts it one time for each tag.
- [ ] The survivor rule follows PLAN 3.4.
- [ ] A rejected pair (A, B), then a merge of B into C: the pair (A, C) is rejected.
- [ ] Detach moves the whole cluster, keeps the tags on both files, and records a rejection.
- [ ] Detach of the only cluster gives a `ValidationError`.
- [ ] A file id from another library gives a `ValidationError`.

## Tests

- `server/src/db/group_operations.test.ts`: the cases above, plus `setCover` errors and candidate order.

## Verification

- `npm test -w server -- group_operations`, then `npm run ci`.

## Out of scope

- Routes and the job (T02-06, T02-07).
- Removing `merge_operations.ts` (T02-09).
