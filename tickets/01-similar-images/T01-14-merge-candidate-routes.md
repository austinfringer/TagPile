# T01-14: Merge and candidate routes

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-07
- **Size:** M

## Goal

Add the routes to merge files by hand, change the primary, detach a member, and list, merge, or reject candidates.

## Context

- Read `tickets/01-similar-images/PLAN.md` section 3.7 (the route table and types).
- Library routes: see `server/src/routes/libraryFiles.ts` for `libraryScope`, `requireCapability`, how it parses a numeric route parameter (there is no shared `parseId`; `parseIdList` in `libraryFiles.ts` and `parseQueryInt` in `routes/util.ts` exist), and `sendError` (`server/src/routes/util.ts` maps `NotFoundError` to 404, `ValidationError` to 400, `ConflictError` to 409).
- Mount new routers where the other library routers are mounted (search for `libraryFilesRouter` in `server/src/app.ts` or `server/src/routes/libraries.ts`).
- `server/src/db/merge_operations.ts` (T01-07): `mergeFiles`, `setPrimary`, `detachFile`, `listPendingCandidates`, `rejectCandidate`. `getFileSummaries` in `file_operations.ts`.
- `userIdOf(req)` gives the user id for `merged_by`.

## Steps

1. Create `server/src/routes/libraryMerges.ts` with:
   - `POST /merges` (`can_tag_files`): body `{ fileIds: number[] (2–100 integers), primaryFileId?: number }`. `200 { primaryFileId }`.
   - `PUT /merges/:fileId/primary` (`can_tag_files`): `204`.
   - `DELETE /merges/:fileId` (`can_tag_files`): detach. `204`.
   - `GET /similar-candidates?limit=&offset=` (`can_read`): `{ total, candidates: { fileA: FileSummary, fileB: FileSummary, distance }[] }`. `limit` default 50, clamped to 1..200. Skip a pair when a summary is missing.
   - `POST /similar-candidates/:fileA/:fileB/merge` (`can_tag_files`): order the pair, check that a pending row exists (`404` else), `mergeFiles` with the stored distance. `200 { primaryFileId }`.
   - `POST /similar-candidates/:fileA/:fileB/reject` (`can_tag_files`): `204`.
2. A file id that the user cannot see in the library gives `404 { error: 'File not found' }`.
3. Add the routes to `docs/TagSearchAPI.md`.

## Acceptance criteria

- [ ] Each route works with the right capability and gives `403` without it.
- [ ] Bad bodies give `400`. Unknown files give `404`.
- [ ] After `POST /merges`, `GET /files/<member>` (T01-13) shows the group.
- [ ] After reject, the candidate is gone from the list and a new job run does not add it again.

## Tests

- `server/src/routes/libraryMerges.test.ts` with `createTestApp()` and supertest.

## Verification

- `npm test -w server -- libraryMerges`, then `npm run ci`.

## Out of scope

- Client.
