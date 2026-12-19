import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Exemplar } from '../api';
import { clearPreviews } from '../previews.svelte';
import { clearSelection, selectionIds } from '../selection.svelte';
import { dismissToast, toasts } from '../toast.svelte';
import ExemplarsSection from './ExemplarsSection.svelte';
import { buildWikiTagLookup } from './wiki';

const lookup = buildWikiTagLookup([{ tagId: 8, name: 'Golden Hour', color: '#f59e0b' }], []);

function make(
  fileId: number,
  polarity: 'positive' | 'negative',
  description = '',
  position = 0,
): Exemplar {
  return {
    fileId,
    polarity,
    description,
    position,
    createdAt: '',
    updatedAt: '',
    file: {
      fileId,
      name: `f${fileId}.png`,
      path: `f${fileId}.png`,
      type: 'image',
      extension: 'png',
      size: 1,
      missing: false,
      locationCount: 1,
    },
  } as unknown as Exemplar;
}

interface Call {
  url: string;
  method: string;
  body: unknown;
}

function stubApi(list: () => Exemplar[], failing: (call: Call) => boolean = () => false) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const call = { url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/previews') return json({ previews: [], pending: [], notFound: [] });
    // The file browser of the add buttons.
    if (url === '/api/libraries') {
      return json({
        libraries: [
          {
            library_id: 3,
            name: 'Photos',
            root_path: '/data/photos',
            role: 'owner',
            permissions: {
              canRead: true,
              canCreateTag: true,
              canTagFiles: true,
              canManageLibrary: true,
            },
          },
        ],
      });
    }
    if (url === '/api/libraries/3/tag-graph') return json({ tags: [], edges: [] });
    if (url === '/api/libraries/3/tag-counts') return json({ counts: {}, truncated: false });
    if (url.startsWith('/api/libraries/3/autocomplete')) return json({ completions: [] });
    if (url.startsWith('/api/libraries/3/files?')) {
      const files = [20, 21].map((id) => make(id, 'positive').file);
      return json({ total: files.length, files });
    }
    if (url === '/api/libraries/3/selection/resolve') {
      const { selection } = call.body as { selection: { fileIds: number[] } };
      return json({
        total: selection.fileIds.length,
        files: selection.fileIds.map((id) => make(id, 'positive').file),
      });
    }
    if (!url.startsWith('/api/libraries/3/tags/6/')) return json({ error: 'not stubbed' }, 404);
    if (failing(call)) return json({ error: 'Forbidden' }, 403);
    if (method === 'GET') return json({ exemplars: list() });
    if (method === 'DELETE' || url.endsWith('exemplar-order')) {
      return new Response(null, { status: 204 });
    }
    return json({ exemplar: list()[0] }, 200);
  });
  return calls;
}

const props = { libraryId: 3, tagId: 6, lookup, debounceMs: 0 };

describe('ExemplarsSection', () => {
  afterEach(() => {
    cleanup();
    clearPreviews();
    vi.unstubAllGlobals();
    for (const t of [...toasts()]) dismissToast(t.id);
  });

  it('splits the galleries in server order', async () => {
    stubApi(() => [make(10, 'positive'), make(11, 'positive'), make(12, 'negative')]);
    render(ExemplarsSection, props);
    const examples = await screen.findByRole('region', { name: 'Examples' });
    await waitFor(() => expect(within(examples).getAllByRole('article')).toHaveLength(2));
    expect(
      within(examples)
        .getAllByRole('article')
        .map((a) => a.getAttribute('aria-label')),
    ).toEqual(['f10.png', 'f11.png']);
    const non = screen.getByRole('region', { name: 'Not examples' });
    expect(within(non).getAllByRole('article')).toHaveLength(1);
  });

  it('shows placeholders when empty', async () => {
    stubApi(() => []);
    render(ExemplarsSection, props);
    expect(await screen.findByText(/No examples yet/)).toBeInTheDocument();
    expect(screen.getByText('No non-examples yet.')).toBeInTheDocument();
  });

  it('renders tag links in the description', async () => {
    stubApi(() => [make(10, 'positive', 'Has [[Golden Hour]]')]);
    render(ExemplarsSection, props);
    expect(await screen.findByText('Golden Hour')).toHaveClass('tag-chip');
  });

  it('opens the file page on a tile click', async () => {
    stubApi(() => [make(10, 'positive')]);
    render(ExemplarsSection, props);
    await fireEvent.click(await screen.findByTitle('f10.png'));
    expect(window.location.pathname).toBe('/files/10');
  });

  it('edits a description and reloads', async () => {
    const calls = stubApi(() => [make(10, 'positive', 'Old')]);
    render(ExemplarsSection, props);
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Edit description of f10.png' }),
    );
    await fireEvent.input(screen.getByLabelText('Description of f10.png'), {
      target: { value: 'New' },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Save description of f10.png' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
        polarity: 'positive',
        description: 'New',
      }),
    );
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2));
  });

  it('moves a tile to the other gallery without a description', async () => {
    const calls = stubApi(() => [make(10, 'positive', 'Old')]);
    render(ExemplarsSection, props);
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Move f10.png to Not examples' }),
    );
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.url).toBe('/api/libraries/3/tags/6/exemplars/10');
    expect(put.body).toEqual({ polarity: 'negative' });
  });

  it('removes a tile', async () => {
    const calls = stubApi(() => [make(10, 'positive')]);
    render(ExemplarsSection, props);
    await fireEvent.click(await screen.findByRole('button', { name: 'Remove f10.png' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/exemplars/10'))).toBe(
        true,
      ),
    );
  });

  it('shows an error toast when Remove fails', async () => {
    stubApi(
      () => [make(10, 'positive')],
      (c) => c.method === 'DELETE',
    );
    render(ExemplarsSection, props);
    await fireEvent.click(await screen.findByRole('button', { name: 'Remove f10.png' }));
    await waitFor(() =>
      expect(toasts().at(-1)).toMatchObject({ kind: 'error', message: 'Forbidden' }),
    );
  });
});

