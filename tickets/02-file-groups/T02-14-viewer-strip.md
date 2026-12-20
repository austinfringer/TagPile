# T02-14: Viewer: location content and strip

- **Sub-plan:** 02 File groups
- **Depends on:** T02-11
- **Size:** M

## Goal

In the viewer, show the bytes of the location that the user opened, and show the strip of versions for every file with more than one content hash.

## Context

- Read `tickets/02-file-groups/PLAN.md` section 3.10 (viewer).
- `client/src/lib/browse/SlideshowViewer.svelte`: `hasGroup = (file?.memberCount ?? 0) > 0`; the strip shows group members for image slides. Content comes from `/api/files/:id/content`. Read how slides are built and how the folder view opens the viewer (`client/src/lib/folders/`).
- After T02-11: `FileSummary.variantCount`, `FileEntry.locationId`, `locationContentUrl`, `locationPreviewUrl`, and the file detail locations (with `contentHash`, `isCover`) from the library file route.
- `clusterLocations` from `client/src/lib/files/clusters.ts` (T02-13). If T02-13 is not merged yet, add the helper in this ticket with the same signature.

## Steps

1. A slide gets an optional `locationId`. The folder view passes `entry.locationId`. The Browse page does not (it shows the cover).
2. Image source: `locationContentUrl(locationId)` when the slide has a `locationId`, else the file content URL as now.
3. Strip: show it for an image slide when `file.variantCount > 1`. Load the file detail locations for the current slide (reuse the call the info panel uses, or the file detail API), cluster them, and show one thumbnail for each cluster (`locationPreviewUrl`). The current cluster is marked. A click shows that cluster's first present location on the slide (set the slide's `locationId`).
4. Remove the old member logic (`memberCount`).

## Acceptance criteria

- [ ] From the folder view, opening `beach.jpg` (a near match of the cover `beach.png`) shows the bytes of `beach.jpg`.
- [ ] The strip shows for that slide, with 2 thumbnails, and `beach.jpg` marked.
- [ ] A click on the other thumbnail shows `beach.png`.
- [ ] A file with one content hash shows no strip.

## Tests

- `client/src/lib/browse/SlideshowViewer.test.ts`: source by location, strip visibility, click (fake fetch).

## Verification

- `npm test -w client -- SlideshowViewer`, then `npm run ci`.

## Out of scope

- Video and other kinds: the strip is for image slides only.
