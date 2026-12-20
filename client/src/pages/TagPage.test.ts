import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibrarySummary, QueriedFile, TagGraph, TagSummary } from '../lib/api';
import { clearPreviews } from '../lib/previews.svelte';
import { setQueryParam, queryParam } from '../lib/router.svelte';
import { clearSelection, selectedDirectories } from '../lib/selection.svelte';
import { clearTagStore } from '../lib/tagStore.svelte';
import TagPage from './TagPage.svelte';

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
];

const LAKE: QueriedFile = {
  fileId: 10,
  name: 'alpine-lake.jpg',
  path: 'photos/alpine-lake.jpg',
  type: 'image',
  extension: 'jpg',
  size: 4_410_457, // ≈ 4.2 MB
  missing: false,
  locationCount: 1,
  variantCount: 1,
  coverLocationId: 1,
};

const NOTES: QueriedFile = {
  fileId: 11,
  name: 'release-notes.txt',
  path: 'docs/release-notes.txt',
  type: 'text',
  extension: 'txt',
  size: 1024,
  missing: false,
  locationCount: 1,
  variantCount: 1,
  coverLocationId: 1,
};

const DETAIL: QueriedFile = {
  ...LAKE,
  locations: [
    {
      location_id: 1,
      file_id: 10,
      library_id: 3,
      path: 'photos/alpine-lake.jpg',
      last_seen: 1_774_000_000_000,
      missing: 0,
      extension: 'jpg',
      type: 'image',
      created_at: 1_710_806_400_000, // 2024-03-19
      modified_at: 1_710_892_800_000, // 2024-03-20
    },
  ],
  instances: [
    {
      tagId: 6,
      name: 'Landscape',
      values: [{ valueId: 1, kind: 'text', text: 'Taken at dawn' }],
    },
    { tagId: 7, name: 'Moody', values: [] },
  ],
};

const FOLDER_FILE = LAKE;

/** The tag graph of a tag list: each `parentName` becomes a primary parent edge. */
function graphOf(tags: TagSummary[]): TagGraph {
  const byName = new Map(tags.map((t) => [t.name, t.tagId]));
  return {
    tags: [...tags]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((t) => ({ ...t, aliases: [] })),
    edges: tags.flatMap((t) => {
      const parent = t.parentName === null ? undefined : byName.get(t.parentName);
      return parent === undefined
        ? []
        : [
            {
              subjectTagId: t.tagId,
              tagId: parent,
              parent: true,
              primary: true,
              component: false,
              valueCount: 0,
            },
          ];
    }),
  };
}

/** Stubs global fetch: libraries, tags, files, file queries, batch/tag writes recorded. */
function stubFetch(
  options: {
    tags?: TagSummary[];
    queryTags?: Record<number, TagSummary>;
    filesTotal?: number;
    pinned?: number[];
  } = {},
) {
  const tags = options.tags ?? TAGS;
  const queryTags =
    options.queryTags ?? Object.fromEntries(TAGS.map((t): [number, TagSummary] => [t.tagId, t]));
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/libraries') return json({ libraries: [PHOTOS] });
    if (url === '/api/libraries/3/tag-graph') return json(graphOf(tags));
    if (url === '/api/libraries/3/tag-counts') {
      return json({
        counts: Object.fromEntries(tags.map((t) => [t.tagId, t.fileCount])),
        truncated: false,
      });
    }
    if (url.startsWith('/api/libraries/3/tags') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { alias: string; color: string };
      return json(
        {
          tag: {
            tag: { tag_id: 8, library_id: 3, color: body.color },
            aliases: [],
            instances: [],
          },
        },
        201,
      );
    }
    if (url.startsWith('/api/libraries/3/tags?')) {
      const q = (new URL(url, 'https://test').searchParams.get('q') ?? '').toLowerCase();
      const found = tags.filter((t) => t.name.toLowerCase().startsWith(q));
      return json({ total: found.length, tags: found });
    }
    if (url.startsWith('/api/libraries/3/folders/info')) {
      return json({
        folder: {
          path: 'trips',
          name: 'trips',
          fileCount: 4,
          directFileCount: 3,
          directoryCount: 1,
          missingCount: 0,
          totalSize: 2048,
          earliestCreated: null,
          latestModified: null,
          pinnedFileIds: options.pinned ?? [],
          previewFileIds: [],
        },
      });
    }
    if (url.startsWith('/api/libraries/3/folders/previews'))
      return new Response(null, { status: 204 });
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
    if (url.startsWith('/api/libraries/3/files/query') && init?.method === 'POST') {
      const { ids } = JSON.parse(String(init.body)) as { ids: number[] };
      return json({
        files: ids.includes(10) ? [DETAIL] : [],
        notFound: [],
        tags: queryTags,
      });
    }
    if (url.startsWith('/api/libraries/3/files/batch') && init?.method === 'POST') {
      return json({ files: [] });
    }
    if (url.startsWith('/api/libraries/3/files')) {
      const total = url.includes('count=0') ? null : (options.filesTotal ?? 2);
      return json({ total, files: [LAKE, NOTES] });
    }
    // No file has a preview here, so the tiles and inspector deck use their placeholders.
    if (url === '/api/previews' && init?.method === 'POST') {
      const { ids } = JSON.parse(String(init.body)) as { ids: number[] };
      return json({ previews: [], notFound: ids });
    }
    return json({ error: 'not stubbed' }, 404);
  });
  return calls;
}

