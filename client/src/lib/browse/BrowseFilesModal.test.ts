import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryParam, setQueryParam } from '../router.svelte';
import { clearTagStore } from '../tagStore.svelte';
import BrowseFilesModal from './BrowseFilesModal.svelte';

const LIBRARY = {
  library_id: 3,
  name: 'Photos',
  root_path: '/data/photos',
  role: 'owner',
  permissions: { canRead: true, canCreateTag: true, canTagFiles: true, canManageLibrary: true },
};

function stubFetch() {
  const folderPaths: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'https://test');
    const json = (body: unknown) => new Response(JSON.stringify(body));
    if (url.pathname === '/api/libraries') return json({ libraries: [LIBRARY] });
    if (url.pathname.endsWith('/tag-graph')) return json({ tags: [], edges: [] });
    if (url.pathname.endsWith('/tag-counts')) return json({ counts: {}, truncated: false });
    if (url.pathname.endsWith('/folders')) {
      const path = url.searchParams.get('path') ?? '';
      folderPaths.push(path);
      const trips = {
        kind: 'directory',
        path: 'trips',
        name: 'trips',
        fileCount: 4,
        missingCount: 0,
        previewFileIds: [],
        pinned: false,
      };
      const entries = path === '' ? [trips] : [];
      return json({ path, total: entries.length, entries });
    }
    return json({ total: 0, files: [] });
  });
  return folderPaths;
}

const open = () =>
  render(BrowseFilesModal, {
    libraryId: 3,
    debounceMs: 1,
    onAdd: async () => {},
    onClose: () => {},
  });

describe('BrowseFilesModal', () => {
  afterEach(() => {
    cleanup();
    clearTagStore();
    setQueryParam('path', null, { replace: true });
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('keeps its view and folder out of the URL and the stored view of the page', async () => {
    const folderPaths = stubFetch();
    setQueryParam('path', 'host', { replace: true });
    open();

    const folders = await screen.findByRole('button', { name: 'Folders' });
    expect(folders).toHaveAttribute('aria-pressed', 'false');
    await fireEvent.click(folders);
    await fireEvent.dblClick(await screen.findByRole('button', { name: /trips/ }));
    await waitFor(() => expect(folderPaths).toEqual(['', 'trips']));

    expect(queryParam('path')).toBe('host');
    expect(localStorage.getItem('tagpile.viewMode')).toBeNull();
    expect(localStorage.getItem('tagpile.browse')).toBeNull();
  });

  it('starts in the folder view when the stored view is the folder view', async () => {
    const folderPaths = stubFetch();
    localStorage.setItem('tagpile.viewMode', 'folders');
    open();

    await screen.findByRole('button', { name: /trips/ });
    expect(folderPaths).toEqual(['']);
    expect(queryParam('path')).toBeNull();
  });
});
