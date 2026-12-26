import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationSummary } from '../api';
import { loadSelectionAutomations } from '../automations.svelte';
import { navigate } from '../router.svelte';
import { addDirectoriesToSelection, addToSelection, clearSelection } from '../selection.svelte';
import { dismissToast, toasts } from '../toast.svelte';
import {
  clearFolderContext,
  closeContextMenu,
  closeStubModal,
  contextMenuState,
  contextTargetFrom,
  entriesFor,
  openContextMenu,
  relationshipStamp,
  setActiveLibraryId,
  setFolderContext,
  stubModal,
  type ContextMenuEntry,
  type ContextMenuItem,
  setSetOpener,
  setTargetFrom,
} from './contextmenu.svelte';

function labelsOf(entries: ContextMenuEntry[]): (string | 'separator')[] {
  return entries.map((e) => (e === 'separator' ? 'separator' : e.label));
}

describe('entriesFor', () => {
  afterEach(closeStubModal);
  it('shows only the global items for a generic target', () => {
    expect(labelsOf(entriesFor({ kind: 'generic' }))).toEqual(['Copy', 'Paste', 'Select All']);
  });

  it('shows View File for a file target', () => {
    const entries = entriesFor({ kind: 'file', fileId: 7, fileName: 'a.png' });
    expect(labelsOf(entries)).toEqual([
      'View File',
      'Exemplar of…',
      'separator',
      'Copy',
      'Paste',
      'Select All',
    ]);

    const view = entries[0];
    expect(view).not.toBe('separator');
    if (view !== 'separator') {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      view.onSelect();
      expect(open).toHaveBeenCalledWith('/files/7', '_blank', 'noopener');
      open.mockRestore();
    }
  });

  it('shows Edit Tag and View Tag for an unattached tag', () => {
    const entries = entriesFor({
      kind: 'tag',
      tagId: 3,
      tagName: 'sunset',
      attachedFileId: null,
      exemplar: null,
    });
    expect(labelsOf(entries)).toEqual([
      'Edit Tag',
      'View Tag',
      'separator',
      'Copy',
      'Paste',
      'Select All',
    ]);
  });

  it('adds Add Value, Edit Relationship, and Delete Relationship for a tag attached to a file', () => {
    const entries = entriesFor({
      kind: 'tag',
      tagId: 3,
      tagName: 'sunset',
      attachedFileId: 9,
      exemplar: null,
    });
    expect(labelsOf(entries)).toEqual([
      'Add Value',
      'Edit Relationship',
      'Delete Relationship',
      'Make exemplar',
      'Make non-example',
      'Edit Tag',
      'View Tag',
      'separator',
      'Copy',
      'Paste',
      'Select All',
    ]);
  });

  it('lists the exemplar entries for each state', () => {
    const labels = (exemplar: 'positive' | 'negative' | null) =>
      labelsOf(
        entriesFor({ kind: 'tag', tagId: 3, tagName: 'sunset', attachedFileId: 9, exemplar }),
      ).slice(3, 6);
    expect(labels(null)).toEqual(['Make exemplar', 'Make non-example', 'Edit Tag']);
    expect(labels('positive')).toEqual([
      'Edit exemplar description…',
      'Make non-example',
      'Remove exemplar',
    ]);
    expect(labels('negative')).toEqual([
      'Edit exemplar description…',
      'Make exemplar',
      'Remove exemplar',
    ]);
  });

  it('opens the exemplar stub from Make non-example', () => {
    const entries = entriesFor({
      kind: 'tag',
      tagId: 3,
      tagName: 'sunset',
      attachedFileId: 9,
      exemplar: null,
    });
    const item = entries.find((e) => e !== 'separator' && e.label === 'Make non-example');
    if (item && item !== 'separator') item.onSelect();
    expect(stubModal()).toEqual({
      kind: 'exemplar',
      fileId: 9,
      fileName: null,
      tagId: 3,
      tagName: 'sunset',
      polarity: 'negative',
    });
  });

  it('opens the exemplar stub with a tag picker from a file target', () => {
    const entries = entriesFor({ kind: 'file', fileId: 7, fileName: 'a.png' });
    const item = entries.find((e) => e !== 'separator' && e.label === 'Exemplar of…');
    if (item && item !== 'separator') item.onSelect();
    expect(stubModal()).toMatchObject({
      kind: 'exemplar',
      fileId: 7,
      fileName: 'a.png',
      tagId: null,
      tagName: null,
    });
  });

  it('removes an exemplar from the menu', async () => {
    setActiveLibraryId(3);
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchFn);
    const before = relationshipStamp();
    const entries = entriesFor({
      kind: 'tag',
      tagId: 3,
      tagName: 'sunset',
      attachedFileId: 9,
      exemplar: 'positive',
    });
    const item = entries.find((e) => e !== 'separator' && e.label === 'Remove exemplar');
    if (item && item !== 'separator') item.onSelect();
    await vi.waitFor(() => expect(relationshipStamp()).toBe(before + 1));
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/3/tags/3/exemplars/9', {
      method: 'DELETE',
    });
    expect(toasts().at(-1)).toMatchObject({ kind: 'success' });
    dismissToast(toasts().at(-1)!.id);
    vi.unstubAllGlobals();
  });

  it('shows an error toast when Remove exemplar fails', async () => {
    setActiveLibraryId(3);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })),
    );
    const entries = entriesFor({
      kind: 'tag',
      tagId: 3,
      tagName: 'sunset',
      attachedFileId: 9,
      exemplar: 'positive',
    });
    const item = entries.find((e) => e !== 'separator' && e.label === 'Remove exemplar');
    if (item && item !== 'separator') item.onSelect();
    await vi.waitFor(() => expect(toasts().at(-1)).toMatchObject({ kind: 'error' }));
    dismissToast(toasts().at(-1)!.id);
    vi.unstubAllGlobals();
  });

  it('shows an error toast when Delete Relationship fails', async () => {
    setActiveLibraryId(3);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })),
    );
    const entries = entriesFor({
      kind: 'tag',
      tagId: 3,
      tagName: 'sunset',
      attachedFileId: 9,
      exemplar: null,
    });
    const item = entries.find((e) => e !== 'separator' && e.label === 'Delete Relationship');
    if (item && item !== 'separator') item.onSelect();
    await vi.waitFor(() => expect(toasts().at(-1)).toMatchObject({ kind: 'error' }));
    dismissToast(toasts().at(-1)!.id);
    vi.unstubAllGlobals();
  });

  it('opens the edit-tag stub from its item', () => {
    const entries = entriesFor({
      kind: 'tag',
      tagId: 3,
      tagName: 'sunset',
      attachedFileId: null,
      exemplar: null,
    });
    const edit = entries[0];
    expect(edit).not.toBe('separator');
    if (edit !== 'separator') edit.onSelect();
    expect(stubModal()).toEqual({ kind: 'edit-tag', tagId: 3, tagName: 'sunset' });
  });

  it('disables Paste when no editable element is focused', () => {
    const entries = entriesFor({ kind: 'generic' });
    const paste = entries.find((e) => e !== 'separator' && e.label === 'Paste');
    expect(paste).not.toBe('separator');
    if (paste !== 'separator') expect(paste?.disabled).toBe(true);
  });
});

