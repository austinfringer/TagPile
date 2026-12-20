import type { Db } from './index.ts';
import { inClause, visibleFilesClause } from './library_operations.ts';
import { getMemberCounts, libraryHasMerges } from './merge_operations.ts';
import { ValidationError } from './errors.ts';
import { resolveTagColors } from './tag_colors.ts';

export type LocationRecord = {
  location_id: number;
  file_id: number;
  library_id: number;
  path: string;
  last_seen: number;
  missing: number;
  extension: string | null;
  type: string | null;
  created_at: number | null;
  modified_at: number | null;
  content_hash: string;
  size: number;
  phash_algo: number | null;
  phash_hi: number | null;
  phash_lo: number | null;
  width: number | null;
  height: number | null;
};

export type fileRecord = {
  file_id: number;
  library_id: number;
  cover_location_id: number | null;
  /** Legacy: the hash of the first content. Locations hold the real hash (removed in 0009). */
  file_hash: string;
  /** Legacy: see `file_hash`. */
  size: number;
};

export type VisibleLocation = LocationRecord & { library_name: string };

export type visibleTag = {
  tag_id: number;
  library_id: number;
  /** Primary alias text, or null if the tag has no primary alias yet. */
  name: string | null;
  color: string | null;
};

export function checkPathExists(db: Db, path: string, libraryId: number): LocationRecord | null {
  const statement = db.prepare('SELECT * FROM locations WHERE path = ? AND library_id = ?');
  const result = statement.get(path, libraryId);
  return (result ?? null) as LocationRecord | null;
}

export function getFileById(db: Db, fileId: number): fileRecord | null {
  const statement = db.prepare('SELECT * FROM files WHERE file_id = ?');
  const result = statement.get(fileId);
  return (result ?? null) as fileRecord | null;
}

export function updateLocationLastSeen(db: Db, locationId: number): void {
  const statement = db.prepare('UPDATE locations SET last_seen = ? WHERE location_id = ?');
  statement.run(Date.now(), locationId);
}

export function createFile(db: Db, libraryId: number, fileHash: string, size: number): number {
  const statement = db.prepare('INSERT INTO files (library_id, file_hash, size) VALUES (?, ?, ?)');
  const result = statement.run(libraryId, fileHash, size);
  return result.lastInsertRowid as number;
}

/** Points a location at another file with new content. Clears the pHash columns. */
export function moveLocation(
  db: Db,
  locationId: number,
  toFileId: number,
  content: { hash: string; size: number },
): void {
  db.prepare(
    `UPDATE locations SET file_id = ?, content_hash = ?, size = ?,
       phash_algo = NULL, phash_hi = NULL, phash_lo = NULL, width = NULL, height = NULL
     WHERE location_id = ?`,
  ).run(toFileId, content.hash, content.size, locationId);
}

/** The file of a location in `libraryId` that holds the bytes with `contentHash`, or null. */
export function findFileByContent(db: Db, libraryId: number, contentHash: string): number | null {
  const row = db
    .prepare<[number, string], { file_id: number }>(
      'SELECT file_id FROM locations WHERE library_id = ? AND content_hash = ? LIMIT 1',
    )
    .get(libraryId, contentHash);
  return row?.file_id ?? null;
}

type ValueRow = { value_id: number; tag_id: number; kind: string };

/** Copies the tags, values, and exemplars from one file to another (one library). The source
 *  keeps its rows. `tags.file_count` grows only for an instance the insert adds. */
