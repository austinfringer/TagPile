import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibrarySummary, TagDetail, TagGraph, TagGraphEdge, TagGraphNode } from '../lib/api';
import { navigate } from '../lib/router.svelte';
import { clearTagStore } from '../lib/tagStore.svelte';
import { chooseLibrary } from '../lib/libraryChoice.svelte';
import ManageTagsPage from './ManageTagsPage.svelte';

const PHOTOS: LibrarySummary = {
  library_id: 3,
  name: 'Photos',
  root_path: '/data/photos',
  role: 'owner',
  permissions: { canRead: true, canCreateTag: true, canTagFiles: true, canManageLibrary: true },
};

const node = (tagId: number, name: string, extra: Partial<TagGraphNode> = {}): TagGraphNode => ({
  tagId,
  name,
  color: null,
  isCategory: false,
  fileCount: 0,
  parentName: null,
  aliases: [],
  ...extra,
});

const edge = (subjectTagId: number, tagId: number, flags: Partial<TagGraphEdge>): TagGraphEdge => ({
  subjectTagId,
  tagId,
  parent: false,
  primary: false,
  component: false,
  valueCount: 0,
  ...flags,
});

const GRAPH: TagGraph = {
  tags: [
    node(1, 'Character', { isCategory: true }),
    node(3, 'Mario', { aliases: ['jumpman'], fileCount: 4 }),
    node(5, 'Overalls'),
    node(2, 'Pet'),
  ],
  edges: [
    edge(3, 1, { parent: true, primary: true }),
    edge(3, 2, { parent: true }),
    edge(3, 5, { component: true }),
  ],
};

function detail(tagId: number): TagDetail {
  const tag = GRAPH.tags.find((t) => t.tagId === tagId)!;
  return {
    tag: {
      tag_id: tagId,
      library_id: 3,
      is_category: tag.isCategory ? 1 : 0,
      file_count: tag.fileCount,
      color: null,
      wiki_text: `About ${tag.name}.`,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
    aliases: [
      {
        alias_id: tagId * 10,
        tag_id: tagId,
        library_id: 3,
        text: tag.name,
        is_primary: 1,
        is_shorthand: 0,
      },
    ],
    instances: [],
  } as unknown as TagDetail;
}

function stubFetch(options: { library?: LibrarySummary } = {}) {
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET' });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/libraries') return json({ libraries: [options.library ?? PHOTOS] });
    if (url === '/api/libraries/3/tag-graph') return json(GRAPH);
    const tagMatch = /^\/api\/libraries\/3\/tags\/(\d+)$/.exec(url);
    if (tagMatch && init?.method === undefined) return json({ tag: detail(Number(tagMatch[1])) });
    if (/^\/api\/libraries\/3\/tags\/\d+\/exemplars$/.test(url)) return json({ exemplars: [] });
    if (url.startsWith('/api/libraries/3/tags?')) return json({ total: 0, tags: [] });
    if (url.startsWith('/api/libraries/3/tags/') && init?.method !== undefined) {
      return new Response(null, { status: 204 });
    }
    return json({ error: 'not stubbed' }, 404);
  });
  return calls;
}

const tree = () => screen.getByLabelText('Tag tree');
const graphNode = (name: string) =>
  within(screen.getByLabelText('Tag graph')).getByRole('button', { name });

const tagView = () => screen.getByRole('region', { name: 'Selected tag' });