describe('contextTargetFrom', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('resolves generic without a marker', () => {
    expect(contextTargetFrom(document.body)).toEqual({ kind: 'generic' });
    expect(contextTargetFrom(null)).toEqual({ kind: 'generic' });
  });

  it('resolves the nearest tag marker, attached when data-attached-file is set', () => {
    document.body.innerHTML =
      '<div data-context="tag" data-tag-id="4" data-tag-name="mountain"><span id="inner"></span></div>';
    expect(contextTargetFrom(document.getElementById('inner'))).toEqual({
      kind: 'tag',
      tagId: 4,
      tagName: 'mountain',
      attachedFileId: null,
      exemplar: null,
    });

    document.body.innerHTML =
      '<div data-context="tag" data-tag-id="4" data-tag-name="mountain" data-attached-file="12"><span id="inner"></span></div>';
    expect(contextTargetFrom(document.getElementById('inner'))).toEqual({
      kind: 'tag',
      tagId: 4,
      tagName: 'mountain',
      attachedFileId: 12,
      exemplar: null,
    });
  });

  it('reads data-exemplar', () => {
    const target = (value: string) => {
      document.body.innerHTML = `<div data-context="tag" data-tag-id="4" data-attached-file="1" data-exemplar="${value}" id="e"></div>`;
      return contextTargetFrom(document.getElementById('e'));
    };
    expect(target('negative')).toMatchObject({ exemplar: 'negative' });
    expect(target('x')).toMatchObject({ exemplar: null });
  });

  it('resolves a file marker', () => {
    document.body.innerHTML =
      '<div data-context="file" data-file-id="8" data-file-name="b.jpg"><img id="inner" /></div>';
    expect(contextTargetFrom(document.getElementById('inner'))).toEqual({
      kind: 'file',
      fileId: 8,
      fileName: 'b.jpg',
    });
  });

  it('prefers the innermost marker when they nest', () => {
    document.body.innerHTML =
      '<div data-context="file" data-file-id="8"><span data-context="tag" data-tag-id="4" id="inner"></span></div>';
    expect(contextTargetFrom(document.getElementById('inner'))).toMatchObject({
      kind: 'tag',
      tagId: 4,
    });
  });
});