export function copyFileData(db: Db, fromFileId: number, toFileId: number): void {
  if (fromFileId === toFileId) throw new ValidationError('The source and target file are the same');
  db.transaction(() => {
    const insertInstance = db.prepare(
      'INSERT OR IGNORE INTO file_tag_relationships (file_id, tag_id) VALUES (?, ?)',
    );
    const bump = db.prepare('UPDATE tags SET file_count = file_count + 1 WHERE tag_id = ?');
    const ensureInstance = (tagId: number) => {
      if (insertInstance.run(toFileId, tagId).changes > 0) bump.run(tagId);
    };

    //1. Instances.
    const tagIds = db
      .prepare(
        `SELECT ftr.tag_id FROM file_tag_relationships ftr
         WHERE ftr.file_id = ?`,
      )
      .all(fromFileId) as { tag_id: number }[];
    for (const { tag_id } of tagIds) ensureInstance(tag_id);

    //2. Values. Skip a value that `to` has already.
    const values = db
      .prepare(
        `SELECT v.value_id, v.tag_id, v.kind FROM file_tag_values v
         WHERE v.file_id = ?
         ORDER BY v.value_id`,
      )
      .all(fromFileId) as ValueRow[];
    const newValue = db.prepare(
      'INSERT INTO file_tag_values (file_id, tag_id, kind) VALUES (?, ?, ?)',
    );
    for (const v of values) {
      let exists: unknown;
      let insertPayload: (valueId: number) => void;
      if (v.kind === 'text') {
        const p = db
          .prepare('SELECT text_value FROM file_tag_value_text WHERE value_id = ?')
          .get(v.value_id) as { text_value: string };
        exists = db
          .prepare(
            `SELECT 1 FROM file_tag_values w JOIN file_tag_value_text p ON p.value_id = w.value_id
             WHERE w.file_id = ? AND w.tag_id = ? AND w.kind = 'text' AND p.text_value = ?`,
          )
          .get(toFileId, v.tag_id, p.text_value);
        insertPayload = (id) =>
          db
            .prepare('INSERT INTO file_tag_value_text (value_id, text_value) VALUES (?, ?)')
            .run(id, p.text_value);
      } else if (v.kind === 'number') {
        const p = db
          .prepare('SELECT num_value FROM file_tag_value_number WHERE value_id = ?')
          .get(v.value_id) as { num_value: number };
        exists = db
          .prepare(
            `SELECT 1 FROM file_tag_values w JOIN file_tag_value_number p ON p.value_id = w.value_id
             WHERE w.file_id = ? AND w.tag_id = ? AND w.kind = 'number' AND p.num_value = ?`,
          )
          .get(toFileId, v.tag_id, p.num_value);
        insertPayload = (id) =>
          db
            .prepare('INSERT INTO file_tag_value_number (value_id, num_value) VALUES (?, ?)')
            .run(id, p.num_value);
      } else if (v.kind === 'anchor') {
        const p = db
          .prepare(
            'SELECT t_start, t_end, rx, ry, rw, rh FROM file_tag_value_anchor WHERE value_id = ?',
          )
          .get(v.value_id) as Record<string, number | null>;
        exists = db
          .prepare(
            `SELECT 1 FROM file_tag_values w JOIN file_tag_value_anchor p ON p.value_id = w.value_id
             WHERE w.file_id = ? AND w.tag_id = ? AND w.kind = 'anchor'
               AND p.t_start IS ? AND p.t_end IS ? AND p.rx IS ? AND p.ry IS ?
               AND p.rw IS ? AND p.rh IS ?`,
          )
          .get(toFileId, v.tag_id, p.t_start, p.t_end, p.rx, p.ry, p.rw, p.rh);
        insertPayload = (id) =>
          db
            .prepare(
              `INSERT INTO file_tag_value_anchor (value_id, t_start, t_end, rx, ry, rw, rh)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(id, p.t_start, p.t_end, p.rx, p.ry, p.rw, p.rh);
      } else if (v.kind === 'tag') {
        const p = db
          .prepare('SELECT ref_tag_id FROM file_tag_value_tag WHERE value_id = ?')
          .get(v.value_id) as { ref_tag_id: number };
        exists = db
          .prepare(
            `SELECT 1 FROM file_tag_values w JOIN file_tag_value_tag p ON p.value_id = w.value_id
             WHERE w.file_id = ? AND w.tag_id = ? AND w.kind = 'tag' AND p.ref_tag_id = ?`,
          )
          .get(toFileId, v.tag_id, p.ref_tag_id);
        insertPayload = (id) => {
          //The payload has a foreign key to the instance on `to`.
          ensureInstance(p.ref_tag_id);
          db.prepare(
            'INSERT INTO file_tag_value_tag (value_id, file_id, ref_tag_id) VALUES (?, ?, ?)',
          ).run(id, toFileId, p.ref_tag_id);
        };
      } else {
        continue;
      }
      if (exists) continue;
      const id = Number(newValue.run(toFileId, v.tag_id, v.kind).lastInsertRowid);
      insertPayload(id);
    }

    //3. Exemplars. A row of `to` wins.
    db.prepare(
      `INSERT OR IGNORE INTO tag_exemplars
         (tag_id, file_id, polarity, description, position, created_by, created_at, updated_at)
       SELECT e.tag_id, ?, e.polarity, e.description, e.position, e.created_by, e.created_at, ?
       FROM tag_exemplars e
       WHERE e.file_id = ?`,
    ).run(toFileId, new Date().toISOString(), fromFileId);
  })();
}

/** Deletes a file and its data. Decreases tags.file_count for each tag instance first. */
export function deleteFile(db: Db, fileId: number): void {
  db.transaction(() => {
    db.prepare(
      `UPDATE tags SET file_count = file_count - 1
       WHERE tag_id IN (SELECT tag_id FROM file_tag_relationships WHERE file_id = ?)`,
    ).run(fileId);
    db.prepare('DELETE FROM files WHERE file_id = ?').run(fileId);
  })();
}

/** Deletes the file when it has no locations. Returns true when it deleted it. */
export function deleteFileIfEmpty(db: Db, fileId: number): boolean {
  const has = db.prepare('SELECT 1 FROM locations WHERE file_id = ? LIMIT 1').get(fileId);
  if (has) return false;
  deleteFile(db, fileId);
  return true;
}

/** File metadata held by a location: extension and type come from the path, the times come
 *  from the filesystem (milliseconds since the epoch). */
export type LocationMetadata = {
  extension: string | null;
  type: string;
  createdAt: number | null;
  modifiedAt: number | null;
};

const TYPE_BY_EXTENSION: Record<string, string> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  bmp: 'image',
  tiff: 'image',
  svg: 'image',
  avif: 'image',
  heic: 'image',
  mp4: 'video',
  webm: 'video',
  mkv: 'video',
  mov: 'video',
  avi: 'video',
  m4v: 'video',
  mp3: 'audio',
  flac: 'audio',
  wav: 'audio',
  ogg: 'audio',
  m4a: 'audio',
  opus: 'audio',
  aac: 'audio',
  txt: 'text',
  md: 'text',
  json: 'text',
  csv: 'text',
  log: 'text',
  xml: 'text',
  yaml: 'text',
  yml: 'text',
  pdf: 'document',
  doc: 'document',
  docx: 'document',
  odt: 'document',
  rtf: 'document',
  zip: 'archive',
  tar: 'archive',
  gz: 'archive',
  rar: 'archive',
  '7z': 'archive',
};

/** Lowercase extension without the dot, or null when the path has none. */
export function extensionFromPath(path: string): string | null {
  const base = path.replace(/.*[\\/]/, '');
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return null;
  return base.slice(dot + 1).toLowerCase();
}

/** Broad category behind `type:` selectors, derived from the extension. */
export function fileTypeForExtension(extension: string | null): string {
  if (extension === null) return 'other';
  return TYPE_BY_EXTENSION[extension] ?? 'other';
}

/** Builds the location metadata for a path from filesystem stat times (epoch ms). */
export function locationMetadata(
  path: string,
  birthtimeMs: number | null,
  mtimeMs: number | null,
): LocationMetadata {
  const extension = extensionFromPath(path);
  return {
    extension,
    type: fileTypeForExtension(extension),
    createdAt: birthtimeMs,
    modifiedAt: mtimeMs,
  };
}

export function createLocation(
  db: Db,
  path: string,
  libraryId: number,
  fileId: number,
  content: { hash: string; size: number },
  metadata?: LocationMetadata,
): number {
  const statement = db.prepare(
    `INSERT INTO locations (path, library_id, file_id, content_hash, size, last_seen, extension, type, created_at, modified_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const result = statement.run(
    path,
    libraryId,
    fileId,
    content.hash,
    content.size,
    Date.now(),
    metadata?.extension ?? null,
    metadata?.type ?? null,
    metadata?.createdAt ?? null,
    metadata?.modifiedAt ?? null,
  );
  return result.lastInsertRowid as number;
}

export function fileHasLocationInLibrary(db: Db, fileId: number, libraryId: number): boolean {
  const statement = db.prepare('SELECT 1 FROM files WHERE file_id = ? AND library_id = ?');
  return statement.get(fileId, libraryId) !== undefined;
}

/** All paths a file has in one library (used to report duplicate groups during a scan). */
export function getFileLocationPathsInLibrary(db: Db, fileId: number, libraryId: number): string[] {
  const statement = db.prepare(
    'SELECT path, missing FROM locations WHERE file_id = ? AND library_id = ?',
  );
  const rows = statement.all(fileId, libraryId) as { path: string; missing: number }[];
  return rows.filter((row) => !row.missing).map((row) => row.path);
}

export function getStaleLocations(
  db: Db,
  libraryId: number,
  timeThreshold: number,
  pathPrefix: string[] = [],
): LocationRecord[] {
  const patterns = pathPrefix.map((prefix) => prefix.replace(/[\\%_]/g, '\\$&') + '%');
  const prefixClause = patterns.length
    ? ` AND (${patterns.map(() => "path LIKE ? ESCAPE '\\'").join(' OR ')})`
    : '';
  const statement = db.prepare(
    `SELECT * FROM locations WHERE library_id = ? AND last_seen < ?${prefixClause}`,
  );
  const result = statement.all(libraryId, timeThreshold, ...patterns);
  return result as LocationRecord[];
}

export function updateLocationMissing(db: Db, locationId: number): void {
  const statement = db.prepare('UPDATE locations SET missing = 1 WHERE location_id = ?');
  statement.run(locationId);
}

/** A file is visible iff it belongs to one of `libraryIds`. */
export function getVisibleFile(
  db: Db,
  fileId: number,
  libraryIds: readonly number[],
): fileRecord | null {
  const visible = visibleFilesClause('f', libraryIds);
  const statement = db.prepare(`SELECT f.* FROM files f WHERE f.file_id = ? AND ${visible.sql}`);
  return (statement.get(fileId, ...visible.params) ?? null) as fileRecord | null;
}

export function getVisibleLocations(
  db: Db,
  fileId: number,
  libraryIds: readonly number[],
): VisibleLocation[] {
  if (libraryIds.length === 0) return [];
  const { sql, params } = inClause(libraryIds);
  const statement = db.prepare(
    `SELECT l.*, lib.name AS library_name FROM locations l
     JOIN libraries lib ON lib.library_id = l.library_id
     WHERE l.file_id = ? AND l.library_id IN (${sql})
     ORDER BY l.library_id, l.path`,
  );
  return statement.all(fileId, ...params) as VisibleLocation[];
}

export function getVisibleTags(
  db: Db,
  fileId: number,
  libraryIds: readonly number[],
): visibleTag[] {
  if (libraryIds.length === 0) return [];
  const { sql, params } = inClause(libraryIds);
  const statement = db.prepare(
    `SELECT t.tag_id, t.library_id, a.text AS name, t.color FROM file_tag_relationships ftr
     JOIN tags t ON t.tag_id = ftr.tag_id
     LEFT JOIN aliases a ON a.tag_id = t.tag_id AND a.is_primary = 1
     WHERE ftr.file_id = ? AND t.library_id IN (${sql})
     ORDER BY t.library_id, a.text`,
  );
  const rows = statement.all(fileId, ...params) as visibleTag[];
  const colors = resolveTagColors(
    db,
    rows.filter((row) => row.color === null).map((row) => row.tag_id),
  );
  return rows.map((row) =>
    row.color === null ? { ...row, color: colors.get(row.tag_id) ?? null } : row,
  );
}

//SQLite limits the number of bound parameters, so long id lists are queried in chunks.
const ID_CHUNK = 900;

function chunks(ids: readonly number[]): number[][] {
  const unique = [...new Set(ids)];
  const out: number[][] = [];
  for (let i = 0; i < unique.length; i += ID_CHUNK) out.push(unique.slice(i, i + ID_CHUNK));
  return out;
}

/** The ids among `fileIds` that belong to `libraryId`. */
export function filesInLibrary(db: Db, fileIds: readonly number[], libraryId: number): Set<number> {
  const found = new Set<number>();
  for (const chunk of chunks(fileIds)) {
    const { sql, params } = inClause(chunk);
    const rows = db
      .prepare(`SELECT file_id FROM files WHERE library_id = ? AND file_id IN (${sql})`)
      .all(libraryId, ...params) as { file_id: number }[];
    for (const row of rows) found.add(row.file_id);
  }
  return found;
}

/** Every location of each file in `libraryId`, ordered by path. Files with no location there
 *  are left out of the map. */
export function getLocationsInLibrary(
  db: Db,
  fileIds: readonly number[],
  libraryId: number,
): Map<number, LocationRecord[]> {
  const byFile = new Map<number, LocationRecord[]>();
  for (const chunk of chunks(fileIds)) {
    const { sql, params } = inClause(chunk);
    const rows = db
      .prepare(
        `SELECT * FROM locations WHERE library_id = ? AND file_id IN (${sql})
         ORDER BY file_id, path`,
      )
      .all(libraryId, ...params) as LocationRecord[];
    for (const row of rows) {
      const list = byFile.get(row.file_id);
      if (list) list.push(row);
      else byFile.set(row.file_id, [row]);
    }
  }
  return byFile;
}

/** What a file grid shows for one file, as seen from one library. */
export type FileSummary = {
  fileId: number;
  /** Basename of `path`. */
  name: string;
  /** The path of the shown location (the cover if present, else the first present by path). */
  path: string;
  type: string | null;
  extension: string | null;
  size: number;
  /** True when every location of the file in this library is missing. */
  missing: boolean;
  locationCount: number;
  /** Distinct content hashes among the locations of the file in this library. */
  variantCount: number;
  /** The id of the shown location. */
  coverLocationId: number;
  /** Members merged into this file as primary of a group. 0 when it is not a primary. */
  memberCount: number;
};

/** The location that shows each file (PLAN 3.4): the cover if it is not missing, else the first
 *  present location by path, else the first location by path. Files with no location are left
 *  out of the map. */
export function getShownLocations(db: Db, fileIds: readonly number[]): Map<number, LocationRecord> {
  const shown = new Map<number, LocationRecord>();
  for (const chunk of chunks(fileIds)) {
    const { sql, params } = inClause(chunk);
    const rows = db
      .prepare(
        `SELECT l.*
         FROM locations l JOIN files f ON f.file_id = l.file_id
         WHERE l.file_id IN (${sql})
         ORDER BY l.file_id, l.missing,
           (l.location_id = f.cover_location_id AND l.missing = 0) DESC, l.path`,
      )
      .all(...params) as LocationRecord[];
    //Rows come in shown order: present before missing, the cover first, then by path.
    for (const row of rows) {
      if (!shown.has(row.file_id)) shown.set(row.file_id, row);
    }
  }
  return shown;
}

/** Summaries in the order of `fileIds`. Ids with no location in `libraryId` are skipped. */
export function getFileSummaries(
  db: Db,
  fileIds: readonly number[],
  libraryId: number,
): FileSummary[] {
  const locations = getLocationsInLibrary(db, fileIds, libraryId);
  const shownLocations = getShownLocations(db, [...locations.keys()]);

  const counts = libraryHasMerges(db, libraryId)
    ? getMemberCounts(db, libraryId, [...locations.keys()])
    : new Map<number, number>();
  const summaries: FileSummary[] = [];
  for (const fileId of fileIds) {
    const list = locations.get(fileId);
    if (!list) continue;
    const shown = shownLocations.get(fileId) ?? list[0]!;
    summaries.push({
      fileId,
      name: shown.path.replace(/.*[\\/]/, ''),
      path: shown.path,
      type: shown.type,
      extension: shown.extension,
      size: shown.size,
      missing: list.every((l) => l.missing),
      locationCount: list.length,
      variantCount: new Set(list.map((l) => l.content_hash)).size,
      coverLocationId: shown.location_id,
      memberCount: counts.get(fileId) ?? 0,
    });
  }
  return summaries;
}
