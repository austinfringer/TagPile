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
  variantCount: 1,
  coverLocationId: fileId + 100,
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
    api.mergeCandidate.mockResolvedValue({ fileId: 1 });
    api.rejectCandidate.mockResolvedValue(undefined);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the first pair side by side with the distance', async () => {
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    expect(await screen.findByAltText('a1.png')).toHaveAttribute(
      'src',
      '/api/locations/101/content',
    );
    expect(screen.getByAltText('b2.png')).toHaveAttribute('src', '/api/locations/102/content');
    expect(screen.getByText('Distance 3')).toBeInTheDocument();
    expect(screen.getByText('3 left')).toBeInTheDocument();
  });

  it('preloads the cover locations of the next pair', async () => {
    const loaded: string[] = [];
    vi.stubGlobal(
      'Image',
      class {
        set src(value: string) {
          loaded.push(value);
        }
      },
    );
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    expect(loaded).toEqual(['/api/locations/103/content', '/api/locations/104/content']);
  });

  it('shows the cover after a left or right merge moves to the next pair', async () => {
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    await key('ArrowRight');
    await waitFor(() => expect(api.mergeCandidate).toHaveBeenCalledWith(3, 1, 2, 102));
    expect(await screen.findByAltText('a3.png')).toHaveAttribute(
      'src',
      '/api/locations/103/content',
    );
    expect(screen.getByAltText('b4.png')).toHaveAttribute('src', '/api/locations/104/content');
  });

  it('merges with the cover of the left or right file', async () => {
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    await key('ArrowLeft');
    await waitFor(() => expect(api.mergeCandidate).toHaveBeenCalledWith(3, 1, 2, 101));
    await screen.findByAltText('a3.png');
    await key('ArrowRight');
    await waitFor(() => expect(api.mergeCandidate).toHaveBeenLastCalledWith(3, 3, 4, 104));
    await screen.findByAltText('a5.png');
  });

  it('puts the smaller file on the left and merges with the cover of that side', async () => {
    api.fetchSimilarCandidates.mockResolvedValue({
      total: 1,
      candidates: [
        { fileA: { ...file(1, 'a1.png'), size: 9000 }, fileB: file(2, 'b2.png'), distance: 2 },
      ],
    });
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    const images = await screen.findAllByRole('img');
    expect(images.map((img) => img.getAttribute('alt'))).toEqual(['b2.png', 'a1.png']);
    await key('ArrowLeft');
    await waitFor(() => expect(api.mergeCandidate).toHaveBeenCalledWith(3, 1, 2, 102));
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