describe('openContextMenu', () => {
  afterEach(() => {
    closeContextMenu();
  });

  it('opens the menu at the click point and prevents the default', () => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    Object.defineProperties(event, { clientX: { value: 50 }, clientY: { value: 60 } });
    expect(openContextMenu(event)).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(contextMenuState()).toMatchObject({ x: 50, y: 60 });
    expect(labelsOf(contextMenuState()!.entries)).toEqual(['Copy', 'Paste', 'Select All']);
  });

  it('passes through when Ctrl is held, leaving the native menu intact', () => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ctrlKey: true });
    expect(openContextMenu(event)).toBe(false);
    expect(event.defaultPrevented).toBe(false);
    expect(contextMenuState()).toBeNull();
  });
});

describe('automationsEntry', () => {
  const automation = { id: '9', name: 'Scan it' } as AutomationSummary;

  function listOf(automations: AutomationSummary[]) {
    return vi.fn(
      async () =>
        new Response(JSON.stringify({ automations }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
  }

  async function load(automations: AutomationSummary[]) {
    setActiveLibraryId(1);
    await loadSelectionAutomations(1, listOf(automations) as unknown as typeof fetch);
  }

  function automationsItem(): ContextMenuItem | undefined {
    const entry = entriesFor({ kind: 'file', fileId: 1, fileName: 'a.png' }).find(
      (e) => e !== 'separator' && e.label === 'Automations',
    );
    return entry === 'separator' ? undefined : entry;
  }

  afterEach(() => {
    clearSelection();
    setActiveLibraryId(null);
    for (const t of [...toasts()]) dismissToast(t.id);
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('shows an enabled item with the automations as children', async () => {
    window.history.replaceState(null, '', '/tag');
    navigate('/tag');
    addToSelection([1, 2]);
    await load([automation]);
    const item = automationsItem();
    expect(item?.disabled).toBe(false);
    expect(item?.children).toHaveLength(1);
  });

  it('disables the item for an empty selection', async () => {
    navigate('/tag');
    await load([automation]);
    expect(automationsItem()?.disabled).toBe(true);
  });

  it('hides the item on other pages and for an empty list', async () => {
    navigate('/jobs');
    await load([automation]);
    expect(automationsItem()).toBeUndefined();
    navigate('/tag');
    await load([]);
    expect(automationsItem()).toBeUndefined();
  });

  it('shows Loading… while the list loads', () => {
    navigate('/tag');
    setActiveLibraryId(1);
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    void loadSelectionAutomations(1, (() => new Promise(() => {})) as typeof fetch);
    const children = automationsItem()?.children;
    expect(children?.map((c) => (c === 'separator' ? c : c.label))).toEqual(['Loading…']);
  });

  it('runs on the selection from when the menu opened and toasts', async () => {
    navigate('/tag');
    addToSelection([1, 2]);
    await load([automation]);
    const child = automationsItem()?.children?.[0];
    addToSelection([3]);
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: 'j1' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    if (child && child !== 'separator') child.onSelect();
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/automations/9/run');
    expect(JSON.parse(init.body as string)).toEqual({ fileIds: [1, 2] });
    expect(toasts()[0]).toMatchObject({ kind: 'success', message: 'Queued Scan it on 2 files' });
  });

  it('shows an error toast on a 403 reply', async () => {
    navigate('/tag');
    addToSelection([1]);
    await load([automation]);
    const child = automationsItem()?.children?.[0];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"error":"Forbidden"}', { status: 403 })),
    );
    if (child && child !== 'separator') child.onSelect();
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    expect(toasts()[0]!.kind).toBe('error');
  });
});

describe('folder context menu', () => {
  const calls: { url: string; body: unknown }[] = [];
  const automations = [
    { id: '1', name: 'Import', acceptsFiles: true, acceptsDirectories: true, acceptsQuery: true },
    { id: '2', name: 'Scan', acceptsFiles: false, acceptsDirectories: true, acceptsQuery: false },
    {
      id: '3',
      name: 'FilesOnly',
      acceptsFiles: true,
      acceptsDirectories: false,
      acceptsQuery: false,
    },
  ] as AutomationSummary[];
  const navigateTo = vi.fn();
  const refresh = vi.fn();

  function context(canTag = true) {
    setFolderContext({
      libraryId: 1,
      path: 'trips',
      query: 'cat',
      canTag,
      navigate: navigateTo,
      refresh,
    });
  }

  function find(entries: ContextMenuEntry[], label: string): ContextMenuItem | undefined {
    const e = entries.find((x) => x !== 'separator' && x.label === label);
    return e === 'separator' ? undefined : e;
  }

  async function ready() {
    setActiveLibraryId(1);
    navigate('/');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
        if (url.startsWith('/api/automations?')) {
          return new Response(JSON.stringify({ automations }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: 'j' }), { status: 200 });
      }),
    );
    await loadSelectionAutomations(1);
  }

  afterEach(() => {
    clearFolderContext();
    clearSelection();
    setActiveLibraryId(null);
    calls.length = 0;
    navigateTo.mockClear();
    refresh.mockClear();
    for (const t of [...toasts()]) dismissToast(t.id);
    vi.unstubAllGlobals();
  });

  it('resolves a directory target from data attributes', () => {
    document.body.innerHTML =
      '<div data-context="directory" data-directory-path="a/b" data-directory-name="b"><i id="x"></i></div>';
    expect(contextTargetFrom(document.getElementById('x'))).toEqual({
      kind: 'directory',
      path: 'a/b',
      name: 'b',
    });
    document.body.innerHTML = '';
  });

  it('opens a folder from a directory target', () => {
    context();
    const entries = entriesFor({ kind: 'directory', path: 'trips/a', name: 'a' });
    find(entries, 'Open folder')?.onSelect();
    expect(navigateTo).toHaveBeenCalledWith('trips/a');
  });

  it('sets the folder preview from the selection or the clicked file', async () => {
    context();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    const target = { kind: 'file', fileId: 9, fileName: 'x.png' } as const;
    addToSelection([4, 5]);
    find(entriesFor(target), 'Set to folder preview')?.onSelect();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    const fetchMock = vi.mocked(fetch);
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({ path: 'trips', fileIds: [4, 5] });

    clearSelection();
    find(entriesFor(target), 'Set to folder preview')?.onSelect();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String((fetchMock.mock.calls[1]![1] as RequestInit).body))).toEqual({
      path: 'trips',
      fileIds: [9],
    });
  });

  it('hides Set to folder preview without canTag or outside folder mode', () => {
    const target = { kind: 'file', fileId: 9, fileName: 'x.png' } as const;
    expect(find(entriesFor(target), 'Set to folder preview')).toBeUndefined();
    context(false);
    expect(find(entriesFor(target), 'Set to folder preview')).toBeUndefined();
  });

  it('runs on the current folder when nothing is selected, and drops query for library-scan', async () => {
    await ready();
    context();
    const item = find(entriesFor({ kind: 'generic' }), 'Automations');
    expect(item?.disabled).toBe(false);
    const kids = item?.children as ContextMenuItem[];
    expect(kids.map((k) => k.disabled)).toEqual([false, false, true]);
    kids[1]!.onSelect();
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    expect(toasts()[0]!.message).toBe('Queued Scan on the current folder');
    const run = calls.find((c) => c.url === '/api/automations/2/run');
    expect(run?.body).toEqual({ directories: ['trips'] });
  });

  it('sends query when the automation accepts it, and checks each selected kind', async () => {
    await ready();
    context();
    addToSelection([1]);
    addDirectoriesToSelection(['trips/a']);
    const kids = find(entriesFor({ kind: 'generic' }), 'Automations')
      ?.children as ContextMenuItem[];
    expect(kids.map((k) => k.disabled)).toEqual([false, true, true]);
    kids[0]!.onSelect();
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    expect(toasts()[0]!.message).toBe('Queued Import on 1 file and 1 folder');
    expect(calls.find((c) => c.url === '/api/automations/1/run')?.body).toEqual({
      fileIds: [1],
      directories: ['trips/a'],
      query: 'cat',
    });
  });

  it('in grid mode shows the entry on / and /tag, disabled when empty', async () => {
    await ready();
    expect(find(entriesFor({ kind: 'generic' }), 'Automations')?.disabled).toBe(true);
    navigate('/tag');
    expect(find(entriesFor({ kind: 'generic' }), 'Automations')).toBeDefined();
  });
});

