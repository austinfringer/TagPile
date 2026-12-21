import type { JobLifecycleStatus, JobSummary } from '../api';
import type { JobCounter } from './registry';

export type { JobCounter };

export function statusLabel(status: JobLifecycleStatus): string {
  switch (status) {
    case 'complete':
      return 'completed';
    default:
      return status;
  }
}

/** Active jobs are accent-coloured in the mockup; finished ones are neutral. */
export function isActiveJob(job: JobSummary): boolean {
  return job.status === 'running' || job.status === 'queued';
}

/** "Whole library", "Folders: a, b", "3 files", or a combination of folders and files.
 *  Reads options.selection and falls back to the legacy options.subpath. */
export function describeSelection(options: unknown): string | null {
  if (typeof options !== 'object' || options === null) return null;
  const record = options as Record<string, unknown>;
  const selection = record.selection;
  if (typeof selection === 'object' && selection !== null && !Array.isArray(selection)) {
    const sel = selection as Record<string, unknown>;
    const directories = Array.isArray(sel.directories)
      ? sel.directories.filter((dir): dir is string => typeof dir === 'string')
      : [];
    const fileCount = Array.isArray(sel.fileIds) ? sel.fileIds.length : 0;
    const parts: string[] = [];
    if (directories.includes('.')) {
      parts.push('Whole library');
    } else if (directories.length > 0) {
      parts.push(`Folders: ${directories.join(', ')}`);
    }
    if (fileCount > 0) parts.push(`${fileCount} ${fileCount === 1 ? 'file' : 'files'}`);
    return parts.length > 0 ? parts.join(' / ') : null;
  }
  if (typeof record.subpath === 'string' && record.subpath !== '') {
    return record.subpath === '.' ? 'Whole library' : `Folders: ${record.subpath}`;
  }
  return null;
}

/** The number of ignore patterns in the new selection shape or the legacy options field. */
export function selectionIgnoreCount(options: unknown): number {
  if (typeof options !== 'object' || options === null) return 0;
  const record = options as Record<string, unknown>;
  const selection = record.selection;
  if (typeof selection === 'object' && selection !== null && !Array.isArray(selection)) {
    const ignorePaths = (selection as Record<string, unknown>).ignorePaths;
    if (Array.isArray(ignorePaths)) return ignorePaths.length;
  }
  return Array.isArray(record.ignorePaths) ? record.ignorePaths.length : 0;
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

/** How long a job has run, in ms. An active job runs to now; a finished job to its end
 *  time (a halted or failed job may have no `completedAt`, so `updatedAt` stands in).
 *  Null for a job that has not started. */
export function jobElapsedMs(job: JobSummary, now: number = Date.now()): number | null {
  if (!job.startedAt) return null;
  const start = new Date(job.startedAt).getTime();
  const end = isActiveJob(job) ? now : new Date(job.completedAt ?? job.updatedAt).getTime();
  return Math.max(0, end - start);
}

/** "12.5 files/min". A dash until the job has run for a second. */
export function formatProcessRate(processed: number, elapsedMs: number | null): string {
  if (elapsedMs === null || elapsedMs < 1000) return '–';
  const rate = processed / (elapsedMs / 60000);
  return `${rate < 10 ? rate.toFixed(1) : Math.round(rate).toLocaleString()} files/min`;
}

/** The "Message: ..." line under a job's title. */
export function jobMessage(job: JobSummary): string {
  if (job.status === 'complete' && job.startedAt && job.completedAt) {
    const duration = new Date(job.completedAt).getTime() - new Date(job.startedAt).getTime();
    return `completed in ${formatDuration(duration)}`;
  }
  if (job.status === 'error') {
    return job.error ? `failed: ${job.error}` : 'failed';
  }
  if (job.status === 'queued') return 'queued';
  return job.statusData?.message ?? statusLabel(job.status);
}
