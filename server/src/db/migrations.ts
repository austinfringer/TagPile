/**
 * Ordered list of schema migrations. Append new entries; never edit or reorder
 * existing ones once they have shipped.
 */
export interface Migration {
  name: string;
  sql: string;
}

export const migrations: Migration[] = [
  {
    name: '0001_init',
    sql: `
      CREATE TABLE IF NOT EXISTS meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        email TEXT,
        password_hash TEXT NOT NULL,
        is_admin BOOLEAN NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS refresh_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token_hash TEXT UNIQUE NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked BOOLEAN NOT NULL DEFAULT 0,
        replaces TEXT,
        FOREIGN KEY (replaces) REFERENCES refresh_tokens (id),
        FOREIGN KEY (user_id) REFERENCES users (id)
      );

      CREATE TABLE IF NOT EXISTS invitations (
        id TEXT PRIMARY KEY,
        code_hash TEXT UNIQUE NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked BOOLEAN NOT NULL DEFAULT 0,
        used BOOLEAN NOT NULL DEFAULT 0,
        is_admin BOOLEAN NOT NULL DEFAULT 0,
        issuer_id TEXT,
        claimant_id TEXT,
        FOREIGN KEY (issuer_id) REFERENCES users (id),
        FOREIGN KEY (claimant_id) REFERENCES users (id)
      );


      -- A library is a workspace: exactly one root directory, its own members and its own
      -- tag vocabulary. Libraries may not nest (enforced in library_operations.ts).
      CREATE TABLE libraries (
        library_id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        root_path TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE roles (
        role_id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        can_read BOOLEAN NOT NULL DEFAULT 0,
        can_create_tag BOOLEAN NOT NULL DEFAULT 0,
        can_tag_files BOOLEAN NOT NULL DEFAULT 0,
        can_manage_library BOOLEAN NOT NULL DEFAULT 0
      );
      INSERT INTO roles (name, can_read, can_create_tag, can_tag_files, can_manage_library) VALUES
        ('owner',  1, 1, 1, 1),
        ('editor', 1, 1, 1, 0),
        ('viewer', 1, 0, 0, 0);

      CREATE TABLE library_members (
        library_id INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        role_id INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (library_id, user_id),
        FOREIGN KEY (library_id) REFERENCES libraries (library_id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        FOREIGN KEY (role_id) REFERENCES roles (role_id)
      );

      CREATE TABLE IF NOT EXISTS invitation_library_members (
        invitation_id TEXT NOT NULL,
        library_id INTEGER NOT NULL,
        role_id INTEGER NOT NULL,
        PRIMARY KEY (invitation_id, library_id),
        FOREIGN KEY (invitation_id) REFERENCES invitations (id) ON DELETE CASCADE,
        FOREIGN KEY (library_id) REFERENCES libraries (library_id) ON DELETE CASCADE,
        FOREIGN KEY (role_id) REFERENCES roles (role_id)
      );

      -- Content identity, global across libraries: one row per distinct hash.
      -- Which libraries can see a file is derived from its locations.
      CREATE TABLE files (
        file_id INTEGER PRIMARY KEY,
        file_hash TEXT NOT NULL UNIQUE,
        size INTEGER NOT NULL
      );

      -- A path (relative to the library root) at which a file's content was found.
      -- extension/type/created_at/modified_at are the location's file metadata, written by
      -- the scan; search selectors (type:image, extension:png, created_at:>...) read them.
      -- NULL until a scan with a stat-capable fs records them.
      CREATE TABLE locations (
        location_id INTEGER PRIMARY KEY,
        file_id INTEGER NOT NULL,
        library_id INTEGER NOT NULL,
        path TEXT NOT NULL,
        last_seen INTEGER NOT NULL,
        missing BOOLEAN NOT NULL DEFAULT 0,
        previous_file_id INTEGER,
        extension TEXT,
        type TEXT,
        created_at INTEGER,
        modified_at INTEGER,
        UNIQUE (library_id, path),
        FOREIGN KEY (file_id) REFERENCES files (file_id) ON DELETE CASCADE,
        FOREIGN KEY (library_id) REFERENCES libraries (library_id) ON DELETE CASCADE,
        FOREIGN KEY (previous_file_id) REFERENCES files (file_id) ON DELETE SET NULL
      );
      CREATE INDEX idx_locations_file_id ON locations (file_id);

      CREATE TABLE tags (
        tag_id INTEGER PRIMARY KEY,
        library_id INTEGER NOT NULL,
        is_category BOOLEAN NOT NULL DEFAULT 0,
        -- Number of file instances (file_tag_relationships rows) of this tag. Maintained
        -- by tagFile/untagFile so usage and autocomplete need no recount. Tag-on-tag
        -- relationships are not counted.
        file_count INTEGER NOT NULL DEFAULT 0,
        -- UI color, a CSS color string such as "#ff8800". NULL means the default color.
        color TEXT,
        -- Wiki-style markdown writeup for the tag page.
        wiki_text TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (library_id) REFERENCES libraries (library_id) ON DELETE CASCADE
      );

      -- library_id is denormalized from tags so name lookups need no join. Alias text is
      -- unique among siblings only (docs/tags.md): the write path checks it, not the db.
      CREATE TABLE aliases (
        alias_id INTEGER PRIMARY KEY,
        tag_id INTEGER NOT NULL,
        library_id INTEGER NOT NULL,
        text TEXT NOT NULL,
        is_primary BOOLEAN NOT NULL DEFAULT 0,
        is_shorthand BOOLEAN NOT NULL DEFAULT 0,
        FOREIGN KEY (tag_id) REFERENCES tags (tag_id) ON DELETE CASCADE,
        FOREIGN KEY (library_id) REFERENCES libraries (library_id) ON DELETE CASCADE
      );
      CREATE INDEX idx_aliases_library_text ON aliases (library_id, text);
      CREATE INDEX idx_aliases_tag_id ON aliases (tag_id);
      CREATE UNIQUE INDEX idx_aliases_primary ON aliases (tag_id) WHERE is_primary = 1;

      CREATE TABLE file_tag_relationships (
        file_id INTEGER NOT NULL,
        tag_id INTEGER NOT NULL,
        PRIMARY KEY (file_id, tag_id),
        FOREIGN KEY (file_id) REFERENCES files (file_id) ON DELETE CASCADE,
        FOREIGN KEY (tag_id) REFERENCES tags (tag_id) ON DELETE CASCADE
      );
      CREATE INDEX idx_ftr_tag_id ON file_tag_relationships (tag_id);

      CREATE TABLE file_tag_values (
        value_id INTEGER PRIMARY KEY,
        file_id INTEGER NOT NULL,
        tag_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        FOREIGN KEY (file_id, tag_id) REFERENCES file_tag_relationships (file_id, tag_id) ON DELETE CASCADE
      );
      CREATE INDEX idx_ftv_file_tag ON file_tag_values (file_id, tag_id);
      CREATE INDEX idx_ftv_tag_id ON file_tag_values (tag_id);

      CREATE TABLE file_tag_value_anchor (
        value_id INTEGER PRIMARY KEY REFERENCES file_tag_values (value_id) ON DELETE CASCADE,
        t_start REAL, t_end REAL,
        rx REAL, ry REAL, rw REAL, rh REAL
      );

      CREATE TABLE file_tag_value_text (
        value_id INTEGER PRIMARY KEY REFERENCES file_tag_values (value_id) ON DELETE CASCADE,
        text_value TEXT NOT NULL
      );

      CREATE TABLE file_tag_value_number (
        value_id INTEGER PRIMARY KEY REFERENCES file_tag_values (value_id) ON DELETE CASCADE,
        num_value REAL NOT NULL
      );

      CREATE TABLE file_tag_value_tag (
        value_id INTEGER PRIMARY KEY REFERENCES file_tag_values (value_id) ON DELETE CASCADE,
        file_id INTEGER NOT NULL,
        ref_tag_id INTEGER NOT NULL,
        FOREIGN KEY (file_id, ref_tag_id) REFERENCES file_tag_relationships (file_id, tag_id) ON DELETE CASCADE
      );


      CREATE TABLE tag_tag_relationships (
        subject_tag_id INTEGER NOT NULL,
        tag_id INTEGER NOT NULL,
        PRIMARY KEY (subject_tag_id, tag_id),
        CHECK (subject_tag_id <> tag_id),
        FOREIGN KEY (subject_tag_id) REFERENCES tags (tag_id) ON DELETE CASCADE,
        FOREIGN KEY (tag_id) REFERENCES tags (tag_id) ON DELETE CASCADE
      );
      CREATE INDEX idx_ttr_tag_id ON tag_tag_relationships (tag_id);

      CREATE TABLE tag_tag_values (
        value_id INTEGER PRIMARY KEY,
        subject_tag_id INTEGER NOT NULL,
        tag_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        FOREIGN KEY (subject_tag_id, tag_id) REFERENCES tag_tag_relationships (subject_tag_id, tag_id) ON DELETE CASCADE
      );
      CREATE INDEX idx_ttv_subject_tag_id ON tag_tag_values (subject_tag_id);
      CREATE INDEX idx_ttv_tag_id ON tag_tag_values (tag_id);
      -- At most one parent value and one component value per instance.
      CREATE UNIQUE INDEX idx_ttv_structural ON tag_tag_values (subject_tag_id, tag_id, kind)
        WHERE kind IN ('parent', 'component');

      CREATE TABLE tag_tag_value_text (
        value_id INTEGER PRIMARY KEY REFERENCES tag_tag_values (value_id) ON DELETE CASCADE,
        text_value TEXT NOT NULL
      );

      CREATE TABLE tag_tag_value_number (
        value_id INTEGER PRIMARY KEY REFERENCES tag_tag_values (value_id) ON DELETE CASCADE,
        num_value REAL NOT NULL
      );

      -- The component tag is the instance's tag_id; the payload holds the flags.
      CREATE TABLE tag_tag_value_component (
        value_id INTEGER PRIMARY KEY REFERENCES tag_tag_values (value_id) ON DELETE CASCADE,
        recursive BOOLEAN NOT NULL DEFAULT 0,
        attributed BOOLEAN NOT NULL DEFAULT 0
      );

      CREATE TABLE tag_tag_value_tag (
        value_id INTEGER PRIMARY KEY REFERENCES tag_tag_values (value_id) ON DELETE CASCADE,
        subject_tag_id INTEGER NOT NULL,
        ref_tag_id INTEGER NOT NULL,
        FOREIGN KEY (subject_tag_id, ref_tag_id) REFERENCES tag_tag_relationships (subject_tag_id, tag_id) ON DELETE CASCADE
      );

      -- subject_tag_id is copied from the base row so the index can allow one primary
      -- parent per tag.
      CREATE TABLE tag_tag_value_parent (
        value_id INTEGER PRIMARY KEY REFERENCES tag_tag_values (value_id) ON DELETE CASCADE,
        subject_tag_id INTEGER NOT NULL,
        is_primary BOOLEAN NOT NULL DEFAULT 0
      );
      CREATE UNIQUE INDEX idx_ttv_parent_primary ON tag_tag_value_parent (subject_tag_id) WHERE is_primary = 1;

      -- Transitive closure over "parent" values: a self row per tag, plus one row per
      -- reachable descendant. No depth column: in a DAG one pair can have more than one depth.
      CREATE TABLE tag_ancestors (
        ancestor_id INTEGER NOT NULL,
        descendant_id INTEGER NOT NULL,
        PRIMARY KEY (ancestor_id, descendant_id),
        FOREIGN KEY (ancestor_id) REFERENCES tags (tag_id) ON DELETE CASCADE,
        FOREIGN KEY (descendant_id) REFERENCES tags (tag_id) ON DELETE CASCADE
      );
      CREATE INDEX idx_tag_ancestors_descendant ON tag_ancestors (descendant_id);


      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        user_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        options TEXT CHECK (options IS NULL OR json_valid(options)),
        status_data TEXT CHECK (status_data IS NULL OR json_valid(status_data)),
        error TEXT,
        FOREIGN KEY (user_id) REFERENCES users (id)
      );
    `,
  },
  {
    name: '0002_automations',
    sql: `
      CREATE TABLE automations (
        id TEXT PRIMARY KEY,
        library_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        job_type TEXT NOT NULL,
        -- Job options without libraryId and selection; the server adds those when it starts the job.
        options TEXT NOT NULL CHECK (json_valid(options)),
        -- Saved default selection: { directories, ignorePaths }. NULL or empty directories: the run must give one.
        selection TEXT CHECK (selection IS NULL OR json_valid(selection)),
        visibility TEXT NOT NULL
          CHECK (visibility IN ('private', 'admins', 'owners', 'editors', 'members')),
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (library_id, name),
        FOREIGN KEY (library_id) REFERENCES libraries (library_id) ON DELETE CASCADE,
        FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
      );
      CREATE INDEX idx_automations_library ON automations (library_id);

      ALTER TABLE jobs ADD COLUMN automation_id TEXT
        REFERENCES automations (id) ON DELETE SET NULL;
    `,
  },
  {
    name: '0003_folder_previews',
    sql: `
      -- Files a user pinned as the preview of a folder. path is root-relative in the stored
      -- form (Path.sep), '' for the library root. Pins replace the default previews.
      CREATE TABLE folder_previews (
        library_id INTEGER NOT NULL,
        path TEXT NOT NULL,
        file_id INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (library_id, path, file_id),
        FOREIGN KEY (library_id) REFERENCES libraries (library_id) ON DELETE CASCADE,
        FOREIGN KEY (file_id) REFERENCES files (file_id) ON DELETE CASCADE
      );
    `,
  },
  {
    name: '0004_location_indexes',
    sql: `
      -- Covering index for the folder view: counts, missing sums and preview scans read it
      -- without a lookup in the locations table.
      CREATE INDEX idx_locations_folder ON locations (library_id, path, missing, extension);
      -- Counts the files of a library and checks that a file has a location in it.
      CREATE INDEX idx_locations_library_file ON locations (library_id, file_id);
    `,
  },
  {
    name: '0005_inherited_tag_colors',
    sql: `
      -- A tag with a NULL color now inherits the color of its parent chain. Before this
      -- change, Quick tag gave every new tag the color #2563eb. Clear that default, so
      -- these tags inherit. A color that a user chose stays.
      UPDATE tags SET color = NULL WHERE lower(trim(color)) = '#2563eb';
    `,
  },
  {
    name: '0006_tag_exemplars',
    sql: `
      -- A file that is an example (positive) or a non-example (negative) of one tag, for the
      -- tag wiki and for the tagger context. One row for each (tag, file): a file is never
      -- both. position orders one gallery (one tag and one polarity). The data is per tag,
      -- so it is per library; the write path checks that the file has a location in the
      -- tag's library.
      CREATE TABLE tag_exemplars (
        tag_id INTEGER NOT NULL,
        file_id INTEGER NOT NULL,
        polarity TEXT NOT NULL CHECK (polarity IN ('positive', 'negative')),
        description TEXT NOT NULL DEFAULT '',
        position INTEGER NOT NULL DEFAULT 0,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (tag_id, file_id),
        FOREIGN KEY (tag_id) REFERENCES tags (tag_id) ON DELETE CASCADE,
        FOREIGN KEY (file_id) REFERENCES files (file_id) ON DELETE CASCADE,
        FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
      );
      CREATE INDEX idx_tag_exemplars_file ON tag_exemplars (file_id);
    `,
  },
  {
    name: '0007_llm_job_type',
    sql: `
      -- The Auto-tag job (auto-tag) became the Single turn LLM job (single-turn-llm), and
      -- then the LLM job (llm). The llm module reads the options of both old types, so the
      -- saved automations and the job history move to the new type.
      UPDATE automations SET job_type = 'llm' WHERE job_type IN ('auto-tag', 'single-turn-llm');
      UPDATE jobs SET type = 'llm' WHERE type IN ('auto-tag', 'single-turn-llm');
    `,
  },
  {
    name: '0008_similar_images',
    sql: `
      -- The perceptual hash (64 bits) of an image file. It is stored as two 32-bit halves,
      -- because better-sqlite3 loses precision for integers above 2^53.
      CREATE TABLE image_fingerprints (
        file_id INTEGER PRIMARY KEY REFERENCES files (file_id) ON DELETE CASCADE,
        algo INTEGER NOT NULL,
        phash_hi INTEGER NOT NULL,
        phash_lo INTEGER NOT NULL,
        width INTEGER NOT NULL,
        height INTEGER NOT NULL
      );

      -- One row for each member of a group. A file with no row is its own primary.
      -- primary_file_id has no ON DELETE cascade on purpose: deleteOrphanFiles must promote
      -- a member to primary before the primary file is deleted.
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

      -- A pair of files that may be similar. The CHECK makes file_a the lower id, so each
      -- pair has one row.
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
    `,
  },
];
