# T02-07: Group routes and the file read

- **Sub-plan:** 02 File groups
- **Depends on:** T02-05
- **Size:** M

## Goal

Change the merge, cover, detach, and candidate routes to `group_operations.ts`, and make `GET /files/:fileId` return the locations with their content data. The API follows PLAN 3.8.

## Context

- Read `tickets/02-file-groups/PLAN.md` sections 3.8 and 3.9.
- `server/src/routes/libraryMerges.ts`: `POST /merges`, `PUT /merges/:fileId/primary`, `DELETE /merges/:fileId`, `GET /similar-candidates`, `POST /similar-candidates/:fileA/:fileB/merge` (body `primaryFileId`), `POST /similar-candidates/:fileA/:fileB/reject`. Read how it parses ids (`parseId`, `isPositiveInt`), checks visibility, and maps errors with `sendError`.
- `server/src/routes/libraryFiles.ts` `GET /files/:fileId`: returns `file` (summary), `locations`, `instances`, `tags`, and `group` (`getGroup`). It reads tags from `resolvePrimary(fileId)`.
- `server/src/db/group_operations.ts` (T02-05).
- `server/src/routes/libraryScope.ts`: `libraryIdOf(res)`, `requireCapability`.
- The capability for writes is `can_tag_files`; reads need `can_read`.

## Steps

1. In `libraryMerges.ts`:
   - `POST /merges`: body `{ fileIds, coverLocationId? }`. `fileIds` is an array of 2 to 50 distinct positive ints. Each must be a file of this library, else 404. Call `mergeFiles` and reply 200 `{ fileId }`.
   - Remove `PUT /merges/:fileId/primary` and `DELETE /merges/:fileId`.
   - `GET /similar-candidates`: use the new `listPendingCandidates`; keep the reply shape `{ total, candidates: [{ fileA: FileSummary, fileB: FileSummary, distance }] }`. Skip a row whose file has gone.
   - `POST /similar-candidates/:fileA/:fileB/merge`: body `{ coverLocationId? }`. The cover must be a location of `fileA` or `fileB`, else 400. Merge `[fileA, fileB]` and reply 200 `{ fileId }`. A pair with no pending row gives 404.
   - `POST /similar-candidates/:fileA/:fileB/reject`: unchanged behavior, new function.
2. In `libraryFiles.ts`, add:
   - `PUT /files/:fileId/cover`, body `{ locationId }`, `can_tag_files`: `setCover`; reply 204.
   - `POST /locations/:locationId/detach`, `can_tag_files`: `detachLocation`; reply 200 `{ fileId }`. A location of another library gives 404. (Put it in `libraryMerges.ts` if that file holds the group routes better; keep one place for group routes.)
3. `GET /files/:fileId`: read tags from `fileId` itself (no `resolvePrimary`). Reply `{ file, locations, instances, tags }`. Each location has `locationId`, `path`, `missing`, `extension`, `type`, `createdAt`, `modifiedAt`, `contentHash`, `size`, `width`, `height`, `isCover` (is the shown location). Remove `group` and `hash`. Keep field names in the style the route uses now; if it returns raw rows, map them to this camel-case shape and update the client type in T02-11.
4. Update `docs/TagSearchAPI.md` for these routes.

## Acceptance criteria

- [ ] Each route in PLAN 3.8 works as listed, with 400 and 404 cases.
- [ ] The removed routes answer 404.
- [ ] `GET /files/:fileId` of a merged file lists all its locations with `contentHash` and exactly one `isCover: true`.
- [ ] A viewer (no `can_tag_files`) gets 403 on each write.

## Tests

- `server/src/routes/libraryMerges.test.ts`: rewrite for the new routes.
- `server/src/routes/libraryFiles.test.ts`: `GET /files/:fileId` shape, cover, detach.

## Verification

- `npm test -w server -- libraryMerges libraryFiles`, then `npm run ci`.

## Out of scope

- Removing `resolvePrimary` from the tag write routes (T02-08).
- Client changes (T02-11). The client may break at runtime until then; `npm run ci` must still pass.