describe('ManageTagsPage', () => {
  beforeEach(() => navigate('/tags'));

  afterEach(() => {
    cleanup();
    clearTagStore();
    vi.unstubAllGlobals();
  });

  it('opens on the full tree with the categories closed, and shows the graph', async () => {
    stubFetch();
    render(ManageTagsPage, { debounceMs: 0 });
    expect(await screen.findByLabelText('Category')).toHaveValue('/');
    await waitFor(() => expect(within(tree()).getByText('Character')).toBeInTheDocument());
    expect(within(tree()).getByText('Pet')).toBeInTheDocument();
    expect(within(tree()).queryByText('Mario')).not.toBeInTheDocument();
    expect(graphNode('Mario')).toBeInTheDocument();
    expect(graphNode('Overalls')).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Expand Character' }));
    expect(within(tree()).getAllByText('Mario')).toHaveLength(1);
    await fireEvent.click(screen.getByRole('button', { name: 'Expand Pet' }));
    expect(within(tree()).getAllByText('Mario')).toHaveLength(2);
  });

  it('ranks the most used tags when the user clears the category', async () => {
    stubFetch();
    render(ManageTagsPage, { debounceMs: 0 });
    await fireEvent.input(await screen.findByLabelText('Category'), { target: { value: '' } });
    await waitFor(() => expect(screen.getByText('Most used tags')).toBeInTheDocument());
    expect(within(tree()).getByText('Mario')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Expand / })).not.toBeInTheDocument();
  });

  it('filters the tree by name or alias and keeps the ancestors', async () => {
    stubFetch();
    render(ManageTagsPage, { debounceMs: 0 });
    await fireEvent.input(await screen.findByLabelText('Search tags'), {
      target: { value: 'jump' },
    });
    await waitFor(() => expect(within(tree()).getAllByText('Mario')).toHaveLength(2));
    expect(within(tree()).queryByText('Overalls')).not.toBeInTheDocument();
    expect(screen.getByText(/1 of 4/)).toBeInTheDocument();
  });

  it('shows the relationships of the selected tag and removes a parent', async () => {
    const calls = stubFetch();
    render(ManageTagsPage, { debounceMs: 0 });
    await waitFor(() => expect(graphNode('Mario')).toBeInTheDocument());
    await fireEvent.click(graphNode('Mario'));

    const parents = screen.getByRole('region', { name: 'Parents' });
    expect(within(parents).getByText('Character')).toBeInTheDocument();
    expect(within(parents).getByText('Pet')).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Components' })).getByText('Overalls'),
    ).toBeInTheDocument();

    expect(window.location.pathname).toBe('/tags/3');
    expect(await within(tagView()).findByRole('heading', { name: 'Mario' })).toBeInTheDocument();
    expect(await within(tagView()).findByText('About Mario.')).toBeInTheDocument();

    await fireEvent.click(within(parents).getByRole('button', { name: 'Remove parent Pet' }));
    await waitFor(() =>
      expect(calls).toContainEqual({ url: '/api/libraries/3/tags/3/parents/2', method: 'DELETE' }),
    );
    await waitFor(() =>
      expect(calls.filter((c) => c.url === '/api/libraries/3/tag-graph')).toHaveLength(2),
    );
  });

  it('sets the primary parent', async () => {
    const calls = stubFetch();
    render(ManageTagsPage, { debounceMs: 0 });
    await waitFor(() => expect(graphNode('Mario')).toBeInTheDocument());
    await fireEvent.click(graphNode('Mario'));
    await fireEvent.click(screen.getByRole('button', { name: 'Primary parent Pet' }));
    await waitFor(() =>
      expect(calls).toContainEqual({ url: '/api/libraries/3/tags/3/parents/2', method: 'PUT' }),
    );
  });

  it('draws the small graph around a tag selected in the tree, and expands it', async () => {
    stubFetch();
    render(ManageTagsPage, { debounceMs: 0 });
    await waitFor(() => expect(within(tree()).getByText('Pet')).toBeInTheDocument());
    await fireEvent.click(within(tree()).getByText('Pet'));
    expect(screen.getByText('Around')).toBeInTheDocument();
    expect(graphNode('Mario')).toBeInTheDocument();
    expect(
      within(screen.getByLabelText('Tag graph')).queryByRole('button', { name: 'Character' }),
    ).not.toBeInTheDocument();

    await fireEvent.click(screen.getByRole('button', { name: 'Show full graph' }));
    const modal = screen.getByRole('dialog', { name: 'Tag relationships graph' });
    const modalGraph = () => within(within(modal).getByLabelText('Tag graph'));
    expect(modalGraph().getByRole('button', { name: 'Pet' })).toBeInTheDocument();
    expect(modalGraph().queryByRole('button', { name: 'Character' })).not.toBeInTheDocument();
    await fireEvent.click(within(modal).getByRole('button', { name: 'Show all tags' }));
    expect(modalGraph().getByRole('button', { name: 'Character' })).toBeInTheDocument();

    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Tag relationships graph' })).toBeNull();
  });

  it('opens the tag in the path', async () => {
    stubFetch();
    navigate('/tags/5');
    render(ManageTagsPage, { debounceMs: 0 });
    const view = await screen.findByRole('region', { name: 'Selected tag' });
    expect(await within(view).findByRole('heading', { name: 'Overalls' })).toBeInTheDocument();
    expect(screen.getByText('Around')).toBeInTheDocument();

    navigate('/tags');
    await waitFor(() => expect(within(tagView()).getByText(/Select a tag/)).toBeInTheDocument());
  });

  it('hides the edit controls from a viewer', async () => {
    stubFetch({
      library: {
        ...PHOTOS,
        role: 'viewer',
        permissions: { ...PHOTOS.permissions, canCreateTag: false },
      },
    });
    render(ManageTagsPage, { debounceMs: 0 });
    await waitFor(() => expect(graphNode('Mario')).toBeInTheDocument());
    await fireEvent.click(graphNode('Mario'));
    expect(screen.getByRole('region', { name: 'Parents' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove parent Pet' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New tag/ })).not.toBeInTheDocument();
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
    render(ManageTagsPage, { debounceMs: 0 });
    await fireEvent.change(await screen.findByLabelText('Library'), { target: { value: '4' } });

    await waitFor(() =>
      expect(urls.some((u) => u.startsWith('/api/libraries/4/tag-graph'))).toBe(true),
    );
    cleanup();
    render(ManageTagsPage, { debounceMs: 0 });
    expect(await screen.findByLabelText('Library')).toHaveValue('4');
    chooseLibrary(null);
  });
});
