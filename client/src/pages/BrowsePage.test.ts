import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileSummary, LibrarySummary, TagGraph, TagSummary } from '../lib/api';
import { clearPreviews } from '../lib/previews.svelte';
import { setQueryParam, queryParam } from '../lib/router.svelte';
import {
  addToSelection,
  clearSelection,
  selectedDirectories,
  selectionIds,
} from '../lib/selection.svelte';
import { clearTagStore } from '../lib/tagStore.svelte';
import { chooseLibrary } from '../lib/libraryChoice.svelte';
import BrowsePage from './BrowsePage.svelte';

const PHOTOS: LibrarySummary = {
  library_id: 3,
  name: 'Photos',
  root_path: '/data/photos',
  role: 'owner',
  permissions: { canRead: true, canCreateTag: true, canTagFiles: true, canManageLibrary: true },
};

const TAGS: TagSummary[] = [
  { tagId: 5, name: 'Art', color: '#1416b2', isCategory: true, fileCount: 3, parentName: null },
  {
    tagId: 6,
    name: 'Landscape',
    color: '#10b981',
    isCategory: false,
    fileCount: 2,
    parentName: 'Art',
  },
  { tagId: 7, name: 'Moody', color: '#ec4899', isCategory: false, fileCount: 1, parentName: null },
  {
    tagId: 8,
    name: 'black cat',
    color: '#2563eb',
    isCategory: false,
    fileCount: 1,
    parentName: null,
  },
];

const GRAPH: TagGraph = {
  tags: [...TAGS]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((tag) => ({ ...tag, aliases: [] })),
  edges: [
    { subjectTagId: 6, tagId: 5, parent: true, primary: true, component: false, valueCount: 0 },
  ],
};

const COUNTS = { 6: 2, 7: 1, 8: 1 };

const file = (fileId: number, name: string, type: string): FileSummary => ({
  fileId,
  name,
  path: `media/${name}`,
  type,
  extension: name.split('.').pop() ?? null,
  size: 1024,
  missing: false,
  locationCount: 1,
  variantCount: 1,
  coverLocationId: 1,
});

const FILES = [
  file(10, 'alpine-lake.jpg', 'image'),
  file(11, 'clip.mp4', 'video'),
  file(12, 'forest.png', 'image'),
];

const FOLDER_FILE = file(10, 'alpine-lake.jpg', 'image');

function stubFetch() {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/libraries') return json({ libraries: [PHOTOS] });
    if (url === '/api/libraries/3/tag-graph') return json(GRAPH);
    if (url === '/api/libraries/3/tag-counts') return json({ counts: COUNTS, truncated: false });
    if (url.startsWith('/api/libraries/3/folders/complete')) return json({ directories: [] });
    if (url.startsWith('/api/libraries/3/folders')) {
      const path = new URL(url, 'https://test').searchParams.get('path') ?? '';
      const entries =
        path === ''
          ? [
              {
                kind: 'directory',
                path: 'trips',
                name: 'trips',
                fileCount: 4,
                missingCount: 0,
                previewFileIds: [],
                pinned: false,
              },
              {
                kind: 'file',
                locationId: 1,
                path: FOLDER_FILE.name,
                name: FOLDER_FILE.name,
                missing: false,
                file: FOLDER_FILE,
              },
            ]
          : [];
      return json({ path, total: entries.length, entries });
    }
    if (url.startsWith('/api/libraries/3/selection/resolve')) {
      return json({ total: 4, files: [FOLDER_FILE] });
    }
    if (url.startsWith('/api/libraries/3/selection/batch')) return json({ fileCount: 4 });
    if (url.startsWith('/api/libraries/3/files/query')) {
      const { ids } = JSON.parse(String(init?.body)) as { ids: number[] };
      return json({
        files: FILES.filter((f) => ids.includes(f.fileId)).map((f) => ({
          ...f,
          locations: [],
          instances: [{ tagId: 7, name: 'Moody', values: [] }],
        })),
        notFound: [],
        tags: { 7: TAGS[2] },
      });
    }
    if (url.startsWith('/api/libraries/3/files')) return json({ total: 3, files: FILES });
    if (url === '/api/previews') return json({ previews: [], notFound: [] });
    return json({ error: 'not stubbed' }, 404);
  });
  return {
    calls,
    searches: () =>
      calls
        .filter((c) => /\/files(\?|$)/.test(c.url))
        .map((c) => new URL(c.url, 'https://test').searchParams.get('q') ?? ''),
  };
}

