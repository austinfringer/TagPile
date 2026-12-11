import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DirectoryEntry } from '../api';
import { clearPreviews } from '../previews.svelte';
import FolderTile from './FolderTile.svelte';

const entry = (over: Partial<DirectoryEntry> = {}): DirectoryEntry => ({
  kind: 'directory',
  path: 'a/trips',
  name: 'trips',
  fileCount: 7,
  missingCount: 0,
  previewFileIds: [1, 2],
  pinned: false,
  ...over,
});

describe('FolderTile', () => {
  afterEach(() => {
    cleanup();
    clearPreviews();
    vi.unstubAllGlobals();
  });

  function stubPreviews() {
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      const { ids } = JSON.parse(String(init?.body)) as { ids: number[] };
      return new Response(
        JSON.stringify({
          previews: ids.map((fileId) => ({ fileId, mime: 'image/jpeg', data: 'AAAA' })),
          notFound: [],
        }),
      );
    });
  }

  it('shows the name, the count, and the context attributes', async () => {
    stubPreviews();
    render(FolderTile, { entry: entry(), selected: true, size: 'large' });
    const tile = screen.getByRole('button', { name: /trips/ });
    expect(tile).toHaveAttribute('data-context', 'directory');
    expect(tile).toHaveAttribute('data-directory-path', 'a/trips');
    expect(tile).toHaveAttribute('data-directory-name', 'trips');
    expect(tile).toHaveAttribute('aria-pressed', 'true');
    expect(tile).toHaveClass('large');
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('draws up to 2 loaded previews in the 2x2 grid', async () => {
    stubPreviews();
    const { container } = render(FolderTile, { entry: entry() });
    await vi.waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    expect(screen.getByTestId('folder-previews').children).toHaveLength(4);
  });

  it('packs the previews into the first slots and skips files with no preview', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ previews: [{ fileId: 2, mime: 'image/jpeg', data: 'AAAA' }], notFound: [] }),
    );
    const { container } = render(FolderTile, { entry: entry() });
    await vi.waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(1));
    expect(container.querySelector('.slot img')).toBe(container.querySelector('.slot')!.firstChild);
  });

  it('shows the folder icon when no preview file has a preview', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ previews: [], notFound: [] }));
    render(FolderTile, { entry: entry() });
    await vi.waitFor(() => expect(screen.queryByTestId('folder-previews')).not.toBeInTheDocument());
  });

  it('shows the folder icon when there are no previews, and dims a missing-only folder', () => {
    render(FolderTile, { entry: entry({ previewFileIds: [], fileCount: 2, missingCount: 2 }) });
    expect(screen.queryByTestId('folder-previews')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /trips/ })).toHaveClass('dim');
  });

  it('calls the click handlers', async () => {
    const onclick = vi.fn();
    const ondblclick = vi.fn();
    render(FolderTile, { entry: entry({ previewFileIds: [] }), onclick, ondblclick });
    const tile = screen.getByRole('button', { name: /trips/ });
    await fireEvent.click(tile);
    await fireEvent.dblClick(tile);
    expect(onclick).toHaveBeenCalledOnce();
    expect(ondblclick).toHaveBeenCalledOnce();
  });
});
