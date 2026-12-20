import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileSummary, TagSummary } from '../api';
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
  variantCount: 1,
  coverLocationId: 1,
});

const LAKE = file(10, 'alpine-lake.jpg', 'image');
const CLIP = file(11, 'clip.mp4', 'video');
const NOTES = file(12, 'notes.txt', 'text');
const FILES = new Map([LAKE, CLIP, NOTES].map((f): [number, FileSummary] => [f.fileId, f]));

const PHOTO = file(21, 'photo.png', 'image');
const GROUPED = new Map([PHOTO].map((f): [number, FileSummary] => [f.fileId, f]));
const BEACH: FileSummary = { ...file(30, 'beach.png', 'image'), variantCount: 2 };
const BEACHES = new Map([[30, BEACH]]);
const loc = (locationId: number, path: string, hash: string, isCover: boolean) => ({
  locationId,
  path,
  missing: false,
  extension: path.split('.').pop() ?? null,
  type: 'image',
  createdAt: null,
  modifiedAt: null,
  contentHash: hash,
  size: 100,
  width: 10,
  height: 10,
  isCover,
});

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

  it('makes no file request for a file with one version', async () => {
    const fake = stubFetch();
    renderViewer({ fileIds: [21], filesById: GROUPED });
    await fireEvent.keyDown(window, { key: ']' });

    const calls = fake.mock.calls.map(([input]) => String(input));
    expect(calls.filter((url) => /^\/api\/libraries\/3\/files\/\d+$/.test(url))).toEqual([]);
    expect(screen.queryByRole('navigation', { name: 'Versions of this file' })).toBeNull();
    expect(screen.getByRole('img', { name: 'photo.png' })).toHaveAttribute(
      'src',
      '/api/files/21/content',
    );
  });

  it('shows the bytes of the opened location and a strip of versions', async () => {
    const fake = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url === '/api/previews') return json({ previews: [], notFound: [] });
      if (url === '/api/libraries/3/files/30') {
        return json({
          file: BEACH,
          locations: [loc(1, 'beach.png', 'h1', true), loc(2, 'beach.jpg', 'h2', false)],
          instances: [],
        });
      }
      return json({ files: [], notFound: [], tags: {} });
    });
    vi.stubGlobal('fetch', fake);
    renderViewer({ fileIds: [30], filesById: BEACHES, startLocationId: 2 });

    expect(screen.getByRole('img', { name: 'beach.png' })).toHaveAttribute(
      'src',
      '/api/locations/2/content',
    );
    const strip = await screen.findByRole('navigation', { name: 'Versions of this file' });
    expect(strip.querySelectorAll('button')).toHaveLength(2);
    const second = screen.getByRole('button', { name: 'Show version 2' });
    expect(second).toHaveAttribute('aria-current', 'true');
    expect(second.querySelector('img')).toHaveAttribute('src', '/api/previews/locations/2');

    await fireEvent.click(screen.getByRole('button', { name: 'Show version 1' }));
    expect(screen.getByRole('img', { name: 'beach.png' })).toHaveAttribute(
      'src',
      '/api/locations/1/content',
    );
    expect(screen.getByRole('button', { name: 'Show version 1' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });
});
