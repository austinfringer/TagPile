import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncChannel } from './windowSync';

/** Loads a fresh copy of the modules: one copy is one window. */
async function openWindow(channels: SyncChannel[]) {
  vi.resetModules();
  const sync = await import('./windowSync');
  const selection = await import('./selection.svelte');
  const sets = await import('./setsStamp.svelte');
  const channel: SyncChannel = {
    onmessage: null,
    postMessage(message) {
      for (const other of channels) {
        if (other !== channel)
          other.onmessage?.({ data: structuredClone(message) } as MessageEvent);
      }
    },
  };
  channels.push(channel);
  sync.startWindowSync(channel);
  return { ...selection, ...sets, channel };
}

describe('window sync', () => {
  let channels: SyncChannel[];
  beforeEach(() => (channels = []));

  it('shares changes, and gives a new window the current selection', async () => {
    const a = await openWindow(channels);
    a.connectSelection(3);
    a.select(1);
    const b = await openWindow(channels);
    b.connectSelection(3);
    expect(b.selectionIds()).toEqual([1]);
    b.addToSelection([2]);
    b.addDirectoriesToSelection(['trips']);
    expect(a.selectionIds()).toEqual([1, 2]);
    expect(a.mostRecentEntry()).toEqual({ kind: 'directory', path: 'trips' });
  });

  it('keeps libraries apart', async () => {
    const a = await openWindow(channels);
    const b = await openWindow(channels);
    a.connectSelection(3);
    b.connectSelection(4);
    a.select(1);
    expect(b.selectionIds()).toEqual([]);
  });

  it('a folder change clears only a selection of the same window', async () => {
    const a = await openWindow(channels);
    const b = await openWindow(channels);
    a.connectSelection(3);
    b.connectSelection(3);
    a.select(1);
    b.clearOwnSelection();
    expect(b.selectionIds()).toEqual([1]);

    // A double-click in B puts back the selection of A, and it still belongs to A.
    const undo = b.captureSelection();
    b.select(9);
    expect(a.selectionIds()).toEqual([9]);
    undo();
    expect(a.selectionIds()).toEqual([1]);
    b.clearOwnSelection();
    expect(a.selectionIds()).toEqual([1]);
    a.clearOwnSelection();
    expect(b.selectionIds()).toEqual([]);
  });

  it('does not share the selection of a dialog', async () => {
    const a = await openWindow(channels);
    const b = await openWindow(channels);
    a.connectSelection(3);
    b.connectSelection(3);
    a.select(1);
    const end = b.beginLocalSelection();
    b.select(5);
    expect(a.selectionIds()).toEqual([1]);
    a.addToSelection([2]);
    expect(b.selectionIds()).toEqual([5]);
    end();
    expect(b.selectionIds()).toEqual([1, 2]);
  });

  it('corrects a window that missed changes', async () => {
    const a = await openWindow(channels);
    const b = await openWindow(channels);
    a.connectSelection(3);
    b.connectSelection(3);
    channels.splice(channels.indexOf(b.channel), 1);
    a.select(1);
    a.addToSelection([2]);
    channels.push(b.channel);
    b.select(9);
    expect(a.selectionIds()).toEqual([1, 2]);
    expect(b.selectionIds()).toEqual([1, 2]);
  });

  it('tells other windows about set changes', async () => {
    const a = await openWindow(channels);
    const b = await openWindow(channels);
    a.notifySetsChanged();
    expect([a.setsStamp(), b.setsStamp()]).toEqual([1, 1]);
  });
});