describe('ExemplarsSection reorder and add', () => {
  afterEach(() => {
    cleanup();
    clearPreviews();
    clearSelection();
    vi.unstubAllGlobals();
    for (const t of [...toasts()]) dismissToast(t.id);
  });

  const three = () => [make(10, 'positive'), make(11, 'positive'), make(12, 'positive')];

  it('moves a tile later and sends the full order', async () => {
    const calls = stubApi(three);
    render(ExemplarsSection, props);
    await fireEvent.click(await screen.findByRole('button', { name: 'Move f10.png later' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('exemplar-order'))).toBe(true));
    const put = calls.find((c) => c.url.endsWith('exemplar-order'))!;
    expect(put.url).toBe('/api/libraries/3/tags/6/exemplar-order');
    expect(put.body).toEqual({ polarity: 'positive', fileIds: [11, 10, 12] });
  });

  it('disables the edge move buttons', async () => {
    stubApi(three);
    render(ExemplarsSection, props);
    expect(await screen.findByRole('button', { name: 'Move f10.png earlier' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move f12.png later' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move f11.png later' })).toBeEnabled();
  });

  /** Opens the file browser with one add button, selects files, and adds them. */
  async function browseAndAdd(button: string, names: string[], addLabel: string) {
    await fireEvent.click(await screen.findByRole('button', { name: button }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: addLabel })).toBeDisabled();
    for (const name of names) {
      await fireEvent.click(await within(dialog).findByTitle(name), { ctrlKey: true });
    }
    await fireEvent.click(within(dialog).getByRole('button', { name: addLabel }));
  }

  it('adds the files selected in the file browser as non-examples', async () => {
    const calls = stubApi(() => []);
    render(ExemplarsSection, props);
    await browseAndAdd('Add non-examples…', ['f20.png', 'f21.png'], 'Add as non-examples');
    await waitFor(() => expect(toasts().at(-1)).toMatchObject({ kind: 'success' }));
    const puts = calls.filter((c) => c.method === 'PUT');
    expect(puts.map((c) => c.url)).toEqual([
      '/api/libraries/3/tags/6/exemplars/20',
      '/api/libraries/3/tags/6/exemplars/21',
    ]);
    expect(puts.every((c) => (c.body as { polarity: string }).polarity === 'negative')).toBe(true);
    expect(toasts().at(-1)?.message).toBe('Added 2 non-examples');
    // The modal closes and leaves no selection behind.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(selectionIds()).toEqual([]);
  });

  it('keeps going after a failed file and reports it', async () => {
    stubApi(
      () => [],
      (c) => c.url.endsWith('/exemplars/20'),
    );
    render(ExemplarsSection, props);
    await browseAndAdd('Add examples…', ['f20.png', 'f21.png'], 'Add as examples');
    await waitFor(() => expect(toasts().at(-1)).toMatchObject({ kind: 'error' }));
    expect(toasts().at(-1)?.message).toBe('Added 1 example; 1 file failed');
  });

  it('closes the file browser on Cancel without changes', async () => {
    const calls = stubApi(() => []);
    render(ExemplarsSection, props);
    await fireEvent.click(await screen.findByRole('button', { name: 'Add examples…' }));
    const dialog = screen.getByRole('dialog', { name: 'Add examples' });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });
});