const searchInput = () => screen.getByLabelText<HTMLInputElement>('Search files');
const tile = (name: RegExp) => screen.getByRole('button', { name });

async function renderLoaded() {
  const fetched = stubFetch();
  render(BrowsePage, { debounceMs: 1 });
  await waitFor(() => expect(screen.getByText('alpine-lake.jpg')).toBeInTheDocument());
  await waitFor(() => expect(screen.getByRole('button', { name: 'Landscape' })));
  return fetched;
}

function stubFetch2() {
  localStorage.setItem('tagpile.viewMode', 'folders');
  const fetched = stubFetch();
  render(BrowsePage, { debounceMs: 1 });
  return fetched;
}

describe('BrowsePage', () => {
  afterEach(() => {
    cleanup();
    clearSelection();
    clearPreviews();
    clearTagStore();
    localStorage.clear();
    setQueryParam('path', null, { replace: true });
    vi.unstubAllGlobals();
  });

  it('shows the tag shortcuts and large file tiles, with no Quick tag button', async () => {
    await renderLoaded();

    expect(screen.getByRole('heading', { name: 'Browse' })).toBeInTheDocument();
    expect(screen.getByLabelText('Category')).toHaveValue('');
    expect(screen.getByText('Most used tags in the library')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Art' })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Landscape' })).toHaveTextContent('2 (2)'),
    );
    expect(screen.queryByRole('button', { name: 'Quick tag' })).not.toBeInTheDocument();
    expect(tile(/alpine-lake/)).toHaveClass('large');
    expect(screen.getByLabelText('Preview size')).toHaveValue('large');
    expect(screen.getByLabelText('Entries per page')).toHaveValue('24');
    expect(screen.getByText('3 files')).toBeInTheDocument();
  });

  it('a tag click adds the tag to the query and does not tag the selection', async () => {
    const { calls, searches } = await renderLoaded();
    await fireEvent.click(tile(/alpine-lake/));

    const chip = screen.getByRole('button', { name: 'Landscape' });
    await fireEvent.click(chip);

    expect(searchInput()).toHaveValue('Landscape');
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(searches()).toContain('Landscape'));

    await fireEvent.click(screen.getByRole('button', { name: 'black cat' }));
    expect(searchInput()).toHaveValue('Landscape "black cat"');
    await waitFor(() => expect(searches()).toContain('Landscape "black cat"'));

    await fireEvent.click(chip);
    expect(searchInput()).toHaveValue('"black cat"');
    expect(chip).not.toHaveAttribute('aria-pressed');

    expect(calls.some((c) => c.init?.method === 'POST' && c.url.includes('/files/batch'))).toBe(
      false,
    );
    expect(selectionIds()).toEqual([10]);
  });

  it('a shift-click excludes the tag', async () => {
    const { searches } = await renderLoaded();

    const chip = screen.getByRole('button', { name: 'Moody' });
    await fireEvent.click(chip, { shiftKey: true });

    expect(searchInput()).toHaveValue('not Moody');
    expect(chip).toHaveAttribute('aria-pressed', 'mixed');
    await waitFor(() => expect(searches()).toContain('not Moody'));
  });

  it('marks the tags of a query that the user typed', async () => {
    await renderLoaded();
    await fireEvent.input(searchInput(), { target: { value: 'Moody not Landscape' } });

    expect(screen.getByRole('button', { name: 'Moody' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Landscape' })).toHaveAttribute(
      'aria-pressed',
      'mixed',
    );
  });

  it('the sort control edits the query', async () => {
    const { searches } = await renderLoaded();

    await fireEvent.change(screen.getByLabelText('Sort'), { target: { value: '-size' } });
    expect(searchInput()).toHaveValue('sort:-size');
    await waitFor(() => expect(searches()).toContain('sort:-size'));

    await fireEvent.input(searchInput(), { target: { value: 'Moody sort:created_at' } });
    await waitFor(() => expect(screen.getByLabelText('Sort')).toHaveValue('created_at'));
  });

  it('selects one file, a range, and the page', async () => {
    await renderLoaded();

    await fireEvent.click(tile(/alpine-lake/));
    expect(selectionIds()).toEqual([10]);
    expect(tile(/alpine-lake/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Show selection (1)' })).toBeEnabled();

    await fireEvent.click(tile(/forest/), { shiftKey: true });
    expect(selectionIds()).toEqual([10, 11, 12]);

    await fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(selectionIds()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Clear selection' })).toBeDisabled();

    await fireEvent.click(screen.getByRole('button', { name: 'Select page' }));
    expect(selectionIds()).toEqual([10, 11, 12]);

    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(selectionIds()).toEqual([]);
    await fireEvent.keyDown(window, { key: 'a', ctrlKey: true });
    expect(selectionIds()).toEqual([10, 11, 12]);
  });

  it('a double-click opens the viewer on the page at that file', async () => {
    await renderLoaded();

    await fireEvent.dblClick(tile(/clip\.mp4/));

    expect(await screen.findByRole('dialog', { name: 'File viewer' })).toBeInTheDocument();
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    expect(document.querySelector('video')).toHaveAttribute('src', '/api/files/11/content');

    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'File viewer' })).not.toBeInTheDocument(),
    );
  });

  it('views the selection, or the page when no file is selected', async () => {
    await renderLoaded();

    await fireEvent.click(screen.getByRole('button', { name: 'View page' }));
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Close viewer' }));

    await fireEvent.click(tile(/forest/));
    await fireEvent.click(tile(/alpine-lake/), { ctrlKey: true });
    await fireEvent.click(screen.getByRole('button', { name: 'View selection' }));

    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'forest.png' })).toBeInTheDocument();
  });

  it('a tag click in the viewer searches for the tag and closes the viewer', async () => {
    const { searches } = await renderLoaded();
    await fireEvent.dblClick(tile(/alpine-lake/));
    await fireEvent.click(await screen.findByRole('button', { name: 'File information' }));

    const panel = await screen.findByRole('complementary', { name: 'File information' });
    await waitFor(() => expect(panel).toHaveTextContent('Moody'));
    await fireEvent.click(panel.querySelector('button.tag-chip')!);

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'File viewer' })).not.toBeInTheDocument(),
    );
    expect(searchInput()).toHaveValue('Moody');
    await waitFor(() => expect(searches()).toContain('Moody'));
  });

  it('keeps the preview size and the entries per page for the next visit', async () => {
    await renderLoaded();
    await fireEvent.change(screen.getByLabelText('Preview size'), { target: { value: 'small' } });
    await fireEvent.change(screen.getByLabelText('Entries per page'), { target: { value: '48' } });
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem('tagpile.browse') ?? '{}')).toEqual({
        tileSize: 'small',
        pageSize: 48,
      }),
    );

    cleanup();
    render(BrowsePage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByText('alpine-lake.jpg')).toBeInTheDocument());
    expect(tile(/alpine-lake/)).toHaveClass('small');
    expect(screen.getByLabelText('Entries per page')).toHaveValue('48');
  });

  it('shows the Grid and Folders toggle under the search box', async () => {
    await renderLoaded();
    const grid = screen.getByRole('button', { name: 'Grid' });
    expect(grid).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Folders' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(
      searchInput().compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('toggles to Folders, sets ?path=, and toggles back', async () => {
    await renderLoaded();
    await fireEvent.click(screen.getByRole('button', { name: 'Folders' }));

    expect(queryParam('path')).toBe('');
    expect(localStorage.getItem('tagpile.viewMode')).toBe('folders');
    expect(await screen.findByRole('button', { name: /trips/ })).toHaveAttribute(
      'data-context',
      'directory',
    );
    expect(await screen.findByText('2 entries')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Folder path' })).toBeInTheDocument();

    await fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
    expect(queryParam('path')).toBeNull();
    expect(localStorage.getItem('tagpile.viewMode')).toBe('grid');
    await waitFor(() => expect(screen.getByText('3 files')).toBeInTheDocument());
  });

  it('starts in Folders mode from the stored mode or from ?path=', async () => {
    localStorage.setItem('tagpile.viewMode', 'folders');
    stubFetch();
    render(BrowsePage, { debounceMs: 1 });
    expect(await screen.findByRole('button', { name: /trips/ })).toBeInTheDocument();
    expect(queryParam('path')).toBe('');
  });

  it('keeps the query and the folder for the next visit', async () => {
    const { searches } = await renderLoaded();
    await fireEvent.input(searchInput(), { target: { value: 'Moody' } });
    await waitFor(() => expect(searches()).toContain('Moody'));
    await fireEvent.click(screen.getByRole('button', { name: 'Folders' }));
    await fireEvent.dblClick(await screen.findByRole('button', { name: /trips/ }));
    await waitFor(() => expect(queryParam('path')).toBe('trips'));

    cleanup();
    setQueryParam('path', null, { replace: true });
    render(BrowsePage, { debounceMs: 1 });
    await waitFor(() => expect(searchInput()).toHaveValue('Moody'));
    await waitFor(() => expect(queryParam('path')).toBe('trips'));
  });

  it('shows the selection in place of the grid, and a plain click there keeps it', async () => {
    await renderLoaded();
    const button = () => screen.getByRole('button', { name: /^Show selection/ });
    expect(button()).toBeDisabled();
    await fireEvent.click(tile(/alpine-lake/));
    await fireEvent.click(tile(/forest/), { ctrlKey: true });
    await fireEvent.click(button());

    expect(screen.queryByText('clip.mp4')).not.toBeInTheDocument();
    await fireEvent.click(tile(/alpine-lake/));
    expect(selectionIds()).toEqual([12, 10]);
    await fireEvent.click(tile(/forest/), { ctrlKey: true });
    expect(selectionIds()).toEqual([10]);
    expect(screen.queryByText('forest.png')).not.toBeInTheDocument();

    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(await screen.findByText('clip.mp4')).toBeInTheDocument();
    expect(selectionIds()).toEqual([10]);
  });

  it('counts the selected files that the page does not show', async () => {
    await renderLoaded();
    addToSelection([10, 77]);
    const button = await screen.findByRole('button', {
      name: 'Show selection (2), 1 not in this view',
    });
    expect(button).toHaveTextContent('2 (1)');
  });

  it('a double-click on a folder opens it and clears the selection', async () => {
    const { calls } = stubFetch2();
    await fireEvent.click(await screen.findByRole('button', { name: /trips/ }));
    expect(selectedDirectories()).toEqual(['trips']);
    await fireEvent.dblClick(screen.getByRole('button', { name: /trips/ }));

    await waitFor(() => expect(queryParam('path')).toBe('trips'));
    expect(selectedDirectories()).toEqual([]);
    await waitFor(() =>
      expect(calls.some((c) => c.url.includes('/folders?') && c.url.includes('path=trips'))).toBe(
        true,
      ),
    );
    expect(await screen.findByText('No files match.')).toBeInTheDocument();
  });

  it('Ctrl+A selects the folders and files of the page', async () => {
    stubFetch2();
    await screen.findByRole('button', { name: /trips/ });
    await fireEvent.keyDown(window, { key: 'a', ctrlKey: true });
    expect(selectedDirectories()).toEqual(['trips']);
    expect(selectionIds()).toEqual([10]);
  });

  it('View selection with a folder selected resolves the files on the server', async () => {
    const { calls } = stubFetch2();
    await fireEvent.click(await screen.findByRole('button', { name: /trips/ }));
    await fireEvent.click(screen.getByRole('button', { name: 'View selection' }));

    expect(await screen.findByRole('dialog', { name: 'File viewer' })).toBeInTheDocument();
    const resolve = calls.find((c) => c.url.includes('/selection/resolve'));
    expect(JSON.parse(String(resolve?.init?.body))).toEqual({
      selection: { directories: ['trips'] },
      limit: 5000,
    });
  });

  it('lets the user choose among several libraries, and keeps the choice', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url === '/api/libraries') {
        const libraries = [PHOTOS, { ...PHOTOS, library_id: 4, name: 'Videos' }];
        return new Response(JSON.stringify({ libraries }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'not stubbed' }), { status: 404 });
    });
    render(BrowsePage, { debounceMs: 1 });
    await fireEvent.change(await screen.findByLabelText('Library'), { target: { value: '4' } });

    await waitFor(() =>
      expect(urls.some((u) => u.startsWith('/api/libraries/4/files'))).toBe(true),
    );
    cleanup();
    render(BrowsePage, { debounceMs: 1 });
    expect(await screen.findByLabelText('Library')).toHaveValue('4');
    chooseLibrary(null);
  });
});
