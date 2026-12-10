import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import type { FileSummary, FolderEntry } from '../api';
import { createFolderListing } from './folderListing.svelte';

const ensurePreviews = vi.hoisted(() => vi.fn());
vi.mock('../previews.svelte', () => ({ ensurePreviews }));

const file = (fileId: number): FileSummary => ({ fileId, name: `f${fileId}.png` }) as FileSummary;
const fileEntry = (fileId: number): FolderEntry => ({
  kind: 'file',
  locationId: fileId,
  path: `f${fileId}.png`,
  name: `f${fileId}.png`,
  missing: false,
  file: file(fileId),
});
const dirEntry = (name: string, previewFileIds: number[]): FolderEntry => ({
  kind: 'directory',
  path: name,
  name,
  fileCount: 1,
  missingCount: 0,
  previewFileIds,
  pinned: false,
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createFolderListing', () => {
  let cleanup: () => void;
  beforeEach(() => ensurePreviews.mockClear());
  afterEach(() => cleanup?.());

  function setup(fetchFn: typeof fetch, extra: Record<string, unknown> = {}) {
    const state = $state({ path: '', q: '', size: 2, library: 1 as number | null });
    const onFiles = vi.fn();
    const onMissingFolder = vi.fn();
    let listing!: ReturnType<typeof createFolderListing>;
    cleanup = $effect.root(() => {
      listing = createFolderListing({
        libraryId: () => state.library,
        path: () => state.path,
        query: () => state.q,
        pageSize: () => state.size,
        onFiles,
        onMissingFolder,
        fetch: fetchFn,
        ...extra,
      });
    });
    return { state, listing, onFiles, onMissingFolder };
  }

  it('loads a page and fetches previews for files and directories', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(
        json({ path: '', total: 3, entries: [dirEntry('d', [7, 8]), fileEntry(1)] }),
      ) as unknown as typeof fetch;
    const { listing, onFiles } = setup(fetchFn);
    flushSync();
    await tick();

    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/1/folders?limit=2&offset=0');
    expect(listing.results?.total).toBe(3);
    expect(listing.pageCount).toBe(2);
    expect(onFiles).toHaveBeenCalledWith([file(1)]);
    expect(ensurePreviews).toHaveBeenCalledWith([7, 8, 1]);
  });

  it('goes back to page 0 on a new path and reloads on request', async () => {
    const fetchFn = vi
      .fn()
      .mockImplementation(async () =>
        json({ path: '', total: 6, entries: [fileEntry(1)] }),
      ) as unknown as typeof fetch;
    const { listing, state } = setup(fetchFn);
    flushSync();
    await tick();
    listing.goToPage(2);
    flushSync();
    await tick();
    expect(listing.page).toBe(2);

    state.path = 'a';
    flushSync();
    await tick();
    expect(listing.page).toBe(0);
    expect(vi.mocked(fetchFn).mock.calls.at(-1)![0]).toBe(
      '/api/libraries/1/folders?path=a&limit=2&offset=0',
    );

    const calls = vi.mocked(fetchFn).mock.calls.length;
    listing.reload();
    flushSync();
    await tick();
    expect(vi.mocked(fetchFn).mock.calls.length).toBe(calls + 1);
  });

  it('drops a stale reply', async () => {
    const resolvers: ((r: Response) => void)[] = [];
    const fetchFn = vi
      .fn()
      .mockImplementation(
        () => new Promise<Response>((resolve) => resolvers.push(resolve)),
      ) as unknown as typeof fetch;
    const { listing, state } = setup(fetchFn);
    flushSync();
    state.path = 'b';
    flushSync();
    expect(resolvers).toHaveLength(2);

    resolvers[1]!(json({ path: 'b', total: 1, entries: [fileEntry(2)] }));
    await tick();
    resolvers[0]!(json({ path: '', total: 9, entries: [fileEntry(1)] }));
    await tick();

    expect(listing.results?.path).toBe('b');
    expect(listing.results?.total).toBe(1);
  });

  it('calls onMissingFolder on a 404 and shows other errors', async () => {
    const missing = vi
      .fn()
      .mockResolvedValue(json({ error: 'Folder not found' }, 404)) as unknown as typeof fetch;
    const first = setup(missing, {});
    first.state.path = 'gone';
    flushSync();
    await tick();
    expect(first.onMissingFolder).toHaveBeenCalledWith('gone');
    expect(first.listing.error).toBeNull();
    cleanup();

    const broken = vi
      .fn()
      .mockResolvedValue(json({ error: 'boom' }, 500)) as unknown as typeof fetch;
    const second = setup(broken);
    flushSync();
    await tick();
    expect(second.listing.error).toBe('boom');
    expect(second.onMissingFolder).not.toHaveBeenCalled();
  });

  it('does not load while disabled or without a library', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(json({ path: '', total: 0, entries: [] })) as unknown as typeof fetch;
    setup(fetchFn, { enabled: () => false });
    flushSync();
    await tick();
    expect(fetchFn).not.toHaveBeenCalled();
    cleanup();

    const none = setup(fetchFn);
    none.state.library = null;
    flushSync();
    await tick();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
