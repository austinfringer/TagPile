//Folder paths. The API uses root-relative paths with `/` between segments and no leading or
//trailing `/`; '' is the library root. The `locations` table stores paths with the
//platform separator (Path.sep), so the routes convert at the boundary.

import Path from 'node:path';

/** Reads a folder path from a request. Trims it, reads `\` as `/`, removes repeated, leading
 *  and trailing `/`. Returns null for a value that is not a string, for `.` and `..`
 *  segments, and for a path with a drive letter or a NUL character. '' is the root. */
export function parseApiPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/\\/g, '/');
  if (text.includes('\0') || /^[A-Za-z]:/.test(text)) return null;
  const segments = text.split('/').filter((s) => s !== '');
  if (segments.some((s) => s === '.' || s === '..')) return null;
  return segments.join('/');
}

/** Converts an API path to the stored form. */
export function toStoredPath(api: string, sep: string = Path.sep): string {
  return api === '' ? '' : api.split('/').join(sep);
}

/** Converts a stored path to the API form. */
export function toApiPath(stored: string, sep: string = Path.sep): string {
  return sep === '/' ? stored : stored.split(sep).join('/');
}

/** The last segment of a stored path ('' for the root). */
export function baseName(stored: string, sep: string = Path.sep): string {
  return stored.slice(stored.lastIndexOf(sep) + 1);
}

export type ChildRange = {
  /** Every path below the directory is `>= lo`. */
  lo: string;
  /** Every path below the directory is `< hi`. Null for the root (no upper bound). */
  hi: string | null;
  /** The 1-based SQLite `substr` start of the part of a path below the directory. */
  offset: number;
};

/** The bounds of a range scan on `locations (library_id, path)` that finds every path below
 *  the stored directory `dir`. The upper bound replaces the trailing separator with the next
 *  character, so `a/` to `a0` holds `a/x` but not `ab/x`. */
export function childRange(dir: string, sep: string = Path.sep): ChildRange {
  if (dir === '') return { lo: '', hi: null, offset: 1 };
  const lo = dir + sep;
  //SQLite counts substr positions in characters, not in UTF-16 code units.
  return {
    lo,
    hi: dir + String.fromCharCode(sep.charCodeAt(0) + 1),
    offset: [...lo].length + 1,
  };
}
