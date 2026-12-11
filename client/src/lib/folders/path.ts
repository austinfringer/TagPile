/** Pure helpers for folder paths in the API form: `/` between segments, no leading or
 *  trailing `/`, and '' for the library root. */

export interface Crumb {
  label: string;
  path: string;
}

/** The breadcrumb trail from the root to `path`. The first crumb is the root. */
export function crumbs(path: string, rootLabel: string): Crumb[] {
  const result: Crumb[] = [{ label: rootLabel, path: '' }];
  let current = '';
  for (const segment of path.split('/').filter((s) => s !== '')) {
    current = joinPath(current, segment);
    result.push({ label: segment, path: current });
  }
  return result;
}

export function joinPath(parent: string, name: string): string {
  return parent === '' ? name : `${parent}/${name}`;
}

/** The path one level up. The parent of the root is the root. */
export function parentPath(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

/** Cleans a path the user typed, with the same rules as `parseApiPath` on the server: it
 *  trims, reads `\` as `/`, and removes repeated, leading and trailing `/`. Returns null
 *  for `.` and `..` segments, a drive letter, or a NUL character. */
export function normalizeTypedPath(raw: string): string | null {
  const text = raw.trim().replace(/\\/g, '/');
  if (text.includes('\0') || /^[A-Za-z]:/.test(text)) return null;
  const segments = text.split('/').filter((s) => s !== '');
  if (segments.some((s) => s === '.' || s === '..')) return null;
  return segments.join('/');
}

/** Splits typed text into the folder to list and the name prefix to complete:
 *  `a/b/c` gives `{ parent: 'a/b', prefix: 'c' }`, and `a/b/` gives `{ parent: 'a/b', prefix: '' }`. */
export function splitForCompletion(typed: string): { parent: string; prefix: string } {
  const text = typed.replace(/\\/g, '/');
  const index = text.lastIndexOf('/');
  const parent = normalizeTypedPath(index < 0 ? '' : text.slice(0, index));
  return { parent: parent ?? '', prefix: text.slice(index + 1).trimStart() };
}

/** Replaces the last (partial) segment of the typed text with `name` and adds a `/`. */
export function applyCompletion(typed: string, name: string): string {
  const { parent } = splitForCompletion(typed);
  return `${joinPath(parent, name)}/`;
}

/** The files to show on a folder tile: the first 4, or a random 4 when the folder has
 *  more than 4 pinned files. */
export function pickPreviews(
  ids: number[],
  pinned: boolean,
  random: () => number = Math.random,
): number[] {
  if (!pinned || ids.length <= 4) return ids.slice(0, 4);
  const pool = [...ids];
  // Partial Fisher-Yates shuffle: the first 4 slots get a uniform random pick.
  for (let i = 0; i < 4; i++) {
    const j = i + Math.floor(random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, 4);
}
