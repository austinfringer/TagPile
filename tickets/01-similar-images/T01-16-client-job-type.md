# T01-16: Client job type and review list

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-12, T01-15
- **Size:** M

## Goal

Let users start the similar images job from the jobs UI and in automations, and review the pending candidates on the job page.

## Context

- `client/src/lib/jobs/registry.ts`: `registerJobType(type, definition)` with `label`, `selection`, `minimumVisibility`, `Options`, `describe`, `counters`, and optional `Details` (see `JobOptionProps`, `JobDetailsProps`).
- Copy the structure of `client/src/lib/jobs/decision/` (`index.ts`, `DecisionOptions.svelte`, `DecisionDetails.svelte`). Import the new type in `client/src/lib/jobs/index.ts`.
- Options forms get `libraryId` and `initial`, and emit the options without the library and the selection.
- Server counters (T01-12): `filesSeen`, `fingerprinted`, `alreadyFingerprinted`, `skippedNoFingerprint`, `unreadable`, `merged`, `candidatesAdded`.
- API (T01-15): `fetchSimilarCandidates`, `mergeCandidate`, `rejectCandidate`.
- Thumbnails: use `FileTile` (`client/src/lib/tag/FileTile.svelte`) or the preview store (`lib/previews.svelte.ts`, `ensurePreviews`).
- Shared components: do not write new tab rows or suggestion lists.

## Steps

1. Create `client/src/lib/jobs/similarImages/index.ts`: label "Similar images", `selection: { directories: true, files: true }`, `minimumVisibility: () => 'editors'`, `describe` (library, the two distances, selection), `counters` (the list above with labels).
2. Create `SimilarImagesOptions.svelte`: number inputs for "Merge at distance" (`autoMergeDistance`, 0–7, default 2) and "Review up to distance" (`reviewDistance`, 0–7, default 6, not below the first), and a "Recheck files that have a fingerprint" checkbox. Explain in one line that a lower distance means a closer match.
3. Create `SimilarImagesDetails.svelte`: a paged list (50 at a time) of pending candidates of the job's library. Each row: both thumbnails side by side, file names, distance, **Merge** and **Not similar** buttons. Remove a row after a successful action, call `notifyRelationshipChanged()` (`lib/contextmenu/contextmenu.svelte.ts`), and show a toast (`showToast`). Add `data-context="file"` with `data-file-id` and `data-file-name` on each thumbnail.
4. Import the type in `client/src/lib/jobs/index.ts`.

## Acceptance criteria

- [ ] The job type shows in the new-job form and in `AutomationModal`.
- [ ] The options form emits valid options and blocks `reviewDistance < autoMergeDistance`.
- [ ] The details list loads candidates, merges, and rejects.

## Tests

- `client/src/lib/jobs/similarImages/SimilarImagesOptions.test.ts` and `SimilarImagesDetails.test.ts` with `@testing-library/svelte` (call `cleanup()` in `afterEach`), fake `fetch`.

## Verification

- `npm test -w client -- similarImages`, then `npm run ci`.

## Out of scope

- File tiles and the file page.
