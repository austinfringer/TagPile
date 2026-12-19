# T01-10: Write routes resolve the primary

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-06
- **Size:** M

## Goal

Make every library-scoped write that takes a file id write to the group's primary, so that a tag on any file of a group is a tag on the group.

## Context

- `server/src/db/merge_operations.ts` (T01-06): `resolvePrimary(db, libraryId, fileId)`, `resolvePrimaries(db, libraryId, fileIds)`.
- Routes (all under `/api/libraries/:libraryId`, behind `libraryScope`):
  - `server/src/routes/libraryFiles.ts`: `PUT` and `DELETE /files/:fileId/tags/:tagId`, `POST /files/:fileId/tags/:tagId/values`, `PATCH` and `DELETE /files/:fileId/values/:valueId`, `POST /files/batch`.
  - `server/src/routes/librarySelection.ts`: `POST /selection/batch`, `POST /selection/resolve`, `POST /tag-counts`.
  - `server/src/routes/libraryTags.ts`: `PUT` and `DELETE /tags/:tagId/exemplars/:fileId`, `PUT /tags/:tagId/exemplar-order`.
  - `server/src/routes/libraryFolders.ts`: `PUT /folders/previews` (pinned files).
- The visibility check (the file has a location in the library) must run on the id the client sent, before the resolve. The resolved primary is always in the library.

## Steps

1. Add a helper in `server/src/routes/util.ts` or a new `server/src/routes/merges.ts`:

   ```ts
   /** The primary of each id, in input order, without duplicates. */
   export function primaryIds(db: Db, libraryId: number, fileIds: readonly number[]): number[];
   ```

2. In each route listed above, call `resolvePrimary` (one id) or `primaryIds` (a list) after the existing checks and before the write.
3. `PUT /folders/previews`: keep the ids that the client sent (a pin shows a picture of that file). Do not resolve. Write a comment that says why.
4. `POST /selection/resolve` returns primary ids without duplicates.
5. `PATCH` and `DELETE /files/:fileId/values/:valueId`: the value belongs to the primary, so look it up on the primary.

## Acceptance criteria

- [ ] `PUT /files/<member>/tags/<tag>` puts the tag on the primary, and `GET /files/<primary>` shows it.
- [ ] `POST /selection/batch` with a primary and its member adds the tag one time; `file_count` grows by 1.
- [ ] An exemplar `PUT` with a member id makes an exemplar row on the primary.
- [ ] A file id from another library still gives `404`.
- [ ] With no merges, every existing route test still passes.

## Tests

- `server/src/routes/libraryFiles.test.ts`, `librarySelection.test.ts`, `libraryTags.test.ts`: one test for each route group with a member id (supertest with `createTestApp()`).

## Verification

- `npm test -w server -- routes`, then `npm run ci`.

## Out of scope

- Read routes (T01-13). The global `GET /api/files/:id`.
