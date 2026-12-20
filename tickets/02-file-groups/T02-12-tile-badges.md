# T02-12: Tile and folder badges

- **Sub-plan:** 02 File groups
- **Depends on:** T02-11
- **Size:** S

## Goal

Show a group on file tiles from `variantCount`: `×N` in file grids, and `≈` on a folder-view location whose file has near matches.

## Context

- `client/src/lib/tag/FileTile.svelte`: props include `file: FileSummary` and `primaryFileId?: number | null`. It shows `×N` when `file.memberCount > 0` and `≈` when `primaryFileId != null`. It sets `data-file-id={primaryFileId ?? file.fileId}` and `data-location-file-id`.
- `client/src/lib/folders/FolderView.svelte`: passes `primaryFileId={entry.primaryFileId}` and selects `entry.primaryFileId ?? entry.file.fileId`.
- After T02-11: `FileSummary.variantCount`, `FileEntry.variantCount`, `FileEntry.locationId`.
- Component tests use `@testing-library/svelte` and must call `cleanup()` in `afterEach`.

## Steps

1. `FileTile.svelte`: replace the `primaryFileId` prop with `mode: 'file' | 'location'` (default `'file'`). In `'file'` mode, show `×{file.variantCount}` when `variantCount > 1`, with the title "N versions of this picture". In `'location'` mode, show `≈` when `variantCount > 1`, with the title "This picture has near matches". `data-file-id` is always `file.fileId`; remove `data-location-file-id`.
2. `FolderView.svelte`: pass `mode="location"` and a `file` whose `variantCount` is the entry's. Selection uses `entry.file.fileId`.
3. Remove any `// T02-12` notes from T02-11.

## Acceptance criteria

- [ ] A grid tile of a file with 3 content hashes shows `×3`; with 1, no badge.
- [ ] A folder tile of a location whose file has 2 content hashes shows `≈`.
- [ ] Selecting a folder tile selects its file id.

## Tests

- `client/src/lib/tag/FileTile.test.ts`: both modes and the no-badge case.
- `client/src/lib/folders/FolderView.test.ts` (if it exists): selection id.

## Verification

- `npm test -w client -- FileTile FolderView`, then `npm run ci`.

## Out of scope

- The file page and the viewer.
