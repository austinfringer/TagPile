import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DirectoryEntry, FileEntry, FolderEntry } from '../api';
import { clearPreviews } from '../previews.svelte';
import { clearSelection, selectedDirectories, selectionIds } from '../selection.svelte';
import FolderView from './FolderView.svelte';

const dir = (name: string): DirectoryEntry => ({
  kind: 'directory',
  path: name,
  name,
  fileCount: 1,
  missingCount: 0,
  previewFileIds: [],
  pinned: false,
});

const fileEntry = (fileId: number, name: string, missing = false): FileEntry => ({
  kind: 'file',
  locationId: fileId,
  path: name,
  name,
  missing,
  file: {
    fileId,
    name,
    path: name,
    type: 'image',
    extension: 'jpg',
    size: 1,
    missing,
    locationCount: 1,
    memberCount: 0,
  },
  primaryFileId: null,
});

const ENTRIES: FolderEntry[] = [dir('a'), dir('b'), fileEntry(10, 'x.jpg'), fileEntry(11, 'y.jpg')];

describe('FolderView', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(JSON.stringify({ previews: [], notFound: [] })),
    );
  });
  afterEach(() => {
    cleanup();
    clearSelection();
    clearPreviews();
    vi.unstubAllGlobals();
  });

  it('selects folders and files with click and ctrl-click', async () => {
    render(FolderView, { entries: ENTRIES, onNavigate: vi.fn() });
    await fireEvent.click(screen.getByRole('button', { name: /^a/ }));
    await fireEvent.click(screen.getByRole('button', { name: /x\.jpg/ }), { ctrlKey: true });
    expect(selectedDirectories()).toEqual(['a']);
    expect(selectionIds()).toEqual([10]);
    await fireEvent.click(screen.getByRole('button', { name: /y\.jpg/ }));
    expect(selectedDirectories()).toEqual([]);
    expect(selectionIds()).toEqual([11]);
  });

  it('shift-click selects the range of folders and files', async () => {
    const onRangeSelect = vi.fn();
    render(FolderView, { entries: ENTRIES, onNavigate: vi.fn(), onRangeSelect });
    await fireEvent.click(screen.getByRole('button', { name: /^b/ }));
    await fireEvent.click(screen.getByRole('button', { name: /y\.jpg/ }), { shiftKey: true });
    expect(selectedDirectories()).toEqual(['b']);
    expect(selectionIds()).toEqual([10, 11]);
    expect(onRangeSelect).toHaveBeenCalledOnce();
  });

  it('a double-click navigates into a folder and opens a file', async () => {
    const onNavigate = vi.fn();
    const onOpenFile = vi.fn();
    render(FolderView, { entries: ENTRIES, onNavigate, onOpenFile });
    await fireEvent.dblClick(screen.getByRole('button', { name: /^a/ }));
    await fireEvent.dblClick(screen.getByRole('button', { name: /x\.jpg/ }));
    expect(onNavigate).toHaveBeenCalledWith('a');
    expect(onOpenFile).toHaveBeenCalledWith(10);
  });

  it('dims a missing file and shows an empty state', () => {
    const { unmount } = render(FolderView, {
      entries: [fileEntry(10, 'x.jpg', true)],
      onNavigate: vi.fn(),
    });
    expect(screen.getByRole('button', { name: /x\.jpg/ })).toHaveClass('missing');
    unmount();
    render(FolderView, { entries: [], onNavigate: vi.fn() });
    expect(screen.getByText('No files match.')).toBeInTheDocument();
  });

  it('puts the primary id in the selection for a member tile and opens its own file', async () => {
    const member: FileEntry = { ...fileEntry(20, 'm.jpg'), primaryFileId: 10 };
    const onOpenFile = vi.fn();
    render(FolderView, { entries: [member], onNavigate: vi.fn(), onOpenFile });
    const tile = screen.getByRole('button', { name: /m\.jpg/ });
    await fireEvent.click(tile);
    expect(selectionIds()).toEqual([10]);
    expect(tile.getAttribute('aria-pressed')).toBe('true');
    await fireEvent.dblClick(tile);
    expect(onOpenFile).toHaveBeenCalledWith(20);
  });
});
