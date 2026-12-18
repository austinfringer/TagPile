import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TagSummary } from '../api';
import { toasts } from '../toast.svelte';
import TagAutocompleteInput from './TagAutocompleteInput.svelte';

const tag = (tagId: number, name: string, extra: Partial<TagSummary> = {}): TagSummary => ({
  tagId,
  name,
  color: null,
  isCategory: false,
  fileCount: 1,
  parentName: null,
  ...extra,
});

interface Call {
  method: string;
  url: string;
  body: unknown;
}

function stubFetch(tags: TagSummary[], create: () => Response = created) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method === 'POST') return create();
    return new Response(JSON.stringify({ total: tags.length, tags }), { status: 200 });
  });
  return calls;
}

function created() {
  return new Response(
    JSON.stringify({
      tag: {
        tag: { tag_id: 42, library_id: 3, is_category: 0, file_count: 0, color: '#123456' },
        aliases: [
          { alias_id: 1, tag_id: 42, library_id: 3, text: 'new', is_primary: 1, is_shorthand: 0 },
        ],
        instances: [],
      },
    }),
    { status: 201 },
  );
}

const input = () => screen.getByLabelText('Tag value');

async function type(text: string) {
  await fireEvent.input(input(), { target: { value: text } });
  await waitFor(() => expect(screen.getByRole('listbox')).toBeInTheDocument());
}

describe('TagAutocompleteInput', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('lists matches with the matched alias and offers Create last', async () => {
    stubFetch([tag(1, 'luigi', { matchedAlias: 'green_mario' })]);
    render(TagAutocompleteInput, { libraryId: 3, debounceMs: 1 });
    await type('gre');
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveTextContent('luigi');
    expect(options[0]).toHaveTextContent('alias “green_mario”');
    expect(options[1]).toHaveTextContent('Create “gre”');
  });

  it('hides Create when a tag has the typed text as an alias, in any case', async () => {
    stubFetch([tag(1, 'luigi', { matchedAlias: 'Green' }), tag(2, 'greenery')]);
    render(TagAutocompleteInput, { libraryId: 3, debounceMs: 1 });
    await type('green');
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(screen.queryByText(/Create/)).not.toBeInTheDocument();
  });

  it('hides Create when the exact match is the excluded tag', async () => {
    stubFetch([tag(5, 'self')]);
    render(TagAutocompleteInput, { libraryId: 3, debounceMs: 1, excludeTagId: 5 });
    await fireEvent.input(input(), { target: { value: 'self' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('picks the highlighted tag with Tab', async () => {
    const calls = stubFetch([tag(1, 'newt', { color: '#00ff00' })]);
    const onSelect = vi.fn();
    render(TagAutocompleteInput, { libraryId: 3, debounceMs: 1, onSelect });
    await type('new');
    await fireEvent.keyDown(input(), { key: 'Tab' });
    expect(onSelect).toHaveBeenCalledWith({ tagId: 1, name: 'newt', color: '#00ff00' });
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('hides Create when allowCreate is false', async () => {
    stubFetch([tag(1, 'newt')]);
    render(TagAutocompleteInput, { libraryId: 3, debounceMs: 1, allowCreate: false });
    await type('new');
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });

  it('offers Create alone when nothing matches, and Enter creates and selects the tag', async () => {
    const calls = stubFetch([]);
    const onSelect = vi.fn();
    render(TagAutocompleteInput, { libraryId: 3, debounceMs: 1, onSelect });
    await type('new');
    await fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() =>
      expect(onSelect).toHaveBeenCalledWith({ tagId: 42, name: 'new', color: '#123456' }),
    );
    const post = calls.filter((c) => c.method === 'POST');
    expect(post).toHaveLength(1);
    expect(post[0]!.url).toContain('/libraries/3/tags');
    expect(post[0]!.body).toEqual({ alias: 'new' });
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('keeps the text and shows a toast when the create fails', async () => {
    stubFetch([], () => new Response(JSON.stringify({ error: 'alias taken' }), { status: 409 }));
    const onSelect = vi.fn();
    render(TagAutocompleteInput, { libraryId: 3, debounceMs: 1, onSelect });
    await type('dup');
    await fireEvent.mouseDown(screen.getByText(/Create/));
    await waitFor(() =>
      expect(toasts().some((t) => t.kind === 'error' && t.message.includes('dup'))).toBe(true),
    );
    expect(onSelect).not.toHaveBeenCalled();
    expect(input()).toHaveValue('dup');
  });
});
