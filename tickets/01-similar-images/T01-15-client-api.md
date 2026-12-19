# T01-15: Client API and types

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-13, T01-14
- **Size:** S

## Goal

Add the client types and API functions for groups, merges, and candidates.

## Context

- `client/src/lib/api.ts`: all API calls go here and take an injectable `fetch` as the last argument. See `fetchFile(libraryId, fileId, fetchFn)` and the helpers `apiRequest`, `libraryPath`, `withQuery`.
- Server shapes: `tickets/01-similar-images/PLAN.md` section 3.7, and the fields added in T01-13 (`FileSummary.memberCount`, `FileEntry.primaryFileId`, file detail `group`).

## Steps

1. In `client/src/lib/api.ts`, add the fields `memberCount` to the client `FileSummary`, `primaryFileId` to the client folder file entry, and `group: FileGroup | null` to `FileDetail`.
2. Add the types `FileGroupMember`, `FileGroup`, `SimilarCandidate`.
3. Add:

   ```ts
   export function mergeFiles(
     libraryId: number,
     fileIds: number[],
     primaryFileId?: number,
     fetchFn?: typeof fetch,
   ): Promise<{ primaryFileId: number }>;
   export function setGroupPrimary(
     libraryId: number,
     fileId: number,
     fetchFn?: typeof fetch,
   ): Promise<void>;
   export function detachFile(
     libraryId: number,
     fileId: number,
     fetchFn?: typeof fetch,
   ): Promise<void>;
   export function fetchSimilarCandidates(
     libraryId: number,
     limit?: number,
     offset?: number,
     fetchFn?: typeof fetch,
   ): Promise<{ total: number; candidates: SimilarCandidate[] }>;
   export function mergeCandidate(
     libraryId: number,
     fileA: number,
     fileB: number,
     fetchFn?: typeof fetch,
   ): Promise<{ primaryFileId: number }>;
   export function rejectCandidate(
     libraryId: number,
     fileA: number,
     fileB: number,
     fetchFn?: typeof fetch,
   ): Promise<void>;
   ```

4. Do not import UI state in `api.ts`. The components that call the write functions call `notifyRelationshipChanged()` (`client/src/lib/contextmenu/contextmenu.svelte.ts`) after a success, so the tag lists reload.

## Acceptance criteria

- [ ] Each function sends the right method, path, and body.
- [ ] Type check passes with the new fields in all users of `FileSummary`.

## Tests

- `client/src/lib/api.test.ts`: one test for each function with a fake `fetch`.

## Verification

- `npm test -w client -- api`, then `npm run ci`.

## Out of scope

- Components.
