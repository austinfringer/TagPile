import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileDetail } from '../lib/api';
import {
  activeLibraryId,
  notifyRelationshipChanged,
  setActiveLibraryId,
} from '../lib/contextmenu/contextmenu.svelte';
import { clearPreviews } from '../lib/previews.svelte';
import { currentPath, navigate, queryParam } from '../lib/router.svelte';
import { clearTagStore } from '../lib/tagStore.svelte';
import FileDetailPage from './FileDetailPage.svelte';

function detail(overrides: Partial<FileDetail['file']> = {}): FileDetail {
  return {
    file: {
      fileId: 10,
      name: 'sunset.jpg',
      path: 'photos/sunset.jpg',
      type: 'image',
      extension: 'jpg',
      size: 2048,
      missing: false,
      locationCount: 2,
      variantCount: 1,
      coverLocationId: 1,
      ...overrides,
    },
    locations: [
      {
        locationId: 1,
        path: 'photos/sunset.jpg',
        missing: false,
        extension: 'jpg',
        type: 'image',
        createdAt: 1_600_000_000_000,
        modifiedAt: 1_650_000_000_000,
        contentHash: 'abc123hash',
        size: 2048,
        width: 640,
        height: 480,
        isCover: true,
      },
      {
        locationId: 2,
        path: 'old/copy.jpg',
        missing: true,
        extension: 'jpg',
        type: 'image',
        createdAt: null,
        modifiedAt: null,
        contentHash: 'abc123hash',
        size: 2048,
        width: 640,
        height: 480,
        isCover: false,
      },
    ],
    instances: [
      { tagId: 5, name: 'Landscape', values: [{ valueId: 50, kind: 'text', text: 'Coastline' }] },
      { tagId: 6, name: 'Golden Hour', values: [{ valueId: 51, kind: 'tag', refTagId: 8 }] },
      { tagId: 9, name: 'Moody', values: [], exemplar: 'positive' },
    ],
    tags: {
      5: {
        tagId: 5,
        name: 'Landscape',
        color: '#10b981',
        isCategory: false,
        fileCount: 1,
        parentName: null,
      },
      6: {
        tagId: 6,
        name: 'Golden Hour',
        color: '#f59e0b',
        isCategory: false,
        fileCount: 1,
        parentName: null,
      },
      8: {
        tagId: 8,
        name: 'Sun',
        color: '#ef4444',
        isCategory: false,
        fileCount: 1,
        parentName: null,
      },
      9: {
        tagId: 9,
        name: 'Moody',
        color: null,
        isCategory: false,
        fileCount: 1,
        parentName: null,
      },
    },
  };
}

const graphNode = (tagId: number, name: string, isCategory = false) => ({
  tagId,
  name,
  color: null,
  isCategory,
  fileCount: 0,
  parentName: null,
  aliases: [],
});
const graphParent = (subjectTagId: number, tagId: number) => ({
  subjectTagId,
  tagId,
  parent: true,
  primary: true,
  component: false,
  valueCount: 0,
});
const GRAPH = {
  tags: [
    graphNode(1, 'Scenes', true),
    graphNode(2, 'Outdoor'),
    graphNode(5, 'Landscape'),
    graphNode(6, 'Golden Hour'),
    graphNode(8, 'Sun'),
    graphNode(9, 'Moody'),
  ],
  edges: [graphParent(2, 1), graphParent(5, 2)],
};

function stubFetch(body: () => FileDetail | null, canTagFiles = true) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
    if (url === '/api/previews') return json({ previews: [], notFound: [] });
    if (url === '/api/libraries/3/files/10') {
      const value = body();
      return value ? json(value) : json({ error: 'File not found' }, 404);
    }
    if (url === '/api/libraries') {
      return json({
        libraries: [
          {
            library_id: 3,
            name: 'L',
            root_path: null,
            role: 'r',
            permissions: {
              canRead: true,
              canCreateTag: false,
              canTagFiles,
              canManageLibrary: false,
            },
          },
        ],
      });
    }
    if (init?.method === 'PUT' || init?.method === 'POST') {
      if (url.startsWith('/api/libraries/3/')) return json({ fileId: 11 });
    }
    if (url === '/api/libraries/3/tag-graph') return json(GRAPH);
    return json({ error: 'Not found' }, 404);
  });
  return calls;
}

