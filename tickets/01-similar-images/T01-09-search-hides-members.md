# T01-09: Search and tag counts hide members

- **Sub-plan:** 01 Similar image detection
- **Depends on:** T01-06
- **Size:** M

## Goal

Make search show each group one time (as its primary), and make location metadata terms match a group when any file of the group matches. When a library has no merges, the SQL must not change.

## Context

- Read `tickets/01-similar-images/PLAN.md` section 3.6.
- `server/src/db/search_operations.ts`:
  - `compileSearch(db, query, libraryId)` compiles terms to SQL on `files`. Location metadata terms (`type`, `extension`, `created_at`, `modified_at`) read `locations`. Find the code that compiles them (search for `locations` in the file).
  - `search(db, query, libraryId, opts)` builds the `WHERE` and the count. With no terms, the count uses `SELECT COUNT(DISTINCT file_id) FROM locations WHERE library_id = ?`.
  - `tagCountsForQuery` and `tagCountsForFiles`.
  - AGENTS.md: keep tag value subqueries uncorrelated; a correlated subquery runs once per file.
- `server/src/db/merge_operations.ts` (T01-06): `libraryHasMerges`, `resolvePrimaries`.
- Members hold no tags, so tag terms need no change.
- `server/src/db/folder_operations.ts` uses `compileSearch` for the folder `q` filter. Folder entries stay one for each location; do not hide members there.

## Steps

1. Add `merged: boolean` to the compile context (`Ctx`) and set it from `libraryHasMerges` in `compileSearch`.
2. When `merged` is true, compile each location metadata term to `files.file_id IN (SELECT COALESCE(m.primary_file_id, l.file_id) FROM locations l LEFT JOIN file_merges m ON m.library_id = l.library_id AND m.file_id = l.file_id WHERE l.library_id = ? AND <predicate on l>)`. When false, keep the current SQL unchanged.
3. In `search`, when the library has merges, add `files.file_id NOT IN (SELECT file_id FROM file_merges WHERE library_id = ?)` to the `WHERE`, and do not use the no-term count shortcut (or subtract the member count from it).
4. `sort:` terms on `created_at` and `modified_at` read the primary's locations only. Leave a comment that says so.
5. `tagCountsForQuery` has a no-term path that reads `SELECT file_id FROM locations WHERE library_id = ?`. Check that a member there cannot change a count or a total (members hold no tags, but check any total it returns), and filter members out when the library has merges if it can.
6. In `tagCountsForFiles`, map the ids with `resolvePrimaries` and remove duplicates first.
7. In the folder view, a member location must still pass the `q` filter when its group matches. Check how `folder_operations.ts` applies `compiled.where` to the file of each location, and make it test the primary (for example `COALESCE(m.primary_file_id, l.file_id)` with the same LEFT JOIN) when the library has merges.

## Acceptance criteria

- [ ] With no merges, the SQL of `search` and `compileSearch` is the same string as before (test it).
- [ ] With a group (A primary, B member): an empty query returns A and not B; `total` counts 1.
- [ ] A tag on the group: `tag` returns A only.
- [ ] B is a `.png`, A is a `.jpg`: `extension:png` returns A.
- [ ] `tagCountsForQuery` counts the group one time. `tagCountsForFiles([A, B])` counts it one time.
- [ ] The folder view with `q = tag` lists both the location of A and the location of B.

## Tests

- `server/src/db/search_operations.test.ts` and `server/src/db/folder_operations.test.ts`: the acceptance criteria. Create the group with `mergeFiles` (T01-07) if merged, or insert the `file_merges` row by hand.

## Verification

- `npm test -w server -- search_operations folder_operations`, then `npm run ci`.

## Out of scope

- Route changes. Badges.
