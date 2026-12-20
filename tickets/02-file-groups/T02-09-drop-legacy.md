# T02-09: Remove the merge module; migration `0009_drop_legacy`

- **Sub-plan:** 02 File groups
- **Depends on:** T02-08
- **Size:** M

## Goal

Delete the code and schema of sub-plan 01's groups and the legacy columns. After this ticket the schema is the final shape in PLAN 3.3.

## Context

- Read `tickets/02-file-groups/PLAN.md` section 3.3 (final shape).
- To delete: `server/src/db/merge_operations.ts` and its test, `server/src/db/fingerprint_operations.ts` and its test. Check for other importers first (`grep -rn "merge_operations\|fingerprint_operations" server/src`).
- Legacy schema: `files.file_hash`, `files.size`, `locations.previous_file_id`, tables `file_merges` and `image_fingerprints`. `similar_candidates` stays.
- `server/src/db/file_operations.ts`: `createFile(db, libraryId, fileHash, size)` writes the legacy columns. `fileRecord` has `file_hash` and `size`.
- `server/src/db/group_operations.ts` `detachLocation` writes the legacy columns through `createFile`.
- `ALTER TABLE ... DROP COLUMN` fails on a column with a foreign key (`previous_file_id`). Rebuild `files` and `locations` with `disableForeignKeys: true` (the runner option from T02-02).

## Steps

1. Append migration `0009_drop_legacy` (`disableForeignKeys: true`):
   - Rebuild `files` without `file_hash` and `size`.
   - Rebuild `locations` without `previous_file_id`.
   - Create all their indexes again (list them from `migrations.ts`).
   - `DROP TABLE file_merges; DROP TABLE image_fingerprints;`.
2. `createFile(db, libraryId)`; remove the hash and size arguments in all callers (`libraryScan.ts`, `group_operations.ts`, `test/helpers.ts`, tests). Remove `file_hash` and `size` from `fileRecord`.
3. Delete `merge_operations.ts`, `fingerprint_operations.ts`, and their tests.
4. Update upgrade tests in `server/src/db/index.test.ts` that list migration names (use `namesFrom`).

## Acceptance criteria

- [ ] `grep -rn "file_merges\|image_fingerprints\|previous_file_id\|file_hash" server/src` finds only migrations and migration tests.
- [ ] A fresh database matches PLAN 3.3.
- [ ] Upgrade from `0007` through `0008` and `0009` keeps tags, values, exemplars, and counts.
- [ ] `npm run ci` passes.

## Tests

- `server/src/db/index.test.ts`: upgrade through `0009` with seeded data; the schema has no legacy columns.

## Verification

- `npm test -w server`, then `npm run ci`.

## Out of scope

- Client changes.
