import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileDetail, FileSummary, TagSummary } from '../api';
import { clearPreviews } from '../previews.svelte';
import { clearTagStore } from '../tagStore.svelte';
import SlideshowViewer from './SlideshowViewer.svelte';

const file = (fileId: number, name: string, type: string): FileSummary => ({
  fileId,
  name,
  path: `media/${name}`,
  type,
  extension: name.split('.').pop() ?? null,
  size: 2048,
  missing: false,
  locationCount: 1,
  memberCount: 0,
});

const LAKE = file(10, 'alpine-lake.jpg', 'image');
const CLIP = file(11, 'clip.mp4', 'video');
const NOTES = file(12, 'notes.txt', 'text');
const FILES = new Map([LAKE, CLIP, NOTES].map((f): [number, FileSummary] => [f.fileId, f]));

/** An image that is the primary of a group of two copies. */
const PRIMARY = file(20, 'album-cover.jpg', 'image');
PRIMARY.memberCount = 2;
const PHOTO = file(21, 'photo.png', 'image');
const GROUPED = new Map([PRIMARY, PHOTO].map((f): [number, FileSummary] => [f.fileId, f]));
const COPY_DETAIL: FileDetail = {
  file: { ...PRIMARY, hash: 'hash-20' },
  locations: [],
  instances: [],
  group: {
    primaryFileId: 20,
    members: [
      {
        fileId: 20,
        isPrimary: true,
        width: 640,
        height: 480,
        size: 2048,
        extension: 'jpg',
        distance: null,
        locations: [{ locationId: 1, path: 'media/album-cover.jpg', missing: false }],
      },
      {
        fileId: 22,
        isPrimary: false,
        width: 320,
        height: 240,
        size: 1024,
        extension: 'png',
        distance: 3,
        locations: [{ locationId: 2, path: 'backup/album-cover-copy.png', missing: false }],
      },
    ],
  },
};

const MOODY: TagSummary = {
  tagId: 7,
  name: 'Moody',
  color: '#ec4899',
  isCategory: false,
  fileCount: 1,
  parentName: null,
};

/** Stubs global fetch: no previews, and one tag on each queried file. Returns the spy. */
function stubFetch() {
  const fake = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url === '/api/previews') return json({ previews: [], notFound: [] });
    if (url === '/api/libraries/3/files/20') return json(COPY_DETAIL);
    if (url === '/api/libraries/3/files/21') return json({ ...COPY_DETAIL, group: null });
    if (url.startsWith('/api/libraries/3/files/query')) {
      const { ids } = JSON.parse(String(init?.body)) as { ids: number[] };
      return json({
        files: ids.map((id) => ({
          ...FILES.get(id),
          locations: [],
          instances: [{ tagId: 7, name: 'Moody', values: [] }],
        })),
        notFound: [],
        tags: { 7: MOODY },
      });
    }
    return new Response(JSON.stringify({ error: 'not stubbed' }), { status: 404 });
  });
  vi.stubGlobal('fetch', fake);
  return fake;
}

function renderViewer(props: Partial<Record<string, unknown>> = {}) {
  const onClose = vi.fn();
  const onTagClick = vi.fn();
  render(SlideshowViewer, {
    libraryId: 3,
    fileIds: [10, 11, 12],
    filesById: FILES,
    onClose,
    onTagClick,
    ...props,
  });
  return { onClose, onTagClick };
}

