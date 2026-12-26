import Path from 'node:path';

export function parseApiPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/\\/g, '/');
  if (text.includes('\0') || /^[A-Za-z]:/.test(text)) return null;
  const segments = text.split('/').filter((s) => s !== '');
  if (segments.some((s) => s === '.' || s === '..')) return null;
  return segments.join('/');
}

export function toStoredPath(api: string, sep: string = Path.sep): string {
  return api === '' ? '' : api.split('/').join(sep);
}

export function toApiPath(stored: string, sep: string = Path.sep): string {
  return sep === '/' ? stored : stored.split(sep).join('/');
}

export function baseName(stored: string, sep: string = Path.sep): string {
  return stored.slice(stored.lastIndexOf(sep) + 1);
}

export type ChildRange = {
  lo: string;
  hi: string | null;
  offset: number;
};

export function childRange(dir: string, sep: string = Path.sep): ChildRange {
  if (dir === '') return { lo: '', hi: null, offset: 1 };
  const lo = dir + sep;
  return {
    lo,
    hi: dir + String.fromCharCode(sep.charCodeAt(0) + 1),
    offset: [...lo].length + 1,
  };
}