function setRows(entries: ReturnType<typeof entriesFor>): ContextMenuItem[] {
  const menu = entries.find((e) => e !== 'separator' && e.label === 'Set') as
    ContextMenuItem | undefined;
  return (menu?.children ?? []).filter((c): c is ContextMenuItem => c !== 'separator');
}

describe('add to set entry', () => {
  afterEach(() => {
    clearSelection();
    navigate('/');
  });

  it('adds only the selected files that the set lacks', async () => {
    navigate('/');
    setActiveLibraryId(1);
    addToSelection([1, 2, 3]);
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const entries = entriesFor({ kind: 'generic' }, null, [
      { setId: 9, name: 'Variants', fileIds: [1, 2] },
    ]);
    const item = setRows(entries).find((e) => e.label === 'Add to set');
    expect(item?.disabled).toBeUndefined();
    item?.onSelect();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/sets/9/members');
    expect(JSON.parse(init.body as string)).toEqual({ fileIds: [3] });
    vi.unstubAllGlobals();
  });

  it('offers a submenu when the files are in several sets', () => {
    addToSelection([1, 2]);
    const entries = entriesFor({ kind: 'generic' }, null, [
      { setId: 1, name: 'A', fileIds: [1] },
      { setId: 2, name: 'B', fileIds: [2] },
    ]);
    expect(setRows(entries).map((c) => c.label)).toEqual([
      'Create set',
      'Add to set: A',
      'Add to set: B',
      'Merge sets',
    ]);
  });

  it('merges several sets into the largest and deletes the others', async () => {
    navigate('/');
    setActiveLibraryId(1);
    addToSelection([1, 5]);
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const rows = setRows(
      entriesFor({ kind: 'generic' }, null, [
        { setId: 1, name: 'A', fileIds: [1, 2] },
        { setId: 2, name: 'B', fileIds: [3, 4, 5] },
        { setId: 3, name: 'C', fileIds: [6, 7] },
      ]),
    );
    expect(setRows(entriesFor({ kind: 'generic' })).some((c) => c.label === 'Merge sets')).toBe(
      false,
    );
    rows.find((c) => c.label === 'Merge sets')?.onSelect();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toContain('/sets/2/members');
    expect(JSON.parse(calls[0]![1].body as string)).toEqual({ fileIds: [1, 2, 6, 7] });
    expect(calls.slice(1).map(([u, i]) => `${i.method} ${u.split('/sets/')[1]}`)).toEqual([
      'DELETE 1',
      'DELETE 3',
    ]);
    vi.unstubAllGlobals();
  });

  it('greys out Add to set when no set can take the files', () => {
    addToSelection([1, 2]);
    const none = setRows(entriesFor({ kind: 'generic' }));
    expect(none.map((c) => [c.label, c.disabled])).toEqual([
      ['Create set', false],
      ['Add to set', true],
    ]);
    const full = setRows(
      entriesFor({ kind: 'generic' }, null, [{ setId: 1, name: 'A', fileIds: [1, 2] }]),
    );
    expect(full.find((c) => c.label === 'Add to set')?.disabled).toBe(true);
  });
});

