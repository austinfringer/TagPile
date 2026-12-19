import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import type { JobSummary } from '../../api';
import DecisionDetails from './DecisionDetails.svelte';

const entry = (tagId: number, tag: string, probability: number, verdict: string) => ({
  tagId,
  tag,
  probability,
  verdict,
});

const job: JobSummary = {
  id: 'j1',
  type: 'decision',
  status: 'complete',
  userId: null,
  automationId: null,
  automationName: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:01Z',
  startedAt: '2026-01-01T00:00:00Z',
  completedAt: '2026-01-01T00:00:01Z',
  error: null,
  canManage: true,
  options: null,
  statusData: {
    state: 'complete',
    endpoint: { baseUrl: 'https://or.test/api/v1', model: 'typesafe/jev-1.16' },
    thresholds: { apply: 0.8, uncertain: 0.5 },
    instructions: 'Judge the photo.',
    questions: [
      { tagId: 2, name: 'cat', text: 'Is it a cat?' },
      { tagId: 3, name: 'dog', text: 'Is it a dog?' },
    ],
    filesToReview: 1,
    review: [{ fileId: 5, path: 'a/cat.png', entries: [entry(3, 'dog', 0.6, 'uncertain')] }],
    files: [
      {
        fileId: 5,
        path: 'a/cat.png',
        durationMs: 300,
        state: ['File metadata: {}', '[image: 640x480 JPEG, 2 KB]'],
        skipped: [],
        entries: [entry(3, 'dog', 0.6, 'uncertain'), entry(2, 'cat', 0.9, 'applied')],
      },
      {
        fileId: 6,
        path: 'b.png',
        durationMs: 200,
        state: [],
        skipped: [],
        entries: [entry(2, 'cat', 0.1, 'rejected'), entry(3, 'dog', 0.2, 'rejected')],
      },
    ],
  },
};

describe('DecisionDetails', () => {
  afterEach(() => cleanup());

  it('shows the endpoint, the thresholds, and the review list', () => {
    render(DecisionDetails, { job, libraries: [] });
    expect(screen.getByText('https://or.test/api/v1 / typesafe/jev-1.16')).toBeInTheDocument();
    expect(screen.getByText(/Applies a tag at 80.0% or more/)).toBeInTheDocument();
    const review = screen.getByRole('region', { name: 'Files to review' });
    expect(within(review).getByText('dog 60.0%')).toBeInTheDocument();
  });

  it('shows one dropdown for each file with each verdict and probability', () => {
    render(DecisionDetails, { job, libraries: [] });
    const file = screen.getByLabelText('Answers for a/cat.png');
    expect(within(file).getByText(/2 questions · 1 applied · 1 uncertain · 300 ms/)).toBeTruthy();
    const rows = within(screen.getByLabelText('Answer table for a/cat.png')).getAllByRole('row');
    expect(rows.slice(1).map((row) => row.textContent)).toEqual([
      'catApplied90.0%',
      'dogUncertain60.0%',
    ]);
    const other = screen.getByLabelText('Verdicts for b.png');
    expect(within(other).getByText('+2 not applied')).toBeInTheDocument();
  });

  it('filters the files with uncertain answers', async () => {
    render(DecisionDetails, { job, libraries: [] });
    await fireEvent.click(screen.getByLabelText('Show only files with uncertain answers'));
    expect(screen.queryByLabelText('Answers for b.png')).toBeNull();
    expect(screen.getByLabelText('Answers for a/cat.png')).toBeInTheDocument();
  });
});
