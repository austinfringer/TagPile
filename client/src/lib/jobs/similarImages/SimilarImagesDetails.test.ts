import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Api from '../../api';
import type { FileSummary, JobSummary } from '../../api';
import { toasts } from '../../toast.svelte';
import SimilarImagesDetails from './SimilarImagesDetails.svelte';

const file = (fileId: number, name: string): FileSummary => ({
  fileId,
  name,
  path: name,
  type: 'image',
  extension: 'png',
  size: 1,
  missing: false,
  locationCount: 1,
  variantCount: 1,
  coverLocationId: 1,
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
vi.mock('../../previews.svelte', () => ({
  ensurePreviews: () => () => {},
  previewSource: () => null,
  previewAsset: () => null,
}));

const job = {
  id: 'j1',
  type: 'similar-images',
  status: 'completed',
  options: { libraryId: 3 },
  statusData: null,
} as unknown as JobSummary;

const pair = (a: number, b: number, distance: number) => ({
  fileA: file(a, `a${a}.png`),
  fileB: file(b, `b${b}.png`),
  distance,
});

describe('SimilarImagesDetails', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.fetchSimilarCandidates.mockResolvedValue({
      total: 2,
      candidates: [pair(1, 2, 3), pair(3, 4, 5)],
    });
  });
  afterEach(() => cleanup());

  it('lists the candidates of the job library', async () => {
    render(SimilarImagesDetails, { job, libraries: [] });
    const row = await screen.findByLabelText('Candidate a1.png and b2.png');
    expect(within(row).getByText('Distance 3')).toBeInTheDocument();
    expect(api.fetchSimilarCandidates).toHaveBeenCalledWith(3, 50, 0);
  });

  it('merges a candidate and removes the row', async () => {
    api.mergeCandidate.mockResolvedValue({ fileId: 1 });
    api.fetchSimilarCandidates
      .mockResolvedValueOnce({ total: 2, candidates: [pair(1, 2, 3), pair(3, 4, 5)] })
      .mockResolvedValue({ total: 1, candidates: [pair(3, 4, 5)] });
    render(SimilarImagesDetails, { job, libraries: [] });
    const row = await screen.findByLabelText('Candidate a1.png and b2.png');
    await fireEvent.click(within(row).getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(screen.queryByLabelText('Candidate a1.png and b2.png')).toBeNull());
    expect(api.mergeCandidate).toHaveBeenCalledWith(3, 1, 2);
    expect(screen.getByLabelText('Candidate a3.png and b4.png')).toBeInTheDocument();
  });

  it('names the file that the server kept in the merge message', async () => {
    api.mergeCandidate.mockResolvedValue({ fileId: 2 });
    render(SimilarImagesDetails, { job, libraries: [] });
    const row = await screen.findByLabelText('Candidate a1.png and b2.png');
    await fireEvent.click(within(row).getByRole('button', { name: 'Merge' }));
    await waitFor(() =>
      expect(toasts().map((t) => t.message)).toContain('Merged a1.png into b2.png'),
    );
  });

  it('loads the candidates again after a merge, because other pairs can change', async () => {
    api.mergeCandidate.mockResolvedValue({ fileId: 1 });
    api.fetchSimilarCandidates
      .mockResolvedValueOnce({ total: 2, candidates: [pair(1, 2, 3), pair(2, 4, 5)] })
      .mockResolvedValue({ total: 1, candidates: [pair(1, 4, 5)] });
    render(SimilarImagesDetails, { job, libraries: [] });
    const row = await screen.findByLabelText('Candidate a1.png and b2.png');
    await fireEvent.click(within(row).getByRole('button', { name: 'Merge' }));
    await screen.findByLabelText('Candidate a1.png and b4.png');
    expect(screen.queryByLabelText('Candidate a2.png and b4.png')).toBeNull();
  });

  it('rejects a candidate', async () => {
    api.rejectCandidate.mockResolvedValue(undefined);
    render(SimilarImagesDetails, { job, libraries: [] });
    const row = await screen.findByLabelText('Candidate a3.png and b4.png');
    await fireEvent.click(within(row).getByRole('button', { name: 'Not similar' }));
    await waitFor(() => expect(screen.queryByLabelText('Candidate a3.png and b4.png')).toBeNull());
    expect(api.rejectCandidate).toHaveBeenCalledWith(3, 3, 4);
  });

  it('keeps the row when the action fails', async () => {
    api.mergeCandidate.mockRejectedValue(new Error('nope'));
    render(SimilarImagesDetails, { job, libraries: [] });
    const row = await screen.findByLabelText('Candidate a1.png and b2.png');
    await fireEvent.click(within(row).getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(api.mergeCandidate).toHaveBeenCalled());
    expect(screen.getByLabelText('Candidate a1.png and b2.png')).toBeInTheDocument();
  });
});