describe('set tile and open set entries', () => {
  afterEach(() => {
    clearSelection();
    navigate('/');
  });
  const labels = (entries: ReturnType<typeof entriesFor>) =>
    entries.flatMap((e) => (e === 'separator' ? [] : [e.label]));
  const cover = { kind: 'file', fileId: 1, fileName: 'a.png' } as const;

  it('reads the set from a tile and from the open set view', () => {
    document.body.innerHTML =
      '<div data-set-id="4"><b></b></div><div data-set-id="5" data-set-open><i></i></div>';
    expect(setTargetFrom(document.querySelector('b'))).toEqual({ setId: 4, open: false });
    expect(setTargetFrom(document.querySelector('i'))).toEqual({ setId: 5, open: true });
    expect(setTargetFrom(document.body)).toBeNull();
    document.body.innerHTML = '';
  });

  it('adds the selection to a set tile, and never its cover', () => {
    navigate('/');
    const opened: number[] = [];
    const remove = setSetOpener((id) => opened.push(id));
    const tile = { setId: 4, open: false };
    expect(labels(entriesFor(cover, tile)).some((l) => l.endsWith('this set'))).toBe(false);
    addToSelection([7, 8]);
    const entries = entriesFor(cover, tile);
    expect(labels(entries)).toContain('Add 2 files to this set');
    expect(labels(entries)).not.toContain('Remove 2 files from this set');
    const open = entries.find((e) => e !== 'separator' && e.label === 'Open set');
    (open as ContextMenuItem).onSelect();
    expect(opened).toEqual([4]);
    remove();
  });

  it('offers Remove in the open set view', () => {
    expect(labels(entriesFor(cover, { setId: 4, open: true }))).toContain(
      'Remove 1 file from this set',
    );
  });
});
