# T01-17: File tile badges and primary ids

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-15
- **Size:** M

## Goal

Show on a file tile that it is a group or a member of a group, and make tag actions, the selection, and the context menu of a member tile act on the group's primary.

## Context

- `client/src/lib/tag/FileTile.svelte`: props `file: FileSummary`, `selected`, `missing`, `size`, `onclick`, `ondblclick`. It sets `data-context="file"`, `data-file-id`, and `data-file-name` (line ~86).
- Users of `FileTile`: `lib/browse/FileBrowser.svelte`, `lib/folders/FolderView.svelte`, `lib/folders/FolderTile.svelte`, `lib/tag/ExemplarsSection.svelte`, `pages/TagPage.svelte`.
- `FileSummary.memberCount` (search results) and `FileEntry.primaryFileId` (folder view) come from T01-13 and T01-15.
- Folder view rule: each location is one entry. A member's tile shows **the member's own preview** (the bytes at that path). Tags, selection, and the context menu use the primary.
- The server also resolves every write (T01-10), so this ticket is for a correct UI, not for data safety.
- Styles: `<style lang="scss">`, variables from `client/src/styles/_variables.scss`.

## Steps

1. Add an optional prop `primaryFileId?: number | null` to `FileTile`.
2. Badges:
   - `file.memberCount > 0`: a small corner badge `×N` with N = `memberCount + 1`, title "N copies of this image".
   - `primaryFileId` set: a small corner badge `≈`, title "A copy of another file. Tags are shared with its group."
3. `data-file-id` is `primaryFileId ?? file.fileId`. The preview and the content stay on `file.fileId`. Add `data-location-file-id={file.fileId}` when `primaryFileId` is set.
4. In `FolderView.svelte` (and `FolderTile.svelte` if it renders file entries), pass `primaryFileId` from the entry. When the user selects a member tile, put the primary id in the selection.
5. The open action (double-click or Enter) opens the viewer on the member's content. The file page link goes to `/files/<member id>`.

## Acceptance criteria

- [ ] With no merges, tiles look and act as before.
- [ ] A group tile in Browse shows `×N`.
- [ ] A member tile in the folder view shows its own preview, the `≈` badge, and puts the primary id in the selection.
- [ ] The tag context menu on a member tile tags the group.

## Tests

- `client/src/lib/tag/FileTile.test.ts` (create it if missing): badges and `data-file-id` for the three cases.
- `client/src/lib/folders/` component test for the selection of a member, if a folder view test exists; else a unit test on the selection helper.

## Verification

- `npm test -w client -- FileTile folders`, then `npm run ci`.

## Out of scope

- The file page and the viewer.
