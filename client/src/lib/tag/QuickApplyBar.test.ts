import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TagSummary } from '../api';
import QuickApplyBar from './QuickApplyBar.svelte';

const tag = (tagId: number, name: string, extra: Partial<TagSummary> = {}): TagSummary => ({
  tagId,
  name,
  color: null,
  isCategory: false,
  fileCount: 1,
  parentName: null,
  ...extra,
});

function stubFetch(tags: TagSummary[]) {
  const posts: unknown[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    if (init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)));
      return new Response(
        JSON.stringify({
          tag: {
            tag: { tag_id: 99, library_id: 3, is_category: 0, file_count: 0, color: null },
            aliases: [],
            instances: [],
          },
        }),
        { status: 201 },
      );
    }
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const found = tags.filter((t) => t.name.toLowerCase().startsWith(q));
    return new Response(JSON.stringify({ total: found.length, tags: found }), { status: 200 });
  });
  return posts;
}

const box = () => screen.getByLabelText('Tags to apply') as HTMLInputElement;

async function type(text: string) {
  await fireEvent.input(box(), { target: { value: text } });
}

function setup(tags: TagSummary[], canCreate = true) {
  const posts = stubFetch(tags);
  const onApply = vi.fn(async () => {});
  const onClose = vi.fn();
  render(QuickApplyBar, {
    libraryId: 3,
    canCreate,
    targetLabel: '2 files',
    debounceMs: 1,
    onApply,
    onClose,
  });
  return { posts, onApply, onClose };
}

describe('QuickApplyBar', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('completes a tag name with Tab and offers Create for a new name', async () => {
    setup([tag(1, 'note')]);
    await type('no');
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
    expect(screen.getAllByRole('option')[1]).toHaveTextContent('Create “no”');
    await fireEvent.keyDown(box(), { key: 'Tab' });
    expect(box().value).toBe('note');
  });

  it('puts the number and the text above the tags for a value', async () => {
    setup([tag(1, 'note'), tag(2, '5star')]);
    await type('note:5');
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3));
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveTextContent('Add the number 5');
    expect(options[1]).toHaveTextContent('Add the text “5”');
    expect(options[2]).toHaveTextContent('5star');

    await type('note:5a');
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
    expect(screen.getByRole('option')).toHaveTextContent('Add the text “5a”');
  });

  it('writes a picked text value in quotes when it reads as a number', async () => {
    setup([]);
    await type('note:5');
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
    await fireEvent.keyDown(box(), { key: 'ArrowDown' });
    await fireEvent.keyDown(box(), { key: 'Tab' });
    expect(box().value).toBe('note:"5" ');
  });

  it('applies on Enter: one instance for each tag, a value for each entry, new tags created', async () => {
    const { posts, onApply } = setup([tag(1, 'note'), tag(2, 'cat')]);
    await type('note:abc note:efg cat newtag');
    await fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(posts).toEqual([{ alias: 'newtag' }]);
    expect(onApply).toHaveBeenCalledWith([
      { op: 'tag', tagId: 2 },
      { op: 'tag', tagId: 99 },
      { op: 'addValue', tagId: 1, value: { kind: 'text', text: 'abc' } },
      { op: 'addValue', tagId: 1, value: { kind: 'text', text: 'efg' } },
    ]);
  });

  it('shows an error for an unknown tag when the user cannot create tags', async () => {
    const { onApply } = setup([], false);
    await type('mystery');
    await fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(screen.getByText(/No tag “mystery”/)).toBeInTheDocument());
    expect(onApply).not.toHaveBeenCalled();
  });

  it('creates no tag when the terms make more than 50 operations', async () => {
    const { posts, onApply } = setup([]);
    await type(Array.from({ length: 51 }, (_, i) => `new${i}`).join(' '));
    await fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(screen.getByText(/Apply at most 50/)).toBeInTheDocument());
    expect(posts).toEqual([]);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('creates no tag when a number is too large', async () => {
    const { posts, onApply } = setup([]);
    await type('newtag:1e999');
    await fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(screen.getByText(/too large/)).toBeInTheDocument());
    expect(posts).toEqual([]);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('closes on Escape when no list is open', async () => {
    const { onClose } = setup([]);
    await fireEvent.keyDown(box(), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
