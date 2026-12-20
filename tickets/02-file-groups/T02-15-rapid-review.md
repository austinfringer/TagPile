# T02-15: Rapid review and review list

- **Sub-plan:** 02 File groups
- **Depends on:** T02-11
- **Size:** S

## Goal

Make rapid review and the review list send the chosen side's cover location, so the merged file shows the picture the user chose.

## Context

- `client/src/lib/jobs/similarImages/RapidReview.svelte`: ArrowLeft and ArrowRight call `mergeCandidate(libraryId, fileA.fileId, fileB.fileId, chosen.fileId)`. ArrowDown rejects, ArrowUp skips, Escape closes with `onClose(changed)`. It shows each side with the file content URL and preloads the next pair.
- `client/src/lib/jobs/similarImages/SimilarImagesDetails.svelte`: the review list with Merge and Reject buttons, and the Rapid review button.
- After T02-11: `mergeCandidate(libraryId, fileA, fileB, coverLocationId?, fetchFn)`, and each `FileSummary` has `coverLocationId`. A side with two byte-identical locations has one `coverLocationId`; any one is correct (the user decided this).

## Steps

1. Rapid review: ArrowLeft sends `fileA.coverLocationId`, ArrowRight sends `fileB.coverLocationId`. Show each side with `locationContentUrl(side.coverLocationId)`, so the picture shown is the picture chosen.
2. Review list: Merge sends no cover (the server picks the survivor). If the list has a "keep this one" choice, send that side's `coverLocationId`.
3. Update the key help text if it says "primary": use "cover".

## Acceptance criteria

- [ ] ArrowLeft merges with `coverLocationId = fileA.coverLocationId`; ArrowRight with fileB's.
- [ ] The images come from the location content URL.
- [ ] The existing rapid review tests pass after their expectations change.

## Tests

- `client/src/lib/jobs/similarImages/RapidReview.test.ts`: the request bodies for both arrows; image URLs.

## Verification

- `npm test -w client -- similarImages`, then `npm run ci`.

## Out of scope

- Server changes.
