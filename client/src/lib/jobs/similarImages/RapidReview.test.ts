import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Api from '../../api';
import { ApiError, type FileSummary } from '../../api';
import RapidReview from './RapidReview.svelte';

const file = (fileId: number, name: string): FileSummary => ({
  fileId,
  name,
  path: `dir/${name}`,
  type: 'image',
  extension: 'png',
  size: 2048,
  missing: false,
  locationCount: 1,
  memberCount: 0,
});

const pair = (a: number, b: number, distance: number) => ({
  fileA: file(a, `a${a}.png`),
  fileB: file(b, `b${b}.png`),
  distance,
});

const api = vi.hoisted(() => ({
  fetchSimilarCandidates: vi.fn(),
  mergeCandidate: vi.fn(),
  rejectCandidate: vi.fn(),
}));

vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  ...api,
}));

const key = (name: string) => fireEvent.keyDown(window, { key: name });

describe('RapidReview', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.fetchSimilarCandidates.mockResolvedValue({
      total: 3,
      candidates: [pair(1, 2, 3), pair(3, 4, 5), pair(5, 6, 6)],
    });
    api.mergeCandidate.mockResolvedValue({ primaryFileId: 1 });
    api.rejectCandidate.mockResolvedValue(undefined);
  });
  afterEach(() => cleanup());

  it('shows the first pair side by side with the distance', async () => {
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    expect(await screen.findByAltText('a1.png')).toHaveAttribute('src', '/api/files/1/content');
    expect(screen.getByAltText('b2.png')).toHaveAttribute('src', '/api/files/2/content');
    expect(screen.getByText('Distance 3')).toBeInTheDocument();
    expect(screen.getByText('3 left')).toBeInTheDocument();
  });

  it('merges with the left or right file as primary', async () => {
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    await key('ArrowLeft');
    await waitFor(() => expect(api.mergeCandidate).toHaveBeenCalledWith(3, 1, 2, 1));
    await screen.findByAltText('a3.png');
    await key('ArrowRight');
    await waitFor(() => expect(api.mergeCandidate).toHaveBeenLastCalledWith(3, 3, 4, 4));
    await screen.findByAltText('a5.png');
  });

  it('rejects with Down and skips with Up', async () => {
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    await key('ArrowDown');
    await waitFor(() => expect(api.rejectCandidate).toHaveBeenCalledWith(3, 1, 2));
    await screen.findByAltText('a3.png');
    await key('ArrowUp');
    await screen.findByAltText('a5.png');
    expect(api.mergeCandidate).not.toHaveBeenCalled();
    expect(api.rejectCandidate).toHaveBeenCalledTimes(1);
  });

  it('loads the next page after the skipped pairs', async () => {
    api.fetchSimilarCandidates
      .mockResolvedValueOnce({ total: 2, candidates: [pair(1, 2, 3)] })
      .mockResolvedValueOnce({ total: 2, candidates: [pair(3, 4, 5)] });
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    await key('ArrowUp');
    await screen.findByAltText('a3.png');
    expect(api.fetchSimilarCandidates).toHaveBeenLastCalledWith(3, 50, 1);
  });

  it('drops a pair that is gone (404) and keeps a pair after another error', async () => {
    api.mergeCandidate
      .mockRejectedValueOnce(new ApiError('Candidate not found', 404, null))
      .mockRejectedValueOnce(new Error('boom'));
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    await key('ArrowLeft');
    await screen.findByAltText('a3.png');
    await key('ArrowLeft');
    await waitFor(() => expect(api.mergeCandidate).toHaveBeenCalledTimes(2));
    expect(screen.getByAltText('a3.png')).toBeInTheDocument();
  });

  it('closes with Escape and reports whether anything changed', async () => {
    const onClose = vi.fn();
    render(RapidReview, { libraryId: 3, onClose });
    await screen.findByAltText('a1.png');
    await key('Escape');
    expect(onClose).toHaveBeenLastCalledWith(false);
    await key('ArrowDown');
    await screen.findByAltText('a3.png');
    await key('Escape');
    expect(onClose).toHaveBeenLastCalledWith(true);
  });

  it('shows the end when no pairs are left', async () => {
    api.fetchSimilarCandidates.mockResolvedValue({ total: 0, candidates: [] });
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    expect(await screen.findByText('No pairs to review.')).toBeInTheDocument();
  });
});
