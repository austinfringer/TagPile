import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { fetchPreviews, type PreviewAsset } from './api';

const MAX_BATCH = 500;

export const POLL_INTERVAL_MS = 1000;

type CachedPreview = { src: string; assets: Record<string, PreviewAsset> };

const cache = new SvelteMap<number, CachedPreview | null>();
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a reactive map loops the effects
const wanted = new Map<number, number>();
const renders: number[][] = [];
let openRender: number[] | null = null;
let polling = false;
let newIds = false;
let wake: (() => void) | null = null;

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
  } catch {}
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

export function previewSource(fileId: number): string | null {
  return cache.get(fileId)?.src ?? null;
}

export function previewPending(fileId: number): boolean {
  return !cache.has(fileId);
}

export function previewAsset(fileId: number, name: string): PreviewAsset | null {
  return cache.get(fileId)?.assets[name] ?? null;
}

export function clearPreviews(): void {
  cache.clear();
  wanted.clear();
  renders.length = 0;
  openRender = null;
  wake?.();
}
