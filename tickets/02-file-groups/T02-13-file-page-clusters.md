# T02-13: File page: locations by cluster

- **Sub-plan:** 02 File groups
- **Depends on:** T02-11
- **Size:** M

## Goal

Replace the "Similar files" section of the file page with a "Locations" section that groups the file's locations by content hash. Each cluster has Make cover and Detach.

## Context

- Read `tickets/02-file-groups/PLAN.md` section 3.10 (file page).
- `client/src/pages/FileDetailPage.svelte`: loads the file detail, calls `ensurePreviews` for the file and the group members, and shows "Similar files" with Make primary (`setGroupPrimary`) and Detach (`detachFile`) through `changeGroup`. It also lists locations somewhere; read the whole page.
- After T02-11: each detail location has `locationId`, `path`, `missing`, `contentHash`, `size`, `width`, `height`, `isCover`. API: `setCover`, `detachLocation`, `locationPreviewUrl`.
- After a group change call `notifyRelationshipChanged()` (it refreshes tag counts), then reload the detail. After a detach, stay on this file.
- Use `showToast` for errors. Styles use `<style lang="scss">` and `_variables.scss`.

## Steps

1. Add a pure helper `client/src/lib/files/clusters.ts`:

   ```ts
   export type LocationCluster = {
     contentHash: string;
     locations: FileLocation[];
     isCover: boolean;
     size: number;
     width: number | null;
     height: number | null;
   };
   /** Groups locations by content hash. The cover cluster comes first, then by first path. */
   export function clusterLocations(locations: readonly FileLocation[]): LocationCluster[];
   ```

   (Use the detail location type name from `api.ts`.)

2. In `FileDetailPage.svelte`, show a "Locations" section with one row for each cluster: a thumbnail (`<img src={locationPreviewUrl(first present location id)}>`, with the existing placeholder on error), all paths of the cluster (missing paths marked), the size, and `width × height` when known. Mark the cover cluster ("Cover").
3. Actions on a cluster that is not the cover: Make cover (`setCover` with the cluster's first present location; disabled when all are missing). Actions on a cluster when there is more than one cluster: Detach (`detachLocation` with any location of the cluster). The user needs `can_tag_files`; use the page's existing permission check.
4. Remove the old group code (`changeGroup`, member previews, `memberName`).
5. Show the section for every file. With one cluster, it is the plain location list.

## Acceptance criteria

- [ ] A file with 3 locations and 2 content hashes shows 2 rows; the byte-identical pair is one row with both paths.
- [ ] Make cover updates the page; the cover row moves to the top.
- [ ] Detach removes the row and the tag counts refresh.
- [ ] A viewer sees no action buttons.

## Tests

- `client/src/lib/files/clusters.test.ts`: grouping, order, missing paths.
- `client/src/pages/FileDetailPage.test.ts`: rows, Make cover, Detach, permissions (fake fetch).

## Verification

- `npm test -w client -- clusters FileDetailPage`, then `npm run ci`.

## Out of scope

- The viewer strip (T02-14).
