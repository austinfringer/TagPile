import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Exemplar } from '../api';
import { relationshipStamp, setActiveLibraryId } from '../contextmenu/contextmenu.svelte';
import ExemplarModal from './ExemplarModal.svelte';

function exemplar(description: string, polarity = 'positive'): Exemplar {
  return {
    fileId: 10,
    polarity,
    description,
    position: 0,
    createdAt: '',
    updatedAt: '',
    file: {},
  } as unknown as Exemplar;
}

function stubApi(opts: { list?: Exemplar[]; putStatus?: number } = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/libraries/3/tags/6/exemplars') return json({ exemplars: opts.list ?? [] });
    if (url === '/api/libraries/3/tags/6/exemplars/10' && init?.method === 'PUT') {
      if (opts.putStatus && opts.putStatus >= 400) {
        return json({ error: 'File not found' }, opts.putStatus);
      }
      return json({ exemplar: exemplar('x') }, 201);
    }
    if (url.startsWith('/api/libraries/3/tags?')) {
      return json({
        total: 1,
        tags: [{ tagId: 6, name: 'sunset', color: '#f59e0b', isCategory: false, fileCount: 1 }],
      });
    }
    return json({ error: 'Not found' }, 404);
  });
  return calls;
}

const base = { fileId: 10, libraryId: 3, debounceMs: 1 };

describe('ExemplarModal', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('saves a new exemplar', async () => {
    setActiveLibraryId(3);
    const calls = stubApi();
    const onClose = vi.fn();
    const before = relationshipStamp();
    render(ExemplarModal, { ...base, tagId: 6, tagName: 'sunset', polarity: 'positive', onClose });

    await fireEvent.input(screen.getByLabelText('Description'), { target: { value: 'Nice' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    const put = calls.find((c) => c.init?.method === 'PUT');
    expect(put?.init?.body).toBe(JSON.stringify({ polarity: 'positive', description: 'Nice' }));
    expect(relationshipStamp()).toBe(before + 1);
  });

  it('shows an existing exemplar', async () => {
    stubApi({ list: [exemplar('Old text')] });
    render(ExemplarModal, {
      ...base,
      tagId: 6,
      tagName: 'sunset',
      polarity: 'positive',
      onClose: vi.fn(),
    });
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('Old text'));
    expect(screen.getByRole('dialog', { name: 'Edit exemplar' })).toBeInTheDocument();
  });

  it('uses the given polarity', async () => {
    const calls = stubApi();
    const onClose = vi.fn();
    render(ExemplarModal, { ...base, tagId: 6, tagName: 'sunset', polarity: 'negative', onClose });
    expect(screen.getByRole('radio', { name: 'Not an example' })).toBeChecked();
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const put = calls.find((c) => c.init?.method === 'PUT');
    expect(JSON.parse(String(put?.init?.body)).polarity).toBe('negative');
  });

  it('needs a tag from the picker when no tag is given', async () => {
    const calls = stubApi();
    const onClose = vi.fn();
    render(ExemplarModal, { ...base, polarity: 'positive', onClose });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await fireEvent.input(screen.getByLabelText('Tag'), { target: { value: 'sun' } });
    await waitFor(() => expect(screen.getByRole('listbox')).toBeInTheDocument());
    await fireEvent.mouseDown(screen.getByText('sunset'));

    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(calls.some((c) => c.url === '/api/libraries/3/tags/6/exemplars/10')).toBe(true);
  });

  it('shows an API error and stays open', async () => {
    stubApi({ putStatus: 404 });
    const onClose = vi.fn();
    render(ExemplarModal, { ...base, tagId: 6, tagName: 'sunset', polarity: 'positive', onClose });
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('File not found')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on Escape', async () => {
    stubApi();
    const onClose = vi.fn();
    render(ExemplarModal, { ...base, tagId: 6, tagName: 'sunset', polarity: 'positive', onClose });
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
