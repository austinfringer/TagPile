import { describe, expect, it } from 'vitest';
import type { JobSummary } from '../api';
import {
  describeSelection,
  formatDuration,
  formatProcessRate,
  isActiveJob,
  jobElapsedMs,
  jobMessage,
  selectionIgnoreCount,
  statusLabel,
} from './present';

const baseJob: JobSummary = {
  id: 'j1',
  type: 'library-scan',
  status: 'running',
  userId: null,
  automationId: null,
  automationName: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  startedAt: null,
  completedAt: null,
  error: null,
  options: null,
  statusData: null,
  canManage: true,
};

describe('statusLabel', () => {
  it('humanizes only the complete status', () => {
    expect(statusLabel('complete')).toBe('completed');
    expect(statusLabel('running')).toBe('running');
    expect(statusLabel('queued')).toBe('queued');
  });
});

describe('isActiveJob', () => {
  it.each([
    ['queued', true],
    ['running', true],
    ['complete', false],
    ['error', false],
    ['halted', false],
  ] as const)('%s → %s', (status, expected) => {
    expect(isActiveJob({ ...baseJob, status })).toBe(expected);
  });
});

describe('formatDuration', () => {
  it.each([
    [0, '0s'],
    [500, '1s'],
    [45_000, '45s'],
    [134_000, '2m 14s'],
    [3_725_000, '1h 2m 5s'],
  ])('formats %ims as %s', (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });
});

describe('jobMessage', () => {
  it('shows the live message while running', () => {
    const job = { ...baseJob, statusData: { state: 'running' as const, message: 'running...' } };
    expect(jobMessage(job)).toBe('running...');
  });

  it('computes a duration phrase for completed jobs', () => {
    const job = {
      ...baseJob,
      status: 'complete' as const,
      startedAt: '2026-01-01T00:00:00Z',
      completedAt: '2026-01-01T00:02:14Z',
    };
    expect(jobMessage(job)).toBe('completed in 2m 14s');
  });

  it('includes the error for failed jobs', () => {
    const job = { ...baseJob, status: 'error' as const, error: 'boom' };
    expect(jobMessage(job)).toBe('failed: boom');
  });

  it('marks queued jobs', () => {
    expect(jobMessage({ ...baseJob, status: 'queued' })).toBe('queued');
  });
});

describe('describeSelection', () => {
  it.each([
    [{ selection: { directories: ['.'], fileIds: [] } }, 'Whole library'],
    [{ selection: { directories: ['a', 'b'], fileIds: [] } }, 'Folders: a, b'],
    [{ selection: { directories: [], fileIds: [1, 2, 3] } }, '3 files'],
    [{ selection: { directories: ['a'], fileIds: [1, 2, 3] } }, 'Folders: a / 3 files'],
    [{ subpath: '2023' }, 'Folders: 2023'],
    [{}, null],
  ])('describes %o as %s', (options, expected) => {
    expect(describeSelection(options)).toBe(expected);
  });
});

describe('selectionIgnoreCount', () => {
  it('reads the new shape before the legacy shape', () => {
    expect(
      selectionIgnoreCount({
        selection: { directories: ['.'], ignorePaths: ['*.tmp'] },
        ignorePaths: ['legacy', 'ignored'],
      }),
    ).toBe(1);
    expect(selectionIgnoreCount({ ignorePaths: ['legacy', 'ignored'] })).toBe(2);
  });
});

describe('formatProcessRate', () => {
  it('shows files per minute', () => {
    expect(formatProcessRate(30, 60_000)).toBe('30 files/min');
    expect(formatProcessRate(5, 120_000)).toBe('2.5 files/min');
    expect(formatProcessRate(1500, 60_000)).toBe('1,500 files/min');
  });

  it('shows a dash before the job has run for a second', () => {
    expect(formatProcessRate(3, null)).toBe('–');
    expect(formatProcessRate(3, 500)).toBe('–');
  });
});

describe('jobElapsedMs', () => {
  const base = {
    startedAt: '2026-01-01T00:00:00.000Z',
    completedAt: null,
    updatedAt: '2026-01-01T00:00:30.000Z',
  };
  const now = Date.parse('2026-01-01T00:01:00.000Z');

  it('runs to now for an active job', () => {
    expect(jobElapsedMs({ ...baseJob, ...base, status: 'running' }, now)).toBe(60_000);
  });

  it('stops at the end time of a finished job', () => {
    expect(
      jobElapsedMs(
        { ...baseJob, ...base, status: 'complete', completedAt: '2026-01-01T00:00:10.000Z' },
        now,
      ),
    ).toBe(10_000);
    expect(jobElapsedMs({ ...baseJob, ...base, status: 'halted' }, now)).toBe(30_000);
  });

  it('is null for a job that has not started', () => {
    expect(jobElapsedMs({ ...baseJob, status: 'queued', startedAt: null }, now)).toBeNull();
  });
});
