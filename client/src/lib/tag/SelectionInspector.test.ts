import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FolderInfo, QueriedFile } from '../api';
import { clearPreviews } from '../previews.svelte';
import SelectionInspector from './SelectionInspector.svelte';

const FOLDER: FolderInfo = {
  path: 'trips/2024',
  name: '2024',
  fileCount: 12,
  directFileCount: 5,
  directoryCount: 2,
  missingCount: 1,
  totalSize: 2048,
  earliestCreated: Date.UTC(2024, 0, 2),
  latestModified: Date.UTC(2024, 5, 7),
  pinnedFileIds: [],
  previewFileIds: [],
};

function renderFolder(folder: FolderInfo, extra: Record<string, unknown> = {}) {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ previews: [], notFound: [] })));
  return render(SelectionInspector, {
    detail: null,
    selection: [1, 2],
    filesById: new Map(),
    tagInfo: new Map(),
    folder,
    directories: ['trips/2024'],
    ...extra,
  });
}

describe('SelectionInspector folder', () => {
  afterEach(() => {
    cleanup();
    clearPreviews();
    vi.unstubAllGlobals();
  });

  it('shows the folder metadata and no deck', () => {
    renderFolder(FOLDER);
    const value = (label: string) => screen.getByText(label).nextElementSibling;
    expect(value('Name')).toHaveTextContent('2024');
    expect(value('Path')).toHaveTextContent('trips/2024');
    expect(value('Files')).toHaveTextContent('12');
    expect(value('Direct files')).toHaveTextContent('5');
    expect(value('Subfolders')).toHaveTextContent('2');
    expect(value('Missing')).toHaveTextContent('1');
    expect(value('Total size')).toHaveTextContent('2.0 KB');
    expect(value('Earliest created')).toHaveTextContent('2024-01-02');
    expect(value('Latest modified')).toHaveTextContent('2024-06-07');
    expect(value('Selections')).toHaveTextContent('2 files, 1 folder');
    expect(screen.queryByLabelText('View selection stack')).not.toBeInTheDocument();
  });

  it('offers the reset only for a pinned preview and a user who can tag', async () => {
    const pinned = { ...FOLDER, pinnedFileIds: [1, 2, 3] };
    const onResetPreview = vi.fn();
    const { unmount } = renderFolder(pinned, { canTag: true, onResetPreview });
    expect(screen.getByText('Custom preview: 3 files')).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(onResetPreview).toHaveBeenCalledOnce();
    unmount();

    renderFolder(pinned, { canTag: false });
    expect(screen.queryByText('Custom preview: 3 files')).not.toBeInTheDocument();
  });

  it('hides the reset when nothing is pinned', () => {
    renderFolder(FOLDER, { canTag: true });
    expect(screen.queryByRole('button', { name: 'Reset to default' })).not.toBeInTheDocument();
  });
});

describe('SelectionInspector exemplars', () => {
  afterEach(() => {
    cleanup();
    clearPreviews();
    vi.unstubAllGlobals();
  });

  it('marks an instance that is a non-example', () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(JSON.stringify({ previews: [], notFound: [] })),
    );
    const detail = {
      fileId: 7,
      name: 'a.jpg',
      instances: [
        { tagId: 1, name: 'Sun', values: [], exemplar: 'negative' },
        { tagId: 2, name: 'Sea', values: [], exemplar: null },
      ],
    } as unknown as QueriedFile;
    const { container } = render(SelectionInspector, {
      detail,
      selection: [7],
      filesById: new Map(),
      tagInfo: new Map(),
    });
    expect(container.querySelector('[data-tag-id="1"]')).toHaveAttribute(
      'data-exemplar',
      'negative',
    );
    expect(container.querySelector('[data-tag-id="2"]')).not.toHaveAttribute('data-exemplar');
  });
});
