# T01-07: Merge, set primary, detach, and candidates

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-06, T01-05
- **Size:** M

## Goal

Add the group operations (merge files, change the primary, detach a member, read a group) and the candidate operations (add, list, reject) on top of T01-06.

## Context

- Read `tickets/01-similar-images/PLAN.md` sections 3.4, 3.5, and 3.7.
- `server/src/db/merge_operations.ts` (T01-06): `resolvePrimary`, `resolvePrimaries`, `moveLibraryFileData`, `copyLibraryFileData`.
- `server/src/db/fingerprint_operations.ts` (T01-05): `getFingerprint` (width and height for the default primary).
- `similar_candidates (library_id, file_a, file_b, distance, status, created_at)`, PK `(library_id, file_a, file_b)`, `file_a < file_b`, `status` is `'pending'` or `'rejected'`.
- `fileHasLocationInLibrary` in `server/src/db/file_operations.ts`. `getFileSummaries` gives `FileSummary` objects.
- Group rules: one level only (a primary never has a row in the same library); every file of a group has a location in the library; members hold none of the library's data.

## Steps

1. Add to `server/src/db/merge_operations.ts`:

   ```ts
   export function chooseDefaultPrimary(db: Db, fileIds: readonly number[]): number;
   export function mergeFiles(
     db: Db,
     libraryId: number,
     fileIds: readonly number[],
     opts?: { primaryFileId?: number; distance?: number | null; userId?: string | null },
   ): number;
   export function setPrimary(db: Db, libraryId: number, fileId: number): void;
   export function detachFile(
     db: Db,
     libraryId: number,
     fileId: number,
     userId?: string | null,
   ): void;
   export type FileGroupMember = {
     fileId: number;
     isPrimary: boolean;
     width: number | null;
     height: number | null;
     size: number;
     extension: string | null;
     distance: number | null;
     locations: { locationId: number; path: string; missing: boolean }[];
   };
   export type FileGroup = { primaryFileId: number; members: FileGroupMember[] };
   export function getGroup(db: Db, libraryId: number, fileId: number): FileGroup | null;
   export function getMemberCounts(
     db: Db,
     libraryId: number,
     primaryIds: readonly number[],
   ): Map<number, number>;
   ```

2. `chooseDefaultPrimary`: largest `width * height` (no fingerprint counts as 0), then largest `files.size`, then lowest `file_id`.
3. `mergeFiles` in one transaction:
   1. Throw `NotFoundError` when a file has no location in the library.
   2. Map each id to its primary; remove duplicates. If one id is left, return it.
   3. Primary: `opts.primaryFileId` (after its own resolve; it must be in the set, else `ValidationError`) or `chooseDefaultPrimary`.
   4. For each other id: `moveLibraryFileData(other, primary)`; `UPDATE file_merges SET primary_file_id = ? WHERE library_id = ? AND primary_file_id = ?`; insert `(library, other, primary, distance, userId, now)`.
   5. Delete the `pending` candidates of the library where both files are now in the group.
   6. Return the primary.
4. `setPrimary(fileId)`: `ValidationError` when the file is not a member. Move the data from the old primary to `fileId`, delete the row of `fileId`, point all rows of the group at `fileId`, insert a row for the old primary (copy `distance` from the removed row).
5. `detachFile(fileId)`: `ValidationError` when the file is not a member. `copyLibraryFileData(primary, fileId)`, delete its row, insert or replace a `rejected` candidate for the ordered pair with the stored distance (0 when null).
6. `getGroup`: null when the resolved primary has no members. Members in order: primary first, then by `file_id`. Locations of this library only.
7. Candidates, in the same file:

   ```ts
   export type CandidateRow = { fileA: number; fileB: number; distance: number };
   /** Orders the pair. Ignores a pair that exists (pending or rejected). */
   export function addCandidate(
     db: Db,
     libraryId: number,
     fileA: number,
     fileB: number,
     distance: number,
   ): boolean;
   export function rejectCandidate(db: Db, libraryId: number, fileA: number, fileB: number): void;
   export function isRejected(db: Db, libraryId: number, fileA: number, fileB: number): boolean;
   export function getRejectedPairs(db: Db, libraryId: number): Set<string>; // keys `${a}:${b}`, a < b
   export function listPendingCandidates(
     db: Db,
     libraryId: number,
     limit: number,
     offset: number,
   ): { total: number; rows: CandidateRow[] };
   ```

   `rejectCandidate` throws `NotFoundError` when no pending row exists. `listPendingCandidates` orders by distance, `file_a`, `file_b`.

## Acceptance criteria

- [ ] Merging A, B, C gives one primary with all the tags, and two `file_merges` rows.
- [ ] Merging group (A, B) with group (C, D) gives one level: all rows point at the new primary.
- [ ] `setPrimary` moves the data and keeps one level. `detachFile` copies the data, removes the row, and records a rejected pair.
- [ ] `tags.file_count` is correct after each operation.
- [ ] `getGroup` for a member and for the primary give the same group. A file of another library is never in it.
- [ ] Candidate ordering, duplicates, reject, and list paging work as written.

## Tests

- `server/src/db/merge_operations.test.ts`: add the cases of the acceptance criteria, and a `file_count` check after each operation.

## Verification

- `npm test -w server -- merge_operations`, then `npm run ci`.

## Out of scope

- Orphan deletion and content change (T01-08). Routes (T01-13, T01-14).