describe('SlideshowViewer', () => {
  afterEach(() => {
    cleanup();
    clearPreviews();
    clearTagStore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows the full image and steps through the files, with a wrap at the ends', async () => {
    stubFetch();
    renderViewer();

    expect(screen.getByRole('dialog', { name: 'File viewer' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'alpine-lake.jpg' })).toHaveAttribute(
      'src',
      '/api/files/10/content',
    );
    expect(screen.getByText('1 of 3')).toBeInTheDocument();

    await fireEvent.click(screen.getByRole('button', { name: 'Next file' }));
    expect(screen.getByText('2 of 3')).toBeInTheDocument();

    await fireEvent.keyDown(window, { key: 'ArrowRight' });
    await fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText('1 of 3')).toBeInTheDocument();

    await fireEvent.click(screen.getByRole('button', { name: 'Previous file' }));
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
  });

  it('opens on the start index and goes to a file from the filmstrip', async () => {
    stubFetch();
    renderViewer({ startIndex: 2 });
    expect(screen.getByText('3 of 3')).toBeInTheDocument();

    await fireEvent.click(screen.getByRole('button', { name: 'Show alpine-lake.jpg' }));
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show alpine-lake.jpg' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('zooms an image with the buttons, the keys, and the wheel', async () => {
    stubFetch();
    renderViewer();
    const readout = screen.getByRole('button', { name: 'Reset zoom' });
    expect(readout).toHaveTextContent('100%');
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();

    await fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(readout).toHaveTextContent('125%');
    await fireEvent.keyDown(window, { key: '+' });
    expect(readout).toHaveTextContent('156%');
    await fireEvent.keyDown(window, { key: '-' });
    expect(readout).toHaveTextContent('125%');

    const image = screen.getByRole('img', { name: 'alpine-lake.jpg' });
    await fireEvent.wheel(image, { deltaY: -100 });
    expect(readout).toHaveTextContent('156%');
    expect(image.style.transform).toContain('scale(1.5625)');

    await fireEvent.click(readout);
    expect(readout).toHaveTextContent('100%');

    // The zoom starts again at 100% for the next image.
    await fireEvent.dblClick(image);
    expect(readout).toHaveTextContent('250%');
    await fireEvent.keyDown(window, { key: 'ArrowLeft' });
    await fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('100%');
  });

  it('plays a video in the web player and has no zoom controls for it', () => {
    stubFetch();
    const { container } = render(SlideshowViewer, {
      libraryId: 3,
      fileIds: [11],
      filesById: FILES,
      onClose: () => {},
    });

    const video = container.querySelector('video');
    expect(video).toHaveAttribute('src', '/api/files/11/content');
    expect(video).toHaveAttribute('controls');
    expect(screen.queryByRole('button', { name: 'Zoom in' })).not.toBeInTheDocument();
    // One file: no slideshow, arrows, or filmstrip.
    expect(screen.queryByRole('button', { name: 'Start slideshow' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next file' })).not.toBeInTheDocument();
  });

  it('shows a message for a file type with no viewer and for content that does not load', async () => {
    stubFetch();
    renderViewer({ startIndex: 2 });
    expect(screen.getByText('There is no viewer for this file type.')).toBeInTheDocument();
    // The stage and the filmstrip both show the extension.
    expect(screen.getAllByText('TXT')).toHaveLength(2);

    await fireEvent.keyDown(window, { key: 'Home' });
    await fireEvent.error(screen.getByRole('img', { name: 'alpine-lake.jpg' }));
    expect(screen.getByText('The browser cannot show this file.')).toBeInTheDocument();
  });

  it('the slideshow goes to the next file after the interval, and waits on a video', async () => {
    vi.useFakeTimers();
    stubFetch();
    renderViewer();

    await fireEvent.click(screen.getByRole('button', { name: 'Start slideshow' }));
    expect(screen.getByRole('button', { name: 'Stop slideshow' })).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(5000);
    expect(screen.getByText('2 of 3')).toBeInTheDocument();

    // The video keeps the viewer until it ends.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    await fireEvent.ended(document.querySelector('video')!);
    expect(screen.getByText('3 of 3')).toBeInTheDocument();

    await fireEvent.keyDown(window, { key: ' ' });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
  });

  it('shows file information with tags that add to the search', async () => {
    stubFetch();
    const { onTagClick } = renderViewer();

    await fireEvent.keyDown(window, { key: 'i' });
    const panel = screen.getByRole('complementary', { name: 'File information' });
    expect(panel).toHaveTextContent('media/alpine-lake.jpg');
    expect(panel).toHaveTextContent('2.0 KB');

    await fireEvent.click(await screen.findByRole('button', { name: 'Moody' }));
    expect(onTagClick).toHaveBeenCalledWith('Moody');
  });

  it('closes from the Close button and the Escape key', async () => {
    stubFetch();
    const { onClose } = renderViewer();

    await fireEvent.click(screen.getByRole('button', { name: 'Close viewer' }));
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });

  it('makes no file request for a file with no group', async () => {
    const fake = stubFetch();
    renderViewer({ fileIds: [21], filesById: GROUPED });
    await fireEvent.keyDown(window, { key: ']' });

    const calls = fake.mock.calls.map(([input]) => String(input));
    expect(calls.filter((url) => /^\/api\/libraries\/3\/files\/\d+$/.test(url))).toEqual([]);
    expect(screen.queryByRole('navigation', { name: 'Copies of this file' })).toBeNull();
    expect(screen.getByRole('img', { name: 'photo.png' })).toHaveAttribute(
      'src',
      '/api/files/21/content',
    );
  });

  it('shows the copies of a group, changes the image with a click or the brackets, and resets on a new slide', async () => {
    stubFetch();
    renderViewer({ fileIds: [20, 21], filesById: GROUPED });

    const strip = await screen.findByRole('navigation', { name: 'Copies of this file' });
    expect(strip).toHaveTextContent('Copy 1 of 2');
    expect(screen.getByRole('button', { name: 'Show copy 1' })).toHaveAttribute(
      'aria-current',
      'true',
    );

    await fireEvent.click(screen.getByRole('button', { name: 'Show copy 2' }));
    expect(strip).toHaveTextContent('Copy 2 of 2');
    expect(screen.getByRole('img', { name: 'album-cover-copy.png' })).toHaveAttribute(
      'src',
      '/api/files/22/content',
    );
    // The slideshow position does not change.
    expect(screen.getByText('1 of 2')).toBeInTheDocument();

    await fireEvent.keyDown(window, { key: ']' });
    expect(strip).toHaveTextContent('Copy 1 of 2');
    expect(screen.getByRole('img', { name: 'album-cover.jpg' })).toHaveAttribute(
      'src',
      '/api/files/20/content',
    );
    await fireEvent.keyDown(window, { key: '[' });
    expect(strip).toHaveTextContent('Copy 2 of 2');

    // A new slide shows its own file again.
    await fireEvent.click(screen.getByRole('button', { name: 'Next file' }));
    expect(screen.getByRole('img', { name: 'photo.png' })).toHaveAttribute(
      'src',
      '/api/files/21/content',
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Previous file' }));
    expect(screen.getByRole('img', { name: 'album-cover.jpg' })).toHaveAttribute(
      'src',
      '/api/files/20/content',
    );
    expect(screen.getByRole('navigation', { name: 'Copies of this file' })).toHaveTextContent(
      'Copy 1 of 2',
    );
  });
});
