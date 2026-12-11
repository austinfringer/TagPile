/** Chooses how the file viewer shows a file. To support a new file type, add a kind here
 *  and a branch for it in `SlideshowViewer.svelte`. */

import type { FileSummary } from '../api';

export type ViewerKind = 'image' | 'video' | 'audio' | 'none';

/** Containers that the content route serves and a browser can play. Keep in step with
 *  `WEB_READY_MIME` in `server/src/routes/files.ts`. */
const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'm4v',
  'webm',
  'mov',
  'mkv',
  'ogv',
  '3gp',
  '3g2',
  'mpg',
  'mpeg',
]);
const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'svg',
  'avif',
  'bmp',
  'ico',
  'cur',
  'apng',
  'jfif',
  'pjpeg',
  'pjp',
]);
const AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac']);

export function viewerKind(
  file: Pick<FileSummary, 'name' | 'type' | 'extension'> | undefined,
): ViewerKind {
  if (!file) return 'none';
  // The content route converts an image that the browser cannot show to PNG.
  if (file.type === 'image') return 'image';
  const extension = (file.extension ?? /\.([^.]+)$/.exec(file.name)?.[1] ?? '').toLowerCase();
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (VIDEO_EXTENSIONS.has(extension)) return 'video';
  if (AUDIO_EXTENSIONS.has(extension)) return 'audio';
  return 'none';
}
