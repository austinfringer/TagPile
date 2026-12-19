import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SimilarImagesOptions from './SimilarImagesOptions.svelte';

describe('SimilarImagesOptions', () => {
  afterEach(() => cleanup());

  it('emits the default distances', async () => {
    const onChange = vi.fn();
    render(SimilarImagesOptions, { libraryId: 1, onChange });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        autoMerge: true,
        autoMergeDistance: 2,
        reviewDistance: 6,
      }),
    );
  });

  it('restores initial options', async () => {
    const onChange = vi.fn();
    render(SimilarImagesOptions, {
      libraryId: 1,
      initial: { autoMergeDistance: 1, reviewDistance: 4 },
      onChange,
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        autoMerge: true,
        autoMergeDistance: 1,
        reviewDistance: 4,
      }),
    );
  });

  it('emits null when the review distance is below the merge distance', async () => {
    const onChange = vi.fn();
    render(SimilarImagesOptions, { libraryId: 1, onChange });
    await fireEvent.input(screen.getByLabelText('Merge at distance'), { target: { value: '5' } });
    await fireEvent.input(screen.getByLabelText('Review up to distance'), {
      target: { value: '3' },
    });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
    expect(screen.getByRole('alert')).toHaveTextContent('must not be less');
  });

  it('turns merging off and then allows a review distance below the merge distance', async () => {
    const onChange = vi.fn();
    render(SimilarImagesOptions, { libraryId: 1, onChange });
    await fireEvent.click(screen.getByLabelText('Merge automatically'));
    expect(screen.getByLabelText('Merge at distance')).toBeDisabled();
    await fireEvent.input(screen.getByLabelText('Review up to distance'), {
      target: { value: '1' },
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        autoMerge: false,
        autoMergeDistance: 2,
        reviewDistance: 1,
      }),
    );
  });

  it('restores autoMerge false', async () => {
    const onChange = vi.fn();
    render(SimilarImagesOptions, { libraryId: 1, initial: { autoMerge: false }, onChange });
    expect(screen.getByLabelText('Merge automatically')).not.toBeChecked();
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ autoMerge: false })),
    );
  });

  it('emits null for a distance above 7', async () => {
    const onChange = vi.fn();
    render(SimilarImagesOptions, { libraryId: 1, onChange });
    await fireEvent.input(screen.getByLabelText('Review up to distance'), {
      target: { value: '8' },
    });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
  });
});
