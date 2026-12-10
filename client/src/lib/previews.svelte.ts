/** Shared client-side preview store. Callers declare which file ids are on screen with
 *  `ensurePreviews`; unknown ids go to the batch endpoint and the resolved image sources land
 *  in a cache keyed by file id. Reading `previewSource` inside a `$derived` re-evaluates when
 *  the entry arrives.
 *
 *  The store sends one request at a time, with at most MAX_BATCH ids, the most recently
 *  requested first. Callers release their ids when they leave the screen, and the store
 *  polls only for ids that some caller still wants. The server answers at once with its cached previews and lists the ids it
 *  is still making in `pending`. The store asks again for those ids every POLL_INTERVAL_MS
 *  until each id has an answer, so the grid fills in as the previews are made. New ids do not
 *  wait for the interval.
 *
 *  A file with no preview (a non-image type, or anything the server could not generate) maps
 *  to `null`, not an error: every caller keeps its placeholder as the fallback. */

import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { fetchPreviews, type PreviewAsset } from './api';

/** Matches the server's per-request cap for the batch preview endpoint. */
const MAX_BATCH = 500;

/** Time between two requests while the server is still making previews. */
export const POLL_INTERVAL_MS = 1000;

type CachedPreview = { src: string; assets: Record<string, PreviewAsset> };

/** Resolved previews by file id: a `data:` URL and the asset list when the file has a
 *  preview, `null` when it has none. Absent means not yet requested or in flight. */
const cache = new SvelteMap<number, CachedPreview | null>();
/** The ids that a mounted caller wants and that have no answer yet, with the number of
 *  callers for each. The map is a stack: the next id to send is the last. It is not reactive,
 *  because callers change it from their effects. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a reactive map loops the effects
const wanted = new Map<number, number>();
/** The ids of each render (the calls of one microtask), in call order, that are not on the
 *  stack yet. The oldest render is first. */
const renders: number[][] = [];
/** The render that the current microtask adds to, or null when none is open. */
let openRender: number[] | null = null;
let polling = false;
/** True when new ids arrived after the current request started. */
let newIds = false;
/** Ends the wait between two requests early. */
let wake: (() => void) | null = null;

/** Declares the ids that are on screen. Call it in an `$effect` and return its result: the
 *  cleanup tells the store that the ids left the screen, so it stops asking for them. The
 *  server queue has a limit and drops old work, so nothing needs to be cancelled.
 *
 *  The calls of one render go on top of the stack together, in call order. Components run
 *  their effects in page order, so the server makes the top of the page first. */
export function ensurePreviews(fileIds: number[]): () => void {
  const ids = untrack(() => fileIds.filter((id, i) => fileIds.indexOf(id) === i && !cache.has(id)));
  if (ids.length === 0) return () => {};
  let added = false;
  for (const id of ids) {
    const count = wanted.get(id) ?? 0;
    if (count === 0) added = true;
    wanted.set(id, count + 1);
  }
  if (!openRender) {
    const render: number[] = [];
    openRender = render;
    renders.push(render);
    queueMicrotask(() => {
      if (openRender === render) openRender = null;
    });
  }
  openRender.push(...ids);
  if (added) {
    newIds = true;
    wake?.();
  }
  void poll();
  return () => {
    for (const id of ids) {
      const count = wanted.get(id);
      if (count === undefined) continue;
      if (count <= 1) wanted.delete(id);
      else wanted.set(id, count - 1);
    }
  };
}

async function poll(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    //Let the callers of one render add their ids before the first request.
    await Promise.resolve();
    while (wanted.size > 0) {
      newIds = false;
      stackRenders();
      const ids = [...wanted.keys()].reverse().slice(0, MAX_BATCH);
      const waiting = await load(ids);
      if (waiting && !newIds) await pause(POLL_INTERVAL_MS);
    }
  } finally {
    polling = false;
  }
}

/** Moves the ids of each waiting render to the top of the stack, the oldest render first, so
 *  the newest render is on top. Each render is pushed from its last id up, so its first id
 *  is the next to send. */
function stackRenders() {
  for (const render of renders.splice(0)) {
    for (const id of render.reverse()) {
      const count = wanted.get(id);
      if (count === undefined) continue;
      wanted.delete(id);
      wanted.set(id, count);
    }
  }
  openRender = null;
}

/** Sends one batch and stores the answers. Resolves true when some ids are still pending. */
async function load(ids: number[]): Promise<boolean> {
  let pending: number[] = [];
  try {
    const res = await fetchPreviews(ids);
    pending = res.pending ?? [];
    for (const entry of res.previews) {
      cache.set(entry.fileId, {
        src: `data:${entry.mime};base64,${entry.data}`,
        assets: entry.assets ?? {},
      });
    }
  } catch {
    // The request failed as a whole: every requested id falls back to the placeholder.
  }
  for (const id of ids) {
    if (pending.includes(id)) continue;
    wanted.delete(id);
    if (!cache.has(id)) cache.set(id, null);
  }
  return pending.some((id) => wanted.has(id));
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      wake = null;
      resolve();
    };
    const timer = setTimeout(done, ms);
    wake = done;
  });
}

/** The preview image source for one file, or `null` while it loads and when the file has
 *  no preview at all. Use `ensurePreviews` to start the fetch. */
export function previewSource(fileId: number): string | null {
  return cache.get(fileId)?.src ?? null;
}

/** True while the preview of a file is not known yet: not requested or in flight. */
export function previewPending(fileId: number): boolean {
  return !cache.has(fileId);
}

/** A named asset of a preview, or `null` when the preview has no such asset. */
export function previewAsset(fileId: number, name: string): PreviewAsset | null {
  return cache.get(fileId)?.assets[name] ?? null;
}

/** Drops all cached previews and the waiting ids (used by tests and library switches). */
export function clearPreviews(): void {
  cache.clear();
  wanted.clear();
  renders.length = 0;
  openRender = null;
  wake?.();
}
