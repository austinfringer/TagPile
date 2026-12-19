# T01-01: Migration `0008_similar_images`

- **Sub-plan:** 01 Similar image detection
- **Depends on:** none
- **Size:** S

## Goal

Add the three tables of similar image detection: `image_fingerprints`, `file_merges`, and `similar_candidates`. No code uses them yet.

## Context

- `server/src/db/migrations.ts`: an append-only list of `{ name, sql }` entries. The last entry is `0007_llm_job_type`. Never edit, reorder, or remove a released migration.
- `server/src/db/index.test.ts`: migration tests.
- AGENTS.md: "Test a migration against a database with data made by the previous migrations, not only an empty one."
- Terms: a **fingerprint** is the 64-bit perceptual hash of a file, stored as two unsigned 32-bit halves. A **group** is a primary file plus member files in one library. `file_merges` has one row for each **member**; a file with no row is its own primary.

## Steps

1. Append this entry to the migration list in `server/src/db/migrations.ts`:

   ```sql
   -- name: 0008_similar_images
   CREATE TABLE image_fingerprints (
     file_id INTEGER PRIMARY KEY REFERENCES files (file_id) ON DELETE CASCADE,
     algo INTEGER NOT NULL,
     phash_hi INTEGER NOT NULL,
     phash_lo INTEGER NOT NULL,
     width INTEGER NOT NULL,
     height INTEGER NOT NULL
   );

   CREATE TABLE file_merges (
     library_id INTEGER NOT NULL REFERENCES libraries (library_id) ON DELETE CASCADE,
     file_id INTEGER NOT NULL REFERENCES files (file_id) ON DELETE CASCADE,
     primary_file_id INTEGER NOT NULL REFERENCES files (file_id),
     distance INTEGER,
     merged_by TEXT REFERENCES users (id) ON DELETE SET NULL,
     merged_at TEXT NOT NULL,
     PRIMARY KEY (library_id, file_id)
   );
   CREATE INDEX idx_file_merges_primary ON file_merges (library_id, primary_file_id);

   CREATE TABLE similar_candidates (
     library_id INTEGER NOT NULL REFERENCES libraries (library_id) ON DELETE CASCADE,
     file_a INTEGER NOT NULL REFERENCES files (file_id) ON DELETE CASCADE,
     file_b INTEGER NOT NULL REFERENCES files (file_id) ON DELETE CASCADE,
     distance INTEGER NOT NULL,
     status TEXT NOT NULL CHECK (status IN ('pending', 'rejected')),
     created_at TEXT NOT NULL,
     PRIMARY KEY (library_id, file_a, file_b),
     CHECK (file_a < file_b)
   );
   CREATE INDEX idx_similar_candidates_b ON similar_candidates (library_id, file_b);
   ```

2. Add SQL comments in the migration that explain: `primary_file_id` has no cascade on purpose, because `deleteOrphanFiles` must promote a member before a primary goes; and the hash halves are two columns because better-sqlite3 loses precision above 2^53.

## Acceptance criteria

- [ ] A new database has the three tables and the two indexes.
- [ ] A database made by migrations `0001` to `0007`, with a library, files, locations, and tags, migrates to `0008` with its data unchanged.
- [ ] Deleting a file removes its `image_fingerprints` row, its `file_merges` row as a member, and its candidate rows.
- [ ] A candidate with `file_a >= file_b` is rejected.

## Tests

- `server/src/db/index.test.ts`: the cases of the acceptance criteria. Use `createTestDb()` from `server/src/test/helpers.ts` for the new database, and run the migrations up to `0007` by hand for the upgrade case (follow the existing upgrade tests in the file).

## Verification

- `npm test -w server -- index`, then `npm run ci`.

## Out of scope

- Any code that reads or writes the tables.