describe('TagPage', () => {
  afterEach(() => {
    cleanup();
    clearSelection();
    clearPreviews();
    clearTagStore();
    localStorage.clear();
    setQueryParam('path', null, { replace: true });
    vi.unstubAllGlobals();
  });

  it('ranks the common tags, shows the tree under a category, and file tiles once loaded', async () => {
    stubFetch();
    render(TagPage, { debounceMs: 1 });

    // With no category and no search: the most used tags, without the categories.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Landscape' })));
    expect(screen.getByRole('button', { name: 'Moody' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Art' })).not.toBeInTheDocument();

    // "/" shows the full tree: the category Art is open and holds Landscape.
    const category = screen.getByLabelText<HTMLInputElement>('Category');
    await fireEvent.input(category, { target: { value: '/' } });
    expect(screen.getByRole('button', { name: 'Collapse Art' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Landscape' })).toBeInTheDocument();

    // On the Tag page, a click on a category shows only the tags in it.
    const tree = () => within(screen.getByLabelText('Tag tree'));
    await fireEvent.click(tree().getByRole('button', { name: 'Art' }));
    expect(category).toHaveValue('Art/');
    expect(screen.getByRole('button', { name: 'Landscape' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Moody' })).not.toBeInTheDocument();

    await waitFor(() => expect(screen.getByText('alpine-lake.jpg')).toBeInTheDocument());
    expect(screen.getByText('release-notes.txt')).toBeInTheDocument();
    expect(screen.getByLabelText('Search tags')).toHaveAttribute('placeholder', 'Search in Art');
    expect(screen.getByRole('button', { name: 'Quick tag' })).toBeInTheDocument();
  });

  it('selecting a file shows its metadata and tags in the inspector', async () => {
    stubFetch();
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByText('alpine-lake.jpg')).toBeInTheDocument());

    const tile = screen.getByRole('button', { name: /alpine-lake/ });
    await fireEvent.click(tile);

    await waitFor(() => expect(screen.getByText('1 file')).toBeInTheDocument());
    expect(tile).toHaveClass('selected');
    expect(tile).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getByText('File Name')).toBeInTheDocument());
    expect(screen.getByText('4.2 MB')).toBeInTheDocument();
    expect(screen.getByText('2024-03-19')).toBeInTheDocument();
    // The valued tag renders as a full row with its value; the plain tag as a grid chip.
    expect(screen.getByText('Taken at dawn')).toBeInTheDocument();
    expect(screen.getAllByText('Moody').length).toBeGreaterThanOrEqual(2); // palette + inspector
  });

  it('clicking again removes the file from the selection', async () => {
    stubFetch();
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByText('alpine-lake.jpg')).toBeInTheDocument());

    const tile = screen.getByRole('button', { name: /alpine-lake/ });
    await fireEvent.click(tile);
    await waitFor(() => expect(screen.getByText('1 file')).toBeInTheDocument());
    await fireEvent.click(tile);

    await waitFor(() =>
      expect(
        screen.getByText('Select files in the grid to see their tags and metadata.'),
      ).toBeInTheDocument(),
    );
  });

  it('applying a palette tag sends an idempotent tag op for the selection', async () => {
    const calls = stubFetch();
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Landscape' })));

    const batchCalls = () =>
      calls.filter(
        (c) => c.url.startsWith('/api/libraries/3/files/batch') && c.init?.method === 'POST',
      );

    // Tag buttons are never disabled; clicking with an empty selection sends no request.
    const chip = screen.getByRole('button', { name: 'Landscape' });
    expect(chip).not.toBeDisabled();
    await fireEvent.click(chip);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(batchCalls()).toHaveLength(0);

    await fireEvent.click(screen.getByRole('button', { name: /alpine-lake/ }));
    await fireEvent.click(chip);

    await waitFor(() => expect(batchCalls()).toHaveLength(1));
    expect(batchCalls()[0]?.init?.body).toBe(
      JSON.stringify({ fileIds: [10], ops: [{ op: 'tag', tagId: 6 }] }),
    );
  });

  it('` opens Quick apply for the selection, and Enter applies tags and values', async () => {
    const calls = stubFetch();
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByRole('button', { name: /alpine-lake/ })));

    // With no selection, the key only explains what to do.
    await fireEvent.keyDown(window, { key: '`' });
    expect(screen.queryByLabelText('Tags to apply')).not.toBeInTheDocument();

    await fireEvent.click(screen.getByRole('button', { name: /alpine-lake/ }));
    await fireEvent.keyDown(window, { key: '`' });
    const box = screen.getByLabelText('Tags to apply');
    expect(screen.getByText(/Applies to 1 file\./)).toBeInTheDocument();

    await fireEvent.input(box, { target: { value: 'moody landscape:dawn landscape:4' } });
    await fireEvent.keyDown(box, { key: 'Enter' });

    const batch = () =>
      calls.filter(
        (c) => c.url === '/api/libraries/3/selection/batch' && c.init?.method === 'POST',
      );
    await waitFor(() => expect(batch()).toHaveLength(1));
    expect(JSON.parse(String(batch()[0]?.init?.body))).toEqual({
      selection: { fileIds: [10] },
      ops: [
        { op: 'tag', tagId: 7 },
        { op: 'addValue', tagId: 6, value: { kind: 'text', text: 'dawn' } },
        { op: 'addValue', tagId: 6, value: { kind: 'number', number: 4 } },
      ],
    });
    await waitFor(() => expect(screen.queryByLabelText('Tags to apply')).not.toBeInTheDocument());
  });

  it('paginates file results with Prev/Next buttons and a page readout', async () => {
    // 50 results over the page size of 24 land on 3 pages.
    const calls = stubFetch({ filesTotal: 50 });
    render(TagPage, { debounceMs: 1 });

    await waitFor(() => expect(screen.getByText('Page 1 of 3')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Prev' })).toBeDisabled();
    expect(calls.some((c) => c.url.includes('/files?') && c.url.includes('limit=24'))).toBe(true);

    await fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(screen.getByText('Page 2 of 3')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Prev' })).not.toBeDisabled();
    expect(calls.some((c) => c.url.includes('/files?') && c.url.includes('offset=24'))).toBe(true);

    await fireEvent.click(screen.getByRole('button', { name: 'Prev' }));

    await waitFor(() => expect(screen.getByText('Page 1 of 3')).toBeInTheDocument());

    // Only the first search asks for the count; the page changes keep its total.
    const searches = calls.filter((c) => c.url.includes('/files?'));
    expect(searches.map((c) => c.url.includes('count=0'))).toEqual([false, true, true]);
  });

  it('changes entries per page from the dropdown and resets to the first page', async () => {
    const calls = stubFetch({ filesTotal: 100 });
    render(TagPage, { debounceMs: 1 });

    await waitFor(() => expect(screen.getByText('Page 1 of 5')).toBeInTheDocument());
    await fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(screen.getByText('Page 2 of 5')).toBeInTheDocument());

    await fireEvent.change(screen.getByLabelText('Entries per page'), { target: { value: '48' } });

    await waitFor(() => expect(screen.getByText('Page 1 of 3')).toBeInTheDocument());
    expect(calls.some((c) => c.url.includes('/files?') && c.url.includes('limit=48'))).toBe(true);
  });

  it('opens the stack viewer from the selection deck and closes it from the backdrop', async () => {
    stubFetch();
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByText('alpine-lake.jpg')).toBeInTheDocument());
    await fireEvent.click(screen.getByRole('button', { name: /alpine-lake/ }));
    await waitFor(() => expect(screen.getByText('1 file')).toBeInTheDocument());

    await fireEvent.click(screen.getByRole('button', { name: 'View selection stack' }));
    const dialog = await screen.findByRole('dialog', { name: 'Selected files' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText('1 of 1')).toBeInTheDocument();

    await fireEvent.click(dialog.parentElement!);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Selected files' })).not.toBeInTheDocument(),
    );
  });

  it('changes file tile size from the preview size dropdown', async () => {
    stubFetch();
    render(TagPage, { debounceMs: 1 });

    await waitFor(() => expect(screen.getByLabelText('Preview size')).toBeInTheDocument());
    const tile = await screen.findByRole('button', { name: /alpine-lake/ });
    expect(tile).not.toHaveClass('small');
    expect(tile).not.toHaveClass('large');

    await fireEvent.change(screen.getByLabelText('Preview size'), { target: { value: 'large' } });
    expect(tile).toHaveClass('large');

    await fireEvent.change(screen.getByLabelText('Preview size'), { target: { value: 'small' } });
    expect(tile).toHaveClass('small');
    expect(tile).not.toHaveClass('large');
  });

  it('searches files on the server after the input debounce', async () => {
    const calls = stubFetch();
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByText('alpine-lake.jpg')).toBeInTheDocument());
    await fireEvent.input(screen.getByLabelText('Search files'), { target: { value: 'lake' } });

    await waitFor(() => {
      expect(calls.some((c) => c.url.includes('/files?q=lake'))).toBe(true);
    });
  });

  it('keeps the query and the folder for the next visit, apart from the Browse page', async () => {
    const calls = stubFetch();
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByText('alpine-lake.jpg')).toBeInTheDocument());
    await fireEvent.input(screen.getByLabelText('Search files'), { target: { value: 'lake' } });
    await waitFor(() => expect(calls.some((c) => c.url.includes('/files?q=lake'))).toBe(true));
    await fireEvent.click(screen.getByRole('button', { name: 'Folders' }));
    await fireEvent.dblClick(await screen.findByRole('button', { name: /trips/ }));
    await waitFor(() => expect(queryParam('path')).toBe('trips'));

    cleanup();
    setQueryParam('path', null, { replace: true });
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByLabelText('Search files')).toHaveValue('lake'));
    await waitFor(() => expect(queryParam('path')).toBe('trips'));
    expect(JSON.parse(localStorage.getItem('tagpile.page.browse') ?? '{}')).toEqual({});
  });

  it('filters the tags after the search debounce', async () => {
    stubFetch();
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Landscape' })));

    await fireEvent.input(screen.getByLabelText('Search tags'), { target: { value: 'land' } });

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Moody' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Landscape' })).toBeInTheDocument();
  });

  it('creates a tag from the quick tag dialog', async () => {
    const calls = stubFetch();
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Quick tag' })));

    await fireEvent.click(screen.getByRole('button', { name: 'Quick tag' }));
    const nameInput = screen.getByRole('textbox', { name: 'Primary alias' });
    await fireEvent.input(nameInput, { target: { value: 'Night' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Create tag' }));

    await waitFor(() => {
      const post = calls.find(
        (c) => c.url === '/api/libraries/3/tags' && c.init?.method === 'POST',
      );
      expect(post?.init?.body).toBe(JSON.stringify({ alias: 'Night', color: null }));
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Quick tag' })).not.toBeInTheDocument(),
    );
  });

  it('shows empty categories in the tree, and plain parents as closed rows', async () => {
    stubFetch({
      tags: [
        {
          tagId: 5,
          name: 'EmptyCat',
          color: '#1416b2',
          isCategory: true,
          fileCount: 0,
          parentName: null,
        },
        {
          tagId: 6,
          name: 'PlainParent',
          color: '#10b981',
          isCategory: false,
          fileCount: 1,
          parentName: null,
        },
        {
          tagId: 7,
          name: 'ChildOfPlain',
          color: '#ec4899',
          isCategory: false,
          fileCount: 1,
          parentName: 'PlainParent',
        },
      ],
    });
    render(TagPage, { debounceMs: 1 });

    await waitFor(() => expect(screen.getByRole('button', { name: 'PlainParent' })));
    await fireEvent.input(screen.getByLabelText('Category'), { target: { value: '/' } });
    const tree = within(screen.getByLabelText('Tag tree'));
    expect(tree.getByRole('button', { name: 'EmptyCat' })).toBeInTheDocument();
    // A plain parent is closed by default; a category is open by default.
    expect(screen.queryByRole('button', { name: 'ChildOfPlain' })).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Expand PlainParent' }));
    expect(screen.getByRole('button', { name: 'ChildOfPlain' })).toBeInTheDocument();
  });

  it('renders tag colors and categories in the inspector from queryFiles even when listTags returned empty', async () => {
    stubFetch({ tags: [] });
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByText('alpine-lake.jpg')).toBeInTheDocument());

    await fireEvent.click(screen.getByRole('button', { name: /alpine-lake/ }));
    await waitFor(() => expect(screen.getByText('Taken at dawn')).toBeInTheDocument());

    // Category heading 'Art' and tag colors for 'Landscape' (#10b981) and 'Moody' (#ec4899)
    // come from queryFiles.tags via the shared reactive tag store.
    expect(screen.getByRole('heading', { name: 'Art' })).toBeInTheDocument();
    const moodyChip = screen.getByText('Moody');
    expect(moodyChip.style.backgroundColor).toBe('rgb(236, 72, 153)');

    const landscapeRow = screen.getByText('Landscape').closest<HTMLElement>('.tag-value');
    expect(landscapeRow?.style.backgroundColor).toBe('rgb(16, 185, 129)');
  });

  it('shows the view toggle and switches to the folder view', async () => {
    stubFetch();
    render(TagPage, { debounceMs: 1 });
    await waitFor(() => expect(screen.getByText('alpine-lake.jpg')).toBeInTheDocument());
    await fireEvent.click(screen.getByRole('button', { name: 'Folders' }));

    expect(queryParam('path')).toBe('');
    expect(await screen.findByRole('button', { name: /trips/ })).toBeInTheDocument();
    expect(await screen.findByText('2 entries')).toBeInTheDocument();

    await fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
    expect(queryParam('path')).toBeNull();
    expect(await screen.findByText('release-notes.txt')).toBeInTheDocument();
  });

  it('a palette tag click with a folder selected asks first, then tags the selection', async () => {
    localStorage.setItem('tagpile.viewMode', 'folders');
    const calls = stubFetch();
    render(TagPage, { debounceMs: 1 });
    await fireEvent.click(await screen.findByRole('button', { name: /trips/ }));
    expect(selectedDirectories()).toEqual(['trips']);

    await fireEvent.click(screen.getByRole('button', { name: 'Landscape' }));
    const dialog = await screen.findByRole('dialog', { name: 'Tag files' });
    expect(dialog).toHaveTextContent('Tag 4 files in 1 folder with Landscape?');
    const resolve = calls.find((c) => c.url.includes('/selection/resolve'));
    expect(JSON.parse(String(resolve?.init?.body))).toEqual({
      selection: { directories: ['trips'] },
      limit: 0,
    });
    const batch = () => calls.filter((c) => c.url.includes('/selection/batch'));
    expect(batch()).toHaveLength(0);

    const digits = dialog.querySelector('.digits')!.textContent!;
    await fireEvent.input(screen.getByLabelText('Confirmation digits'), {
      target: { value: digits },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Tag files' }));

    await waitFor(() => expect(batch()).toHaveLength(1));
    expect(JSON.parse(String(batch()[0]?.init?.body))).toEqual({
      selection: { directories: ['trips'] },
      ops: [{ op: 'tag', tagId: 6 }],
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Tag files' })).not.toBeInTheDocument(),
    );
  });

  it('shows folder info in the inspector for a selected folder and resets a custom preview', async () => {
    localStorage.setItem('tagpile.viewMode', 'folders');
    const calls = stubFetch({ pinned: [10, 11] });
    render(TagPage, { debounceMs: 1 });
    await fireEvent.click(await screen.findByRole('button', { name: /trips/ }));

    expect(await screen.findByText('Direct files')).toBeInTheDocument();
    expect(screen.getByText('Selections').nextElementSibling).toHaveTextContent(
      '0 files, 1 folder',
    );
    expect(screen.getByText('Custom preview: 2 files')).toBeInTheDocument();
    expect(calls.some((c) => c.url.includes('/folders/info?path=trips'))).toBe(true);
    expect(calls.some((c) => c.url.includes('/files/query'))).toBe(false);

    await fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.init?.method === 'DELETE' && c.url.includes('/folders/previews')),
      ).toBe(true),
    );
  });
});
