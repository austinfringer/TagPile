import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileDetail } from '../lib/api';
import {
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
      memberCount: 0,
      hash: 'abc123hash',
      ...overrides,
    },
    locations: [
      {
        location_id: 1,
        file_id: 10,
        library_id: 3,
        path: 'photos/sunset.jpg',
        last_seen: 1_700_000_000_000,
        missing: 0,
        previous_file_id: 7,
        extension: 'jpg',
        type: 'image',
        created_at: 1_600_000_000_000,
        modified_at: 1_650_000_000_000,
      },
      {
        location_id: 2,
        file_id: 10,
        library_id: 3,
        path: 'old/copy.jpg',
        last_seen: 1_700_000_000_000,
        missing: 1,
        previous_file_id: null,
        extension: 'jpg',
        type: 'image',
        created_at: null,
        modified_at: null,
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
    group: null,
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
// Scenes(1, category) > Outdoor(2, plain) > Landscape(5). Moody(9) has no parent.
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

function stubFetch(body: () => FileDetail | null) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
    if (url === '/api/previews') return json({ previews: [], notFound: [] });
    if (url === '/api/libraries/3/files/10') {
      const value = body();
      return value ? json(value) : json({ error: 'File not found' }, 404);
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
    expect(within(metadata).getByText('abc123hash')).toBeInTheDocument();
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
    expect(within(locations).getByText('Present')).toBeInTheDocument();
    expect(within(locations).getByText('Missing')).toBeInTheDocument();
    expect(within(locations).getByRole('button', { name: 'File #7' })).toBeInTheDocument();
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

  describe('similar files', () => {
    const member = (fileId: number, isPrimary: boolean, path: string, missing = false) => ({
      fileId,
      isPrimary,
      width: 800,
      height: 600,
      size: 2048,
      extension: 'jpg',
      distance: isPrimary ? null : 3,
      locations: [{ locationId: fileId, path, missing }],
    });
    const withGroup = (): FileDetail => ({
      ...detail(),
      group: {
        primaryFileId: 11,
        members: [member(11, true, 'a/main.jpg'), member(10, false, 'b/copy.jpg', true)],
      },
    });

    it('does not show the section without a group', async () => {
      setActiveLibraryId(3);
      stubFetch(() => detail());
      render(FileDetailPage, { id: 10 });
      await screen.findByRole('heading', { name: 'sunset.jpg' });
      expect(screen.queryByRole('region', { name: 'Similar files' })).not.toBeInTheDocument();
    });

    it('lists the members and highlights the file of the URL', async () => {
      setActiveLibraryId(3);
      stubFetch(() => withGroup());
      render(FileDetailPage, { id: 10 });
      const section = await screen.findByRole('region', { name: 'Similar files' });
      expect(
        within(section).getByRole('heading', { name: 'Similar files (2)' }),
      ).toBeInTheDocument();
      expect(within(section).getByText('main.jpg')).toBeInTheDocument();
      expect(within(section).getByText('Primary')).toBeInTheDocument();
      expect(within(section).getByText('distance 3')).toBeInTheDocument();
      expect(within(section).getByText('b/copy.jpg')).toHaveClass('dim');
      const rows = section.querySelectorAll('article.member');
      expect(rows[0]).not.toHaveClass('current');
      expect(rows[1]).toHaveClass('current');
      const thumb = section.querySelector('[data-file-id="11"]');
      expect(thumb).toHaveAttribute('data-context', 'file');
      expect(thumb).toHaveAttribute('data-file-name', 'main.jpg');
      await fireEvent.click(thumb!);
      expect(currentPath()).toBe('/files/11');
      navigate('/');
    });

    it('makes a file primary and reloads', async () => {
      setActiveLibraryId(3);
      const calls = stubFetch(() => withGroup());
      const base = globalThis.fetch;
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === '/api/libraries/3/merges/10/primary') {
          calls.push(`${init?.method} ${String(input)}`);
          return new Response(null, { status: 204 });
        }
        return base(input, init);
      });
      render(FileDetailPage, { id: 10 });
      await fireEvent.click(await screen.findByRole('button', { name: 'Make primary' }));
      await waitFor(() => expect(calls).toContain('PUT /api/libraries/3/merges/10/primary'));
      await waitFor(() =>
        expect(calls.filter((c) => c === '/api/libraries/3/files/10').length).toBeGreaterThan(1),
      );
    });

    it('detaches after a confirm', async () => {
      setActiveLibraryId(3);
      const calls = stubFetch(() => withGroup());
      const base = globalThis.fetch;
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === '/api/libraries/3/merges/10') {
          calls.push(`${init?.method} ${String(input)}`);
          return new Response(null, { status: 204 });
        }
        return base(input, init);
      });
      const confirmFn = vi.fn(() => false);
      vi.stubGlobal('confirm', confirmFn);
      render(FileDetailPage, { id: 10 });
      const button = await screen.findByRole('button', { name: 'Detach' });
      await fireEvent.click(button);
      expect(confirmFn).toHaveBeenCalledWith(
        'Detach this file? It keeps a copy of the tags and is not proposed again.',
      );
      expect(calls.some((c) => c.startsWith('DELETE'))).toBe(false);
      confirmFn.mockReturnValue(true);
      await fireEvent.click(button);
      await waitFor(() => expect(calls).toContain('DELETE /api/libraries/3/merges/10'));
    });
  });

  it('shows the server error for an unknown file', async () => {
    setActiveLibraryId(3);
    stubFetch(() => null);
    render(FileDetailPage, { id: 10 });
    expect(await screen.findByText('File not found')).toBeInTheDocument();
  });

  it('rejects an id that is not a number', async () => {
    stubFetch(() => detail());
    render(FileDetailPage, { id: 'abc' });
    await waitFor(() => expect(screen.getByText('Invalid file ID')).toBeInTheDocument());
  });
});
