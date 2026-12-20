# T02-01: Test seed helpers

- **Sub-plan:** 02 File groups
- **Depends on:** none
- **Size:** M (many test files, but each change is mechanical)

## Goal

Move every server test that creates files to two helpers in `server/src/test/helpers.ts`. The next ticket changes the schema of `files` and `locations`. After this ticket, it changes the helpers, not about 80 call sites. This ticket changes no production code and no test behavior.

## Context

- Tests now create files in two ways:
  - `createFile(db, hash, size)` and `createLocation(db, path, libraryId, fileId, metadata?)` from `server/src/db/file_operations.ts`.
  - Raw SQL: `INSERT INTO files ...` and `INSERT INTO locations ...`.
- Find them: `grep -rln "createFile(\|INSERT INTO files\|INSERT INTO locations" server/src --include=*.test.ts`. The list includes `db/library_operations.test.ts`, `routes/files.test.ts`, `db/search_operations.test.ts`, `routes/libraryFiles.test.ts`, `db/merge_operations.test.ts`, `db/folder_operations.test.ts`, `routes/libraryTags.test.ts`, `routes/librarySelection.test.ts`, `routes/libraryFolders.test.ts`, `db/tagging_operations.test.ts`, `routes/libraryMerges.test.ts`, `db/exemplar_operations.test.ts`, `JobModules/selection.test.ts`, `JobModules/libraryScan.test.ts`, `routes/previews.test.ts`, `db/tag_transfer.test.ts`, `db/index.test.ts`, `db/fingerprint_operations.test.ts`, `db/file_operations.test.ts`, `JobModules/similarImages.test.ts`, `JobModules/dbSelection.test.ts`.
- `locationMetadata(path, birthtimeMs, mtimeMs)` in `file_operations.ts` gives `extension`, `type`, `created_at`, and `modified_at`.
- `db/index.test.ts` tests migrations with raw SQL on old schemas. Do not change SQL that runs before the newest migration (it tests old shapes).

## Steps

1. In `server/src/test/helpers.ts`, add:

   ```ts
   export type SeedFile = {
     libraryId: number;
     path: string;
     /** Default: `hash-<libraryId>-<path>`. */
     hash?: string;
     /** Default: 1. */
     size?: number;
     /** Default: locationMetadata(path, 0, 0). Pass null for no metadata. */
     metadata?: LocationMetadata | null;
     missing?: boolean;
   };

   /** Creates a file and its first location. Returns the file id. */
   export function seedFile(db: Db, seed: SeedFile): number;

   /** Adds a location to an existing file. Returns the location id. */
   export function seedLocation(db: Db, fileId: number, seed: SeedFile): number;
   ```

   Implement them with `createFile` and `createLocation` from `file_operations.ts`. For `missing: true`, call `updateLocationMissing`. `seedFile` must reuse an existing file when the hash already exists (`getFileByHash`), because today one hash is one global file. Write a comment that says this reuse goes in T02-02.

2. Change each test from the list to use `seedFile` and `seedLocation`. Keep the hashes and sizes that a test checks. A test that puts the same bytes in two libraries now calls `seedFile` two times with the same `hash`; keep that, and mark the test with `// T02-02: one file per library`.
3. Where a test uses raw `INSERT INTO files` or `INSERT INTO locations` against the current schema, use the helpers. Keep raw SQL only in migration tests on old schemas.
4. Leave `createFile` and `createLocation` in production code unchanged.

## Acceptance criteria

- [ ] `grep -rn "createFile(" server/src --include=*.test.ts` finds only `file_operations.test.ts` and `libraryScan.test.ts` tests that test `createFile` itself (if any).
- [ ] No test outside `db/index.test.ts` uses `INSERT INTO files` or `INSERT INTO locations`.
- [ ] The number of server tests does not change, and all pass.

## Tests

- `server/src/test/helpers.ts` has no own test file. The changed tests cover it.

## Verification

- `npm test -w server`, then `npm run ci`.

## Out of scope

- Schema or production code changes.
- Client or E2E tests.
