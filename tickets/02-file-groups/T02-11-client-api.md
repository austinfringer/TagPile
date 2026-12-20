# T02-11: Client API

- **Sub-plan:** 02 File groups
- **Depends on:** T02-09, T02-10
- **Size:** S

## Goal

Bring `client/src/lib/api.ts` in line with the server: new summary and location fields, new group functions, and removal of the primary-based functions. Fix the compile errors this causes with the smallest changes; the UI tickets that follow do the real UI work.

## Context

- Read `tickets/02-file-groups/PLAN.md` sections 3.8, 3.9, and 3.10.
- `client/src/lib/api.ts` now has:
  - `FileSummary.memberCount`, `FileEntry.primaryFileId`, the file detail `group: FileGroup | null`, and the types `FileGroupMember`, `FileGroup`, `SimilarCandidate`.
  - The functions `mergeFiles(libraryId, fileIds, primaryFileId?, fetchFn)`, `setGroupPrimary`, `detachFile`, `fetchSimilarCandidates`, `mergeCandidate(libraryId, fileA, fileB, primaryFileId?, fetchFn)`, `rejectCandidate`.
- Every API function takes an injectable `fetchFn` (AGENTS.md). Use the existing helpers (`apiRequest`, `libraryPath`, `withQuery`).
- Users of the removed names: `grep -rn "memberCount\|primaryFileId\|FileGroup\|setGroupPrimary\|detachFile\|\.group\b" client/src`.

## Steps

1. Types:
   - `FileSummary`: remove `memberCount`; add `variantCount: number` and `coverLocationId: number`.
   - `FileEntry`: remove `primaryFileId`; add `locationId: number` and `variantCount: number`.
   - File detail: remove `group`; each location gets `locationId`, `contentHash`, `size`, `width: number | null`, `height: number | null`, `isCover: boolean` (match the server reply from T02-07).
   - Remove `FileGroupMember` and `FileGroup`. Keep `SimilarCandidate`.
2. Functions:
   - `mergeFiles(libraryId, fileIds, coverLocationId?, fetchFn): Promise<{ fileId: number }>`.
   - `setCover(libraryId, fileId, locationId, fetchFn): Promise<void>` (`PUT /files/:fileId/cover`).
   - `detachLocation(libraryId, locationId, fetchFn): Promise<{ fileId: number }>`.
   - `mergeCandidate(libraryId, fileA, fileB, coverLocationId?, fetchFn): Promise<{ fileId: number }>`; send `{ coverLocationId }` only when it is defined.
   - `locationContentUrl(locationId): string` and `locationPreviewUrl(locationId): string` (plain URL builders).
   - Remove `setGroupPrimary` and `detachFile`.
3. Fix compile errors in the users with minimal changes: hide a feature that needs real work behind `false` and add a `// T02-1x` note naming the ticket that restores it. `FolderView.svelte` selection uses `entry.file.fileId`.

## Acceptance criteria

- [ ] `npm run typecheck` passes.
- [ ] API unit tests cover each new or changed function (URL, method, body).

## Tests

- `client/src/lib/api.test.ts`: `mergeFiles`, `setCover`, `detachLocation`, `mergeCandidate` with and without the cover, URL builders.

## Verification

- `npm test -w client -- api`, then `npm run ci`.

## Out of scope

- UI changes beyond the minimum to compile (T02-12 to T02-15).
