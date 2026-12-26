import type { FileValue } from './api';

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

export function formatDate(ms: number | null | undefined): string {
  return ms === null || ms === undefined ? '—' : new Date(ms).toISOString().slice(0, 10);
}

export function formatDateTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

export function formatTime(seconds: number): string {
  const whole = Math.round(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

export function fileValueText(value: FileValue): string {
  if (value.kind === 'text') return value.text;
  if (value.kind === 'number') return String(value.number);
  if (value.kind !== 'anchor') return '';
  const parts: string[] = [];
  if (value.tStart !== null || value.tEnd !== null) {
    const start = value.tStart === null ? '' : formatTime(value.tStart);
    const end = value.tEnd === null ? '' : formatTime(value.tEnd);
    parts.push(value.tEnd === null ? start || end : `${start}–${end}`);
  }
  if (value.rx !== null || value.ry !== null || value.rw !== null || value.rh !== null) {
    const region = [value.rx, value.ry, value.rw, value.rh]
      .map((v) => (v === null ? '-' : v.toFixed(2)))
      .join(', ');
    parts.push(`region (${region})`);
  }
  return parts.join(' ') || 'anchor';
}

export function extensionLabel(
  file: { name: string; extension: string | null } | undefined,
  fallback = 'FILE',
): string {
  const raw = file?.extension ?? /\.([^.]+)$/.exec(file?.name ?? '')?.[1] ?? null;
  return raw ? raw.toUpperCase() : fallback;
}
