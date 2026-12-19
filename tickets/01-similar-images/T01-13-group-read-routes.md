# T01-13: Group read data in routes

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-07
- **Size:** M

## Goal

Give the client the group data it needs: the group on the file detail route, the member count on file summaries, and the primary id on folder entries.

## Context

- Read `tickets/01-similar-images/PLAN.md` sections 3.6 and 3.7.
- `server/src/routes/libraryFiles.ts`: `GET /files/:fileId` (library-scoped file detail). Find what it returns and which helper builds it.
- `server/src/db/file_operations.ts`: `FileSummary` and `getFileSummaries(db, fileIds, libraryId)`. Search results and folder entries use summaries.
- `server/src/db/folder_operations.ts`: `FileEntry { kind: 'file', locationId, path, name, missing, file: FileSummary }`.
- `server/src/db/merge_operations.ts` (T01-07): `getGroup`, `getMemberCounts`, `resolvePrimary`, `libraryHasMerges`.
- Docs to update in this ticket: `docs/TagSearchAPI.md` (the file detail, summary, and folder entry shapes).

## Steps

1. `FileSummary` gets `memberCount: number`. In `getFileSummaries`, fill it with one `getMemberCounts` query for all ids (0 when no merges; skip the query when `libraryHasMerges` is false).
2. `FileEntry` gets `primaryFileId: number | null` (null when the file of the location is not a member). Fill it with one `resolvePrimaries` call for the page.
3. `GET /files/:fileId` adds `group: FileGroup | null` from `getGroup`. When `fileId` is a member, the tags in the response are the tags of the primary. Keep `fileId` in the response as the requested file.
4. Update `docs/TagSearchAPI.md` with the new fields.

## Acceptance criteria

- [ ] With no merges, responses have `memberCount: 0`, `primaryFileId: null`, and `group: null`, and existing tests pass.
- [ ] A primary with two members has `memberCount: 2` in search results.
- [ ] The folder entry of a member location has `primaryFileId` set.
- [ ] `GET /files/<member>` returns the group with the primary first and the tags of the primary.

## Tests

- `server/src/routes/libraryFiles.test.ts`, `server/src/routes/libraryFolders.test.ts`, `server/src/db/file_operations.test.ts`.

## Verification

- `npm test -w server -- libraryFiles libraryFolders file_operations`, then `npm run ci`.

## Out of scope

- Write routes (T01-14). Client (T01-15).
