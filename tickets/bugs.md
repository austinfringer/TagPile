# Bugs

Found on 2026-12-26 during the documentation rework.

**Status** tells how far to trust an entry:

- **Confirmed**: checked in the code or seen in a test run.
- **Unverified**: found by reading the code. Nobody has reproduced it. Reproduce it with a test before you fix it.

## High: wrong or lost data

### 1. A missing location stays missing

- Status: Fixed.
- Where: `server/src/db/file_operations.ts` (`updateLocationLastSeen`, `moveLocation`).
- A scan sets `locations.missing = 1`. No code sets it back to `0`. A file that returns to its path stays missing, so database selections and content serving skip it.

### 2. Merge undo can leave a file with no locations

- Status: Fixed.
- Where: `server/src/db/merge_undo.ts` (`restoreFiles`).
- Merge, then detach or save over one of the merged locations, then undo. The undo moves the location back by id. The file that the detach or save over made keeps no location, which breaks the data model.

### 3. Merge undo can fail after a set is deleted

- Status: Fixed.
- Where: `server/src/db/merge_undo.ts`.
- The undo inserts `file_set_members` rows again. When the set is gone, the foreign key probably fails and the reply is `500`.

### 4. A scan of a deleted folder fails the job

- Status: Fixed.
- Where: `server/src/JobModules/selection.ts`, `server/src/JobModules/libraryScan.ts`.
- `lstatSync` throws on a selected directory that no longer exists. The scan does not mark its files missing.

### 21. Merge undo fails after a tag is deleted

- Status: Fixed.
- Where: `server/src/db/merge_undo.ts`.
- The undo inserted the tag instances, values, and exemplars of a deleted tag again, and the reply was `500`.

### 22. Merge undo fails after a third file is merged away

- Status: Fixed.
- Where: `server/src/db/merge_undo.ts`.
- The undo inserted a candidate row for a file that no longer exists, and the reply was `500`.

### 23. Merge undo fails after a user is deleted

- Status: Fixed.
- Where: `server/src/db/merge_undo.ts`.
- The undo inserted an exemplar again with a deleted user as its author, and the reply was `500`.

### 30. Merge undo can leave an empty set

- Status: Fixed.
- Where: `server/src/db/merge_undo.ts` (`restoreFiles`).
- The undo removes the kept file from all its sets, then puts back only the sets from before the merge. A set that held only the kept file stayed with no file.

## Medium: a feature does not work

### 5. The Libraries page rejects Windows root paths

- Status: Fixed.
- Where: `client/src/pages/LibrariesPage.svelte`.
- The form needs a path that starts with `/`, so `D:\Media` cannot be submitted.

### 6. A tag named like a file property is suggested without quotes

- Status: Fixed.
- Where: `server/src/db/search_operations.ts` (`quoteWord`).
- `quoteWord` does not quote tag names such as `size`, `type`, `set`, or `dir`. The search then reads the suggestion as file information. The client `quoteTagName` does quote them.

### 7. The client shows only one library

- Status: Fixed.
- Where: `client/src/pages/FileDetailPage.svelte`, `BrowsePage.svelte`, `TagPage.svelte`.
- The file page gets no library id and uses the active or first library, so a file of another library gets `404`. The Browse and Tag pages show only the first library.

### 8. Quick apply leaves new tags after a rejected apply

- Status: Fixed.
- Where: `client/src/lib/tag/QuickApplyBar.svelte`.
- The bar creates the missing tags before it checks the limit of 50 operations.

### 9. The Anchor value kind can never be saved

- Status: Fixed.
- Where: `client/src/lib/tag/AddValueModal.svelte`.
- The dialog offers **Anchor**, but cannot save it.

### 10. The tag page can discard unsaved edits

- Status: Fixed.
- Where: `client/src/pages/TagDetailPage.svelte`.
- The page reloads on each relationship change, also one from another window. The reload replaces unsaved alias and value edits.

### 11. A merge message can name the wrong direction

- Status: Fixed.
- Where: `client/src/lib/jobs/similarImages/SimilarImagesDetails.svelte`.
- The page sends no cover, so the server chooses the file that stays. The message "Merged B into A" can be wrong.

### 12. A failed relationship delete shows nothing

