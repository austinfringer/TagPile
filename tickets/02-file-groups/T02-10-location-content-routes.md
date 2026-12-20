# T02-10: Location content and preview routes

- **Sub-plan:** 02 File groups
- **Depends on:** T02-09
- **Size:** M

## Goal

Serve the bytes and the thumbnail of one location, so the viewer and the file page can show each copy. Fix the cache headers, because a file id no longer names fixed bytes.

## Context

- Read `tickets/02-file-groups/PLAN.md` section 3.8 (global routes).
- `server/src/routes/files.ts`: `GET /files/:id/content` uses `findContent(db, { fileId }, libraryIds)`, then serves web-ready types with `res.sendFile` and converts other images with sharp. `CONTENT_HEADERS` sets `Cache-Control: private, max-age=3600`.
- `server/src/routes/previews.ts`: `GET /previews/:id` (thumbnail), `GET /previews/:id/assets/:name` (`ASSET_CACHE_CONTROL = 'private, max-age=86400'`), `POST /previews` (batch; `previewEntry` builds asset URLs `/api/previews/${fileId}/assets/${name}`).
- `server/src/routes/content.ts`: `findContent(db, { locationId } | { fileId } | { contentHash }, libraryIds)` (T02-03).
- `accessibleLibraryIds(db, userId)` gives the libraries a user can read. A location is visible when its `library_id` is one of them.
- Both routers are mounted under `/api` behind `authMiddleware`.

## Steps

1. In `files.ts`, move the body of `GET /files/:id/content` into a helper `serveContent(res, location, contentHash)`. Add `GET /locations/:locationId/content` that finds the location row, checks visibility (404 otherwise), calls `findContent({ locationId })`, and serves it with the helper. Put the route in `files.ts` or a new `routes/locations.ts` mounted the same way.
2. Content headers: `Cache-Control: private, no-cache` and `ETag: "<content hash>"`. Answer 304 when `If-None-Match` matches. For `/files/:id/content`, the hash is the shown location's hash. For `sendFile`, turn off its own ETag (`etag: false` option or `lastModified: false` as needed) so the content hash is the only validator.
3. In `previews.ts`, add `GET /previews/locations/:locationId` (thumbnail of the location's content hash; 204 when none; 404 when not visible).
4. In `previewEntry`, add `?v=<first 12 characters of the content hash>` to each asset URL. The asset route ignores `v`. Keep `ASSET_CACHE_CONTROL`.
5. Update `docs/TagSearchAPI.md` (or the doc that lists these routes) for the new routes and headers.

## Acceptance criteria

- [ ] `GET /api/locations/:id/content` returns the bytes of that location, not the cover.
- [ ] A location in a library the user cannot read gives 404, the same as an unknown id.
- [ ] A second request with `If-None-Match` set to the ETag gives 304.
- [ ] After a cover change, `/api/files/:id/content` returns a new ETag.
- [ ] Batch preview asset URLs carry `?v=`.

## Tests

- `server/src/routes/files.test.ts`: location content, visibility, ETag and 304, cover change.
- `server/src/routes/previews.test.ts`: location thumbnail, asset URL `v`.

## Verification

- `npm test -w server -- files previews`, then `npm run ci`.

## Out of scope

- Client use of the routes (T02-13, T02-14).