describe('FileDetailPage', () => {
  afterEach(() => {
    cleanup();
    clearPreviews();
    clearTagStore();
    vi.unstubAllGlobals();
  });

  it('shows the content, metadata, tags with values, and locations', async () => {
    setActiveLibraryId(3);
    stubFetch(() => detail());
    render(FileDetailPage, { id: '10' });

    expect(await screen.findByRole('heading', { name: 'sunset.jpg' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'sunset.jpg' })).toHaveAttribute(
      'src',
      '/api/files/10/content',
    );

    const metadata = screen.getByRole('region', { name: 'Metadata' });
    expect(within(metadata).getByText('2.0 KB (2048 bytes)')).toBeInTheDocument();

    const tags = screen.getByRole('region', { name: 'Tags' });
    expect(within(tags).getByRole('heading', { name: 'Tags (3)' })).toBeInTheDocument();
    expect(within(tags).getByText('Coastline')).toBeInTheDocument();
    expect(within(tags).getByRole('button', { name: 'Sun' })).toBeInTheDocument();
    expect(
      within(tags).getByRole('button', { name: 'Landscape' }).closest('[data-context="tag"]'),
    ).toHaveAttribute('data-attached-file', '10');

    expect(within(tags).getByRole('button', { name: 'Moody' })).toHaveAttribute(
      'data-exemplar',
      'positive',
    );
    expect(
      within(tags).getByRole('button', { name: 'Landscape' }).closest('[data-context="tag"]'),
    ).not.toHaveAttribute('data-exemplar');

    const locations = screen.getByRole('region', { name: 'Locations' });
    expect(
      within(locations).getByRole('button', { name: 'photos/sunset.jpg' }),
    ).toBeInTheDocument();
    expect(within(locations).getByText('Missing')).toBeInTheDocument();
    expect(within(locations).getByText('Cover')).toBeInTheDocument();
    expect(within(locations).getByText('640 × 480')).toBeInTheDocument();
  });

  it('shows one row for each content hash and hides actions for a single cluster', async () => {
    setActiveLibraryId(3);
    stubFetch(() => detail());
    render(FileDetailPage, { id: 10 });
    const locations = await screen.findByRole('region', { name: 'Locations' });
    expect(within(locations).getAllByRole('article')).toHaveLength(1);
    expect(within(locations).queryByRole('button', { name: 'Detach' })).not.toBeInTheDocument();
    expect(within(locations).queryByRole('button', { name: 'Make cover' })).not.toBeInTheDocument();
  });

  function twoClusters(): FileDetail {
    const base = detail();
    return {
      ...base,
      file: { ...base.file, locationCount: 3, variantCount: 2 },
      locations: [
        ...base.locations,
        {
          ...base.locations[0]!,
          locationId: 3,
          path: 'edits/sunset2.jpg',
          contentHash: 'other',
          isCover: false,
        },
      ],
    };
  }

  it('makes another cluster the cover and reloads', async () => {
    setActiveLibraryId(3);
    let current = twoClusters();
    const calls = stubFetch(() => current);
    render(FileDetailPage, { id: 10 });
    const locations = await screen.findByRole('region', { name: 'Locations' });
    await waitFor(() =>
      expect(within(locations).getAllByRole('button', { name: 'Detach' })).toHaveLength(2),
    );
    expect(within(locations).getAllByRole('article')).toHaveLength(2);

    current = {
      ...current,
      locations: current.locations.map((l) => ({ ...l, isCover: l.locationId === 3 })),
    };
    await fireEvent.click(within(locations).getByRole('button', { name: 'Make cover' }));
    await waitFor(() => expect(calls).toContain('PUT /api/libraries/3/files/10/cover'));
    await waitFor(() => {
      const first = within(locations).getAllByRole('article')[0]!;
      expect(within(first).getByText('edits/sunset2.jpg')).toBeInTheDocument();
      expect(within(first).getByText('Cover')).toBeInTheDocument();
    });
  });

  it('detaches a cluster and refreshes', async () => {
    setActiveLibraryId(3);
    let current = twoClusters();
    const calls = stubFetch(() => current);
    render(FileDetailPage, { id: 10 });
    const locations = await screen.findByRole('region', { name: 'Locations' });
    await waitFor(() =>
      expect(within(locations).getAllByRole('button', { name: 'Detach' })).toHaveLength(2),
    );
    current = { ...current, locations: current.locations.filter((l) => l.locationId !== 3) };
    const row = within(locations).getByText('edits/sunset2.jpg').closest('article')!;
    await fireEvent.click(within(row as HTMLElement).getByRole('button', { name: 'Detach' }));
    await waitFor(() => expect(calls).toContain('POST /api/libraries/3/locations/3/detach'));
    await waitFor(() => expect(within(locations).getAllByRole('article')).toHaveLength(1));
  });

  it('shows no action buttons without can_tag_files', async () => {
    setActiveLibraryId(3);
    stubFetch(() => twoClusters(), false);
    render(FileDetailPage, { id: 10 });
    const locations = await screen.findByRole('region', { name: 'Locations' });
    await waitFor(() => expect(within(locations).getAllByRole('article')).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(within(locations).queryByRole('button', { name: 'Detach' })).not.toBeInTheDocument();
    expect(within(locations).queryByRole('button', { name: 'Make cover' })).not.toBeInTheDocument();
  });

  it('groups the tags under their nearest category through plain parents', async () => {
    setActiveLibraryId(3);
    stubFetch(() => detail());
    render(FileDetailPage, { id: 10 });
    const scenes = await screen.findByRole('region', { name: 'Scenes' });
    expect(within(scenes).getByRole('button', { name: 'Landscape' })).toBeInTheDocument();
    const other = screen.getByRole('region', { name: 'Uncategorized' });
    expect(within(other).getByRole('button', { name: 'Moody' })).toBeInTheDocument();
  });

  it('opens the tag page and the folder of a location', async () => {
    setActiveLibraryId(3);
    stubFetch(() => detail());
    render(FileDetailPage, { id: 10 });

    await fireEvent.click(await screen.findByRole('button', { name: 'Landscape' }));
    expect(currentPath()).toBe('/tags/5');

    await fireEvent.click(screen.getByRole('button', { name: 'photos/sunset.jpg' }));
    expect(currentPath()).toBe('/');
    expect(queryParam('path')).toBe('photos');
    navigate('/');
  });

  it('shows a fallback when every location is missing', async () => {
    setActiveLibraryId(3);
    stubFetch(() => detail({ missing: true }));
    render(FileDetailPage, { id: 10 });

    expect(await screen.findByText('Every location of this file is missing.')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'sunset.jpg' })).not.toBeInTheDocument();
  });

  it('reloads after a tag change from the context menu', async () => {
    setActiveLibraryId(3);
    let current = detail();
    stubFetch(() => current);
    render(FileDetailPage, { id: 10 });
    await screen.findByRole('heading', { name: 'Tags (3)' });

    current = { ...current, instances: current.instances.slice(0, 1) };
    notifyRelationshipChanged();
    expect(await screen.findByRole('heading', { name: 'Tags (1)' })).toBeInTheDocument();
  });

  it('rejects an id that is not a number', async () => {
    stubFetch(() => detail());
    render(FileDetailPage, { id: 'abc' });
    await waitFor(() => expect(screen.getByText('Invalid file ID')).toBeInTheDocument());
  });

  it('finds a file of a library that is not the active one', async () => {
    setActiveLibraryId(3);
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (value: unknown, status = 200) =>
        new Response(JSON.stringify(value), { status });
      if (url === '/api/libraries') {
        const permissions = { canTagFiles: true };
        return json({
          libraries: [
            { library_id: 3, name: 'One', permissions },
            { library_id: 4, name: 'Two', permissions },
          ],
        });
      }
      if (url === '/api/libraries/4/files/10') return json(detail());
      return json({ error: 'File not found' }, 404);
    });
    render(FileDetailPage, { id: '10' });

    expect(await screen.findByRole('heading', { name: 'sunset.jpg' })).toBeInTheDocument();
    expect(activeLibraryId()).toBe(4);
  });
});
