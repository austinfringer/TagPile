# T01-18: File page "Similar files" section

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-15
- **Size:** M

## Goal

On the file page, show the other files of the group with their locations, and let the user change the primary or detach a file.

## Context

- `client/src/pages/FileDetailPage.svelte` (`/files/:id`): loads `fetchFile(libraryId, fileId)` from `client/src/lib/api.ts`. The response has `group: FileGroup | null` (T01-15).
- `FileGroup = { primaryFileId, members: FileGroupMember[] }`, primary first. `FileGroupMember = { fileId, isPrimary, width, height, size, extension, distance, locations: { locationId, path, missing }[] }`.
- API (T01-15): `setGroupPrimary`, `detachFile`. After a write, call `notifyRelationshipChanged()` (`lib/contextmenu/contextmenu.svelte.ts`) and reload the file.
- Shared components: `FileTagList` (`lib/tag/FileTagList.svelte`) already shows the tags; the server returns the primary's tags for a member. Thumbnails: `ensurePreviews` / `previewAsset` from `lib/previews.svelte.ts`, as other components use them.
- Router: `navigate` from `lib/router.svelte.ts`.
- Use `showToast(message, kind)` from `lib/toast.svelte.ts`.

## Steps

1. When `group` is not null, add a section "Similar files (N)" below the locations.
2. One row for each member: thumbnail, file name of its first location, `width × height`, extension, size, "Primary" label or "distance d", and its locations (missing ones dimmed). The row of the file in the URL is highlighted.
3. Buttons on each non-primary row: **Make primary** (`setGroupPrimary`) and **Detach** (`detachFile`, with a `confirm` text: "Detach this file? It keeps a copy of the tags and is not proposed again."). A click on a row's thumbnail goes to `/files/<its id>`.
4. Add `data-context="file"` with `data-file-id` and `data-file-name` on the thumbnails.
5. Explain in one line under the heading: "These files are copies of one image. They share tags in this library."

## Acceptance criteria

- [ ] With `group: null`, the page does not change.
- [ ] The section lists every file of the group with its locations.
- [ ] Make primary and Detach call the API, reload the page data, and show a toast.

## Tests

- `client/src/pages/FileDetailPage.test.ts` (extend or create): render with a fake `fetch` that returns a group; check rows, the highlight, and both buttons.

## Verification

- `npm test -w client -- FileDetailPage`, then `npm run ci`.

## Out of scope

- The viewer.
