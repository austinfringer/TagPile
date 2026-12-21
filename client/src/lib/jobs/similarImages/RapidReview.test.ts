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
  undoMerge: vi.fn(),
  unrejectCandidate: vi.fn(),
}));

vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  ...api,
}));

type Pair = ReturnType<typeof pair>;
const keyOf = (p: Pair) => `${p.fileA.fileId}-${p.fileB.fileId}`;

//A fake server: it holds the pending pairs, lists them without the excluded ones, and
//removes a pair when it is merged or rejected.
let pending: Pair[] = [];
function serve(pairs: Pair[]) {
  pending = pairs;
  api.fetchSimilarCandidates.mockImplementation(
    async (_lib: number, limit: number, _offset: number, exclude: string[] = []) => {
      const rows = pending.filter((p) => !exclude.includes(keyOf(p)));
      return { total: rows.length, candidates: rows.slice(0, limit) };
    },
  );
  const drop = async (_lib: number, a: number, b: number) => {
    pending = pending.filter((p) => !(p.fileA.fileId === a && p.fileB.fileId === b));
  };
  api.mergeCandidate.mockImplementation(async (...args: [number, number, number]) => {
    await drop(...args);
    return { fileId: args[1], undoId: `undo-${args[1]}` };
  });
  api.rejectCandidate.mockImplementation(drop);
  api.undoMerge.mockResolvedValue({ fileId: 1 });
  api.unrejectCandidate.mockResolvedValue(undefined);
}

const key = (name: string) => fireEvent.keyDown(window, { key: name });

