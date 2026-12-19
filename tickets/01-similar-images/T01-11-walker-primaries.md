# T01-11: Database selection walker gives primaries

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-06
- **Size:** S

## Goal

Make the jobs that walk the database (LLM, decision, json-import) work on each group one time, through its primary, and let the similar images job get the file at each path.

## Context

- `server/src/JobModules/dbSelection.ts`: `DbSelectionWalker`, `DbSelectionEntry = { source: 'file'; path: string; fileId: number }`. It has `private seen = new Set<number>()` to give each file one time, and an `eachLocation` option that gives every location.
- Users: `JobModules/llm.ts`, `JobModules/decision.ts`, `JobModules/jsonImport.ts`, and `routes/librarySelection.ts`. They use `entry.path` and `entry.fileId`.
- `server/src/db/merge_operations.ts` (T01-06): `resolvePrimary`, `libraryHasMerges`.

## Steps

1. Change the entry type to `{ source: 'file'; path: string; fileId: number; locationFileId: number }`. `locationFileId` is the file at `path`. `fileId` is its primary.
2. Add a constructor option `resolvePrimaries?: boolean` (default `true`). When false, `fileId === locationFileId`.
3. Compute `libraryHasMerges` one time in the constructor. When it is false, skip the lookups.
4. The `seen` set holds `fileId` (the primary), so a group comes one time. With `eachLocation`, keep the current behavior (every location), with `fileId` resolved.
5. The selected file ids (`selection.fileIds`) also resolve.
6. Check each user. They need no change other than the type, because they tag `entry.fileId`. Add a comment in `llm.ts` and `decision.ts` that the image comes from the file at `entry.path` (which can be a member), and the tags go to `entry.fileId` (the primary).

## Acceptance criteria

- [ ] A directory with a primary and a member gives one entry with `fileId = primary`.
- [ ] A directory with only the member gives one entry with `fileId = primary` and `locationFileId = member`.
- [ ] `resolvePrimaries: false` gives the member as `fileId`.
- [ ] Existing walker tests pass unchanged except for the new field.

## Tests

- `server/src/JobModules/dbSelection.test.ts`: the acceptance criteria.

## Verification

- `npm test -w server -- dbSelection`, then `npm run ci`.

## Out of scope

- The disk walker (`SelectionWalker`).