- Status: Fixed.
- Where: `client/src/lib/contextmenu/contextmenu.svelte.ts` (`deleteRelationship`).
- The function drops every error.

### 13. The file picker changes the state of its host page

- Status: Fixed.
- Where: `client/src/lib/browse/FileBrowser.svelte`, `BrowseFilesModal.svelte`.
- Without a `stateKey`, `FileBrowser` still writes `tagpile.browse` and `tagpile.viewMode`. The folder mode of the picker also reads and writes `?path=` in the URL of the host page.

### 50. The Edit tag dialog discards unsaved edits

- Status: Fixed.
- Where: `client/src/lib/tag/EditTagModal.svelte`.
- A save of one alias or a new alias loads the tag again. The load replaced the unsaved text in the other alias and value rows.

## Low

### 14. A bad JSON body gets `500`

- Status: Fixed.
- Where: `server/src/app.ts` (error handler).
- A malformed or too large body gets `500` in place of `400` or `413`.

### 15. Invitation redemption does not log unexpected errors

- Status: Fixed.
- Where: `server/src/routes/invitationRedemption.ts`.
- The route turns an unexpected error into `500` and writes no log.

### 16. Save over keeps a cover that moved away

- Status: Fixed.
- Where: `server/src/db/file_operations.ts` (`moveLocation`).
- The old file keeps `cover_location_id` for a location of another file. Display ignores it, but `GET /api/files/:id` returns it.

### 17. A deleted file can leave an empty set

- Status: Fixed.
- Where: `server/src/db/file_operations.ts` (`deleteFile`).
- Only `removeFromSet` deletes an empty set.

### 18. The folder list total changes between pages

- Status: Fixed.
- Where: `server/src/db/folder_operations.ts` (`listFolder` with `sets`).
- A page with only directories counts ungrouped files in `total`. Later pages count set entries.

### 19. Folder sort and previews differ for a file with several locations

- Status: Fixed.
- Where: `server/src/db/folder_operations.ts`.
- Files sort by whole-file values, but directories sort by sums for each location. The default folder previews can repeat a file id.
- Only the repeated preview was a defect. The sort difference is the documented rule (`docs/server/search.md`, Folder listing): a folder sorts by what is below it, and a file sorts as in search.

### 40. A URL with a bad percent escape gets `500`

- Status: Fixed.
- Where: `server/src/app.ts` (error handler).
- A path parameter such as `%E0%A4%A` makes the router throw `URIError`, and the reply was `500`.

### 41. A tag value with a space cannot be searched as a tag

- Status: Confirmed (test run). Needs a decision on the query syntax.
- Where: `server/src/db/search_operations.ts` (`tokenize`, `completeTagWord`).
- After `actor:#`, autocomplete suggests `"big cat"`, and `actor:#"big cat"` is a syntax error. Without `#`, a quoted value matches text only.

### 60. Quick apply leaves new tags after a number that is too large

- Status: Fixed.
- Where: `client/src/lib/tag/quickApply.ts` (`parseQuickApply`).
- A number such as `1e999` became `Infinity`. The server rejected the apply after the bar created the missing tags.

### 61. The candidate list is out of date after a merge

- Status: Fixed.
- Where: `client/src/lib/jobs/similarImages/SimilarImagesDetails.svelte`.
- A merge can move or delete other candidate pairs. The list kept the old rows, and an action on one failed.

## Tests

### 20. The similar-images end-to-end test fails

- Status: Fixed.
- Where: `e2e/tests/similar-images.spec.ts`, "a re-encoded image merges into one file with two locations".
- In the folder view, the test does not get the 3 tiles that it expects.
- Cause: the test was out of date. Since the sets change, the folder view shows a file with several paths in one folder as one tile. The test and `README.md` still expected one tile for each path.

## Questions

These can be intended. Decide before you change them.

- The LLM API key also goes to `decisionBaseUrl`, which defaults to OpenRouter, also when the key is for another provider.
- Each library member, also a viewer, can see the endpoint URL and the file paths in the status of a job.
- `fileHasLocationInLibrary` checks only `files.library_id`, not that a location exists.
- `typeOf` and `setType` in `client/src/lib/browse/query.ts` appear to have no use outside tests.
