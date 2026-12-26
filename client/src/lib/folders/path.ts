export interface Crumb {
  label: string;
  path: string;
}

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

export function parentPath(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

export function normalizeTypedPath(raw: string): string | null {
  const text = raw.trim().replace(/\\/g, '/');
  if (text.includes('\0') || /^[A-Za-z]:/.test(text)) return null;
  const segments = text.split('/').filter((s) => s !== '');
  if (segments.some((s) => s === '.' || s === '..')) return null;
  return segments.join('/');
}

export function splitForCompletion(typed: string): { parent: string; prefix: string } {
  const text = typed.replace(/\\/g, '/');
  const index = text.lastIndexOf('/');
  const parent = normalizeTypedPath(index < 0 ? '' : text.slice(0, index));
  return { parent: parent ?? '', prefix: text.slice(index + 1).trimStart() };
}

export function applyCompletion(typed: string, name: string): string {
  const { parent } = splitForCompletion(typed);
  return `${joinPath(parent, name)}/`;
}

export function pickPreviews(
  ids: number[],
  pinned: boolean,
  random: () => number = Math.random,
): number[] {
  if (!pinned || ids.length <= 4) return ids.slice(0, 4);
  const pool = [...ids];
  for (let i = 0; i < 4; i++) {
    const j = i + Math.floor(random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, 4);
}
