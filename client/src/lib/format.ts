/** Display formats for file metadata. */

export function formatBytes(size: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = size;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = unit === 0 ? value : value >= 10 ? Math.round(value) : value.toFixed(1);
  return `${rounded} ${units[unit]}`;
}

/** A unix time in milliseconds as `YYYY-MM-DD`, or a dash when there is none. */
export function formatDate(ms: number | null | undefined): string {
  return ms === null || ms === undefined ? '—' : new Date(ms).toISOString().slice(0, 10);
}

/** Uppercase extension of a file: from the record first, else from the name suffix. */
export function extensionLabel(
  file: { name: string; extension: string | null } | undefined,
  fallback = 'FILE',
): string {
  const raw = file?.extension ?? /\.([^.]+)$/.exec(file?.name ?? '')?.[1] ?? null;
  return raw ? raw.toUpperCase() : fallback;
}
