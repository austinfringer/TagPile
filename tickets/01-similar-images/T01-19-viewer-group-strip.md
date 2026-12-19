# T01-19: Viewer group strip

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-15
- **Size:** S

## Goal

In the slideshow viewer, let the user see the other files of a group.

## Context

- `client/src/lib/browse/SlideshowViewer.svelte`: shows one file at a time from `GET /api/files/:id/content` (`fileContentUrl(fileId)` in `lib/api.ts`). Kinds in `lib/browse/viewers.ts`.
- `FileSummary.memberCount` tells if the file is a group primary. `fetchFile(libraryId, fileId)` returns `group` (T01-15).
- Tags shown in the viewer stay the tags of the primary.

## Steps

1. When the current file has `memberCount > 0` (or the viewer was opened on a member), load `fetchFile` for its `group` (only then; no request for files without a group).
2. Show a small strip of the group's thumbnails at the bottom. A click, or the keys `[` and `]`, show that file's content in place. The slideshow position (next and previous file) does not change.
3. Show "Copy 2 of 3" text next to the strip.

## Acceptance criteria

- [ ] With no group, the viewer makes no new request and does not change.
- [ ] With a group, the strip shows all files, and selecting one changes the image source to its content URL.

## Tests

- `client/src/lib/browse/SlideshowViewer.test.ts`: both cases with a fake `fetch`.

## Verification

- `npm test -w client -- SlideshowViewer`, then `npm run ci`.

## Out of scope

- Editing the group from the viewer.
