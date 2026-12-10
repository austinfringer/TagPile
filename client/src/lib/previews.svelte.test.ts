import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  POLL_INTERVAL_MS,
  clearPreviews,
  ensurePreviews,
  previewAsset,
  previewPending,
  previewSource,
} from './previews.svelte';

/** Stubs global fetch for the batch endpoint: `resolver` maps each requested chunk to the
 *  file ids that have a preview (and optionally the ids still pending); the rest are answered
 *  without one. All previews are a fixed webp payload. */
function stubFetch(
  resolver: (ids: number[]) => number[] | { ready: number[]; pending: number[] } | Response,
) {
  const calls: number[][] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe('/api/previews');
    expect(init?.method).toBe('POST');
    const { ids } = JSON.parse(String(init?.body)) as { ids: number[] };
    calls.push(ids);
    const resolved = resolver(ids);
    if (resolved instanceof Response) return resolved;
    const { ready, pending } = Array.isArray(resolved)
      ? { ready: resolved, pending: [] }
      : resolved;
    return new Response(
      JSON.stringify({
        pending,
        previews: ready.map((fileId) => ({
          fileId,
          kind: 'image',
          mime: 'image/webp',
          data: 'UklGRiQAAABX',
          assets:
            fileId === 9
              ? {
                  strip: {
                    url: '/api/previews/9/assets/strip',
                    mime: 'image/webp',
                    info: { frames: 4 },
                  },
                }
              : {},
        })),
        notFound: [],
      }),
      { status: 200 },
    );
  });
  return calls;
}

describe('preview store', () => {
  afterEach(() => {
    clearPreviews();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('reports null before any fetch and resolves ids in one batch request', async () => {
    const calls = stubFetch((ids) => ids.filter((id) => id !== 7));
    expect(previewSource(5)).toBeNull();

    ensurePreviews([5, 7]);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual([5, 7]);

    await vi.waitFor(() => {
      expect(previewSource(5)).toBe('data:image/webp;base64,UklGRiQAAABX');
    });
    expect(previewSource(7)).toBeNull();
  });

  it('keeps the named assets of each preview', async () => {
    stubFetch((ids) => ids);
    ensurePreviews([5, 9]);
    await vi.waitFor(() => expect(previewSource(9)).not.toBeNull());
    expect(previewAsset(9, 'strip')).toEqual({
      url: '/api/previews/9/assets/strip',
      mime: 'image/webp',
      info: { frames: 4 },
    });
    expect(previewAsset(5, 'strip')).toBeNull();
    expect(previewAsset(6, 'strip')).toBeNull();
  });

  it('serves cached ids without another request', async () => {
    const calls = stubFetch((ids) => ids);
    ensurePreviews([5]);
    await vi.waitFor(() => expect(previewSource(5)).not.toBeNull());

    ensurePreviews([5]);
    await Promise.resolve();
    expect(calls).toHaveLength(1);
  });

  it('sends one request at a time and requests each id once', async () => {
    const calls = stubFetch((ids) => ids);
    ensurePreviews([5, 6]);
    ensurePreviews([6, 7]);
    // Both calls are one render, so the first request keeps their order: the top of the page
    // first.
    await vi.waitFor(() => expect(previewSource(7)).not.toBeNull());
    expect(calls).toEqual([[5, 6, 7]]);
  });

  it('sends a newer render before an older one, each in page order', async () => {
    vi.useFakeTimers();
    const calls = stubFetch((ids) => ({ ready: [], pending: ids }));

    ensurePreviews([1]);
    ensurePreviews([2]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([[1, 2]]);

    ensurePreviews([3]);
    ensurePreviews([4]);
    ensurePreviews([1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[1]).toEqual([3, 4, 1, 2]);
  });

  it('splits a large request into batches of 500', async () => {
    const calls = stubFetch((ids) => ids);
    ensurePreviews(Array.from({ length: 501 }, (_, i) => i + 1));
    await vi.waitFor(() => expect(calls.map((chunk) => chunk.length)).toEqual([500, 1]));
  });

  it('polls for pending ids once a second until each one has an answer', async () => {
    vi.useFakeTimers();
    let round = 0;
    const calls = stubFetch((ids) => {
      round++;
      if (round === 1) return { ready: [5], pending: [6, 7] };
      if (round === 2) return { ready: [6], pending: [7] };
      return ids.filter((id) => id !== 7);
    });

    ensurePreviews([5, 6, 7]);
    await vi.advanceTimersByTimeAsync(0);
    expect(previewSource(5)).not.toBeNull();
    expect(previewPending(6)).toBe(true);

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls[1]).toEqual([6, 7]);
    expect(previewSource(6)).not.toBeNull();

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(calls[2]).toEqual([7]);
    // 7 got no preview: it is answered with the placeholder and polling stops.
    expect(previewPending(7)).toBe(false);
    expect(previewSource(7)).toBeNull();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    expect(calls).toHaveLength(3);
  });

  it('sends new ids at once, before the pending ones, without waiting for the interval', async () => {
    vi.useFakeTimers();
    const calls = stubFetch((ids) => ({ ready: ids.filter((id) => id !== 5), pending: [5] }));

    ensurePreviews([5]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([[5]]);

    ensurePreviews([8]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([[5], [8, 5]]);
    expect(previewSource(8)).not.toBeNull();
  });

  it('stops asking for ids that left the screen', async () => {
    vi.useFakeTimers();
    const calls = stubFetch((ids) => ({ ready: [], pending: ids }));

    const release = ensurePreviews([5, 6]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([[5, 6]]);

    const keep = ensurePreviews([6]);
    release();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(calls).toEqual([[5, 6], [6]]);

    keep();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    expect(calls).toHaveLength(2);
  });

  it('falls back to null for every requested id when the request fails', async () => {
    stubFetch(() => new Response(JSON.stringify({ error: 'nope' }), { status: 500 }));
    ensurePreviews([5, 6]);

    await vi.waitFor(() => {
      expect(previewSource(5)).toBeNull();
    });
    expect(previewSource(6)).toBeNull();
  });
});