describe('RapidReview', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    serve([pair(1, 2, 3), pair(3, 4, 5), pair(5, 6, 6)]);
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

  it('asks the server to leave out the skipped pairs when it loads again', async () => {
    serve([pair(1, 2, 3), pair(3, 4, 5), pair(5, 6, 6), pair(7, 8, 7), pair(9, 10, 8)]);
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    for (const name of ['a3.png', 'a5.png', 'a7.png']) {
      await key('ArrowUp');
      await screen.findByAltText(name);
    }
    await key('ArrowUp');
    await screen.findByAltText('a9.png');
    await key('ArrowDown');
    await waitFor(() => expect(api.rejectCandidate).toHaveBeenCalledWith(3, 9, 10));
    await waitFor(() =>
      expect(api.fetchSimilarCandidates).toHaveBeenLastCalledWith(3, 4, 0, [
        '1-2',
        '3-4',
        '5-6',
        '7-8',
      ]),
    );
    expect(await screen.findByText('No more pairs. The skipped pairs stay pending.')).toBeVisible();
  });

  it('shows the pair the server moved to the canonical file, not the stale one', async () => {
    //A, B, C = files 1, 2, 3. The server holds 1-2 and 2-3. Merging 1-2 with 1 as the cover
    //moves 2-3 to 1-3.
    serve([pair(1, 2, 3), pair(2, 3, 4)]);
    api.mergeCandidate.mockImplementation(async (_lib: number, a: number, b: number) => {
      pending = [pair(1, 3, 6)];
      return { fileId: Math.min(a, b) };
    });
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    await key('ArrowLeft');
    expect(await screen.findByText('Distance 6')).toBeInTheDocument();
    expect(screen.getByAltText('a1.png')).toBeInTheDocument();
    expect(screen.getByAltText('b3.png')).toBeInTheDocument();
    expect(screen.queryByAltText('a2.png')).toBeNull();
    expect(api.mergeCandidate).toHaveBeenCalledTimes(1);
  });

  it('does not show a pair the server blocked after a merge', async () => {
    //Files 1 to 4. The server holds 1-2 and 1-3. Merging 1-2 blocks 1-3 (2-3 was rejected).
    serve([pair(1, 2, 3), pair(1, 3, 4), pair(3, 4, 5)]);
    api.mergeCandidate.mockImplementation(async () => {
      pending = [pair(3, 4, 5)];
      return { fileId: 1 };
    });
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    await key('ArrowLeft');
    expect(await screen.findByAltText('a3.png')).toBeInTheDocument();
    expect(screen.getByAltText('b4.png')).toBeInTheDocument();
    expect(screen.queryByAltText('b3.png')).toBeNull();
  });

  it('drops a pair that is gone (404) and keeps a pair after another error', async () => {
    api.mergeCandidate
      .mockImplementationOnce(async () => {
        pending = pending.slice(1);
        throw new ApiError('Candidate not found', 404, null);
      })
      .mockRejectedValueOnce(new Error('boom'));
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    await key('ArrowLeft');
    await screen.findByAltText('a3.png');
    await key('ArrowLeft');
    await waitFor(() => expect(api.mergeCandidate).toHaveBeenCalledTimes(2));
    expect(screen.getByAltText('a3.png')).toBeInTheDocument();
  });

  describe('undo with Z', () => {
    //The fake server puts the pair back when the undo call comes.
    const restoreOnUndo = (p: Pair) => {
      const put = async () => {
        pending = [p, ...pending];
      };
      api.undoMerge.mockImplementation(async () => {
        await put();
        return { fileId: 1 };
      });
      api.unrejectCandidate.mockImplementation(put);
    };

    it('does nothing when there is nothing to undo', async () => {
      render(RapidReview, { libraryId: 3, onClose: vi.fn() });
      await screen.findByAltText('a1.png');
      await key('z');
      expect(api.undoMerge).not.toHaveBeenCalled();
      expect(api.unrejectCandidate).not.toHaveBeenCalled();
      expect(screen.getByAltText('a1.png')).toBeInTheDocument();
    });

    it('undoes a merge with its undo id and shows that pair again', async () => {
      restoreOnUndo(pair(1, 2, 3));
      render(RapidReview, { libraryId: 3, onClose: vi.fn() });
      await screen.findByAltText('a1.png');
      await key('ArrowLeft');
      await screen.findByAltText('a3.png');
      await key('z');
      await waitFor(() => expect(api.undoMerge).toHaveBeenCalledWith(3, 'undo-1'));
      expect(await screen.findByAltText('a1.png')).toBeInTheDocument();
      expect(screen.getByText('Distance 3')).toBeInTheDocument();
    });

    it('undoes a rejection and shows that pair again', async () => {
      restoreOnUndo(pair(1, 2, 3));
      render(RapidReview, { libraryId: 3, onClose: vi.fn() });
      await screen.findByAltText('a1.png');
      await key('ArrowDown');
      await screen.findByAltText('a3.png');
      await key('z');
      await waitFor(() => expect(api.unrejectCandidate).toHaveBeenCalledWith(3, 1, 2));
      expect(await screen.findByAltText('a1.png')).toBeInTheDocument();
    });

    it('undoes a skip without a server call', async () => {
      render(RapidReview, { libraryId: 3, onClose: vi.fn() });
      await screen.findByAltText('a1.png');
      await key('ArrowUp');
      await screen.findByAltText('a3.png');
      await key('z');
      expect(await screen.findByAltText('a1.png')).toBeInTheDocument();
      expect(api.undoMerge).not.toHaveBeenCalled();
      expect(api.unrejectCandidate).not.toHaveBeenCalled();
      expect(screen.getByText(/3 left/)).toBeInTheDocument();
    });

    it('steps back through several decisions, newest first', async () => {
      restoreOnUndo(pair(3, 4, 5));
      render(RapidReview, { libraryId: 3, onClose: vi.fn() });
      await screen.findByAltText('a1.png');
      await key('ArrowUp');
      await screen.findByAltText('a3.png');
      await key('ArrowDown');
      await screen.findByAltText('a5.png');
      await key('z');
      expect(await screen.findByAltText('a3.png')).toBeInTheDocument();
      await key('z');
      expect(await screen.findByAltText('a1.png')).toBeInTheDocument();
    });

    it('keeps the entry and shows an error when the undo fails', async () => {
      api.undoMerge.mockRejectedValueOnce(new Error('boom'));
      render(RapidReview, { libraryId: 3, onClose: vi.fn() });
      await screen.findByAltText('a1.png');
      await key('ArrowLeft');
      await screen.findByAltText('a3.png');
      await key('z');
      await waitFor(() => expect(api.undoMerge).toHaveBeenCalledTimes(1));
      expect(screen.getByAltText('a3.png')).toBeInTheDocument();
    });
  });

  it('marks a file that holds more than one version as Canon', async () => {
    serve([
      {
        fileA: { ...file(1, 'a1.png'), variantCount: 3 },
        fileB: file(2, 'b2.png'),
        distance: 2,
      },
    ]);
    render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    expect(screen.getAllByText('Canon')).toHaveLength(1);
    const left = screen.getByAltText('a1.png').closest('figure')!;
    expect(left.textContent).toContain('Canon');
    expect(screen.getByAltText('b2.png').closest('figure')!.textContent).not.toContain('Canon');
  });

  it('shows the Canon badge and the file details in the overlay, on the canon side', async () => {
    serve([
      {
        fileA: file(1, 'a1.png'),
        fileB: { ...file(2, 'b2.png'), variantCount: 2, size: 9000 },
        distance: 2,
      },
    ]);
    const { container } = render(RapidReview, { libraryId: 3, onClose: vi.fn() });
    await screen.findByAltText('a1.png');
    await key('\\');
    const asides = container.querySelectorAll('.overlay .stage .aside');
    expect(asides).toHaveLength(2);
    //The smaller file a1 is on the left; the canon file b2 is on the right.
    const [left, right] = Array.from(asides);
    expect(left!.textContent).not.toContain('Canon');
    expect(right!.textContent).toContain('Canon');
    expect(left!.textContent).toContain('a1.png');
    expect(left!.textContent).toContain('Left');
    expect(right!.textContent).toContain('b2.png');
    expect(right!.textContent).toContain('2 versions');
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
